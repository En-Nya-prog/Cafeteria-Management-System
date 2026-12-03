import crypto from "node:crypto";
import { getTrustedOrigins } from "../../lib/requestOrigins.js";
import { asyncHandler } from "../constants.js";

export function securityHeadersMiddleware(production) {
  return (req, res, next) => {
    const development = !production;
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        `script-src 'self' https://js.paystack.co${development ? " 'unsafe-eval' 'unsafe-inline'" : ""}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "font-src 'self' data:",
        "connect-src 'self' https://api.paystack.co https://checkout.paystack.com",
        "frame-src 'self' https://checkout.paystack.com",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
        "form-action 'self' https://checkout.paystack.com",
        ...(development ? [] : ["upgrade-insecure-requests"]),
      ].join("; ")
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!development) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  };
}

export function originCheckMiddleware({ appBaseUrl, isVercel, production }) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || req.path === "/api/webhooks/paystack") {
      return next();
    }

    const origin = req.get("origin");
    if (!origin) {
      if (production) {
        return res.status(403).json({ message: "Origin header required." });
      }
      return next();
    }

    let requestOrigin;
    try {
      requestOrigin = new URL(origin).origin;
    } catch {
      return res.status(403).json({ message: "Invalid request origin." });
    }

    const allowedOrigins = getTrustedOrigins({
      appBaseUrl,
      requestOrigin: `${req.protocol}://${req.get("host")}`,
      vercelUrl: isVercel ? process.env.VERCEL_URL : undefined,
      vercelProjectProductionUrl: isVercel ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined,
    });
    if (!allowedOrigins.has(requestOrigin)) {
      return res.status(403).json({ message: "Cross-origin request rejected." });
    }
    next();
  };
}

export function createRateLimiters(db) {
  const clearExpiredRateLimits = async () => {
    await db.prepare("DELETE FROM rate_limits WHERE reset_at <= ?").run(Date.now());
  };

  let lastRateLimitCleanup = 0;
  const createRateLimit = ({ limit, windowMs, message }) =>
    asyncHandler(async (req, res, next) => {
      const now = Date.now();
      if (now - lastRateLimitCleanup >= 15 * 60 * 1000) {
        await clearExpiredRateLimits();
        lastRateLimitCleanup = now;
      }

      const rateLimitKey = crypto
        .createHash("sha256")
        .update(`${req.baseUrl}${req.route?.path || req.path}:${req.user?.id || req.ip}`)
        .digest("hex");

      const entry = await db
        .prepare(`
          INSERT INTO rate_limits (key, count, reset_at)
          VALUES (?, 1, ?)
          ON CONFLICT (key) DO UPDATE SET
            count = CASE
              WHEN rate_limits.reset_at <= ? THEN 1
              ELSE LEAST(rate_limits.count + 1, ?)
            END,
            reset_at = CASE
              WHEN rate_limits.reset_at <= ? THEN ?
              ELSE rate_limits.reset_at
            END
          RETURNING count, reset_at
        `)
        .get(rateLimitKey, now + windowMs, now, limit + 1, now, now + windowMs);

      if (entry.count > limit) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil((Number(entry.reset_at) - now) / 1000))));
        return res.status(429).json({ message });
      }
      next();
    });

  return {
    clearExpiredRateLimits,
    loginRateLimit: createRateLimit({
      limit: 10,
      windowMs: 15 * 60 * 1000,
      message: "Too many sign-in attempts. Try again in 15 minutes.",
    }),
    registrationRateLimit: createRateLimit({
      limit: 5,
      windowMs: 60 * 60 * 1000,
      message: "Too many account creation attempts. Try again later.",
    }),
    paymentInitializationRateLimit: createRateLimit({
      limit: 5,
      windowMs: 15 * 60 * 1000,
      message: "Too many checkout attempts. Try again in 15 minutes.",
    }),
    paymentVerificationRateLimit: createRateLimit({
      limit: 10,
      windowMs: 15 * 60 * 1000,
      message: "Too many payment status checks. Try again in 15 minutes.",
    }),
  };
}
