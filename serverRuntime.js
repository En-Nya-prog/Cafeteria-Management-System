import "dotenv/config";
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env.migrate" });
import express from "express";
import path from "path";
import fs from "fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { createObjectCsvWriter } from "csv-writer";
import pg from "pg";
import { databaseConnectionOptions } from "./lib/databaseConnection.js";
import { staffMfaKey } from "./lib/staffMfa.js";
import { verifyPaystackSignature } from "./lib/payments.js";
import { ADMIN_ROLE, CUSTOMER_ROLE, SELLER_ROLE, asyncHandler } from "./server/constants.js";
import { bootstrapDatabase, createDatabase } from "./server/database.js";
import { createAuthHelpers, hashPassword, verifyPassword } from "./server/middleware/auth.js";
import {
  createRateLimiters,
  originCheckMiddleware,
  securityHeadersMiddleware,
} from "./server/middleware/security.js";
import { createPaymentsService } from "./server/services/paymentsService.js";
import { registerAuthRoutes } from "./server/routes/authRoutes.js";
import { registerMealsRoutes } from "./server/routes/mealsRoutes.js";
import { registerOrdersRoutes } from "./server/routes/ordersRoutes.js";
import { registerSellersRoutes } from "./server/routes/sellersRoutes.js";
import { registerCommunityRoutes } from "./server/routes/communityRoutes.js";

const uploadsDir = path.resolve(process.env.UPLOADS_DIR || "uploads");
const isVercel = Boolean(process.env.VERCEL);
const isVercelPreview = isVercel && process.env.VERCEL_ENV === "preview";
if (!isVercel && !fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const csvPath = path.resolve(process.env.PRODUCTS_CSV_PATH || "products.csv");
let activePool;
let sessionCleanup;
let rateLimitCleanup;

export async function createApp(expressFramework = express, httpServer) {
  const app = expressFramework();
  const production = process.env.NODE_ENV === "production";
  const mfaKey = production || process.env.STAFF_MFA_KEY ? staffMfaKey(process.env.STAFF_MFA_KEY) : null;
  const verifiedBuyersOnly =
    process.env.REQUIRE_VERIFIED_BUYERS !== undefined
      ? process.env.REQUIRE_VERIFIED_BUYERS === "true"
      : production;

  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must point to a PostgreSQL database.");
  }

  const pool = (activePool = new pg.Pool({
    ...databaseConnectionOptions(process.env.DATABASE_URL, { requireTls: production }),
    max: isVercel ? 1 : 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  }));
  pool.on("error", (error) => console.error("Unexpected PostgreSQL pool error:", error));
  app.locals.closeDatabase = () => pool.end();

  const requestContext = new AsyncLocalStorage();
  app.use((req, res, next) => requestContext.run({}, next));
  const db = createDatabase(pool, requestContext);

  const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
  const isTestPaystackMode = isVercel && (isVercelPreview || process.env.PAYSTACK_MODE === "test");
  const APP_BASE_URL =
    process.env.APP_BASE_URL || (isVercel && process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const missingGoogleConfig = [];
  if (!googleClientId) missingGoogleConfig.push("GOOGLE_CLIENT_ID");
  if (!googleClientSecret) missingGoogleConfig.push("GOOGLE_CLIENT_SECRET");
  if (verifiedBuyersOnly && missingGoogleConfig.length > 0) {
    throw new Error(
      `Configure Google OAuth to require verified Buyer accounts. Missing: ${missingGoogleConfig.join(", ")}.`
    );
  }
  const googleCallbackPath = "/api/auth/google/callback";
  const googleRedirectUri =
    googleClientId && googleClientSecret
      ? new URL(googleCallbackPath, APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).href
      : null;

  if (production) {
    const requiredPaystackPrefix = isTestPaystackMode ? "sk_test_" : "sk_live_";
    if (typeof PAYSTACK_SECRET_KEY !== "string" || !PAYSTACK_SECRET_KEY.startsWith(requiredPaystackPrefix)) {
      throw new Error(
        `A ${isTestPaystackMode ? "test" : "live"} PAYSTACK_SECRET_KEY is required in this production environment.`
      );
    }
    let appUrl;
    try {
      appUrl = new URL(APP_BASE_URL);
    } catch {
      throw new Error("APP_BASE_URL must be set to the HTTPS public URL of this app.");
    }
    if (appUrl.protocol !== "https:" || appUrl.pathname !== "/" || appUrl.search || appUrl.hash) {
      throw new Error("APP_BASE_URL must be an HTTPS origin without a path, query, or fragment.");
    }
  }

  app.set("trust proxy", production ? 1 : false);
  app.use(securityHeadersMiddleware(production));

  const csvWriter = isVercel
    ? null
    : createObjectCsvWriter({
        path: csvPath,
        header: [
          { id: "id", title: "id" },
          { id: "item_code", title: "item_code" },
          { id: "name", title: "name" },
          { id: "category", title: "category" },
          { id: "description", title: "description" },
          { id: "price", title: "price" },
          { id: "stock", title: "stock" },
          { id: "image_url", title: "image_url" },
          { id: "available_start", title: "available_start" },
          { id: "available_end", title: "available_end" },
          { id: "available_days", title: "available_days" },
        ],
      });

  const syncToCsv = async () => {
    if (isVercel) return;
    const meals = await db.prepare("SELECT * FROM meals").all();
    await csvWriter.writeRecords(meals);
  };

  await bootstrapDatabase({ db, production, hashPassword, verifyPassword });

  app.use(originCheckMiddleware({ appBaseUrl: APP_BASE_URL, isVercel, production }));

  const paymentsService = createPaymentsService({
    db,
    paystackSecretKey: PAYSTACK_SECRET_KEY,
    appBaseUrl: APP_BASE_URL,
    syncToCsv,
  });

  app.post(
    "/api/webhooks/paystack",
    express.raw({ type: "application/json", limit: "1mb" }),
    async (req, res) => {
      if (!verifyPaystackSignature(req.body, req.get("x-paystack-signature"), PAYSTACK_SECRET_KEY || "")) {
        return res.status(401).json({ message: "Invalid webhook signature." });
      }

      try {
        const event = JSON.parse(req.body.toString("utf8"));
        if (event.event === "charge.success" && typeof event.data?.reference === "string") {
          await paymentsService.verifyAndFulfillPayment(event.data.reference);
        }
        res.sendStatus(200);
      } catch (error) {
        console.error("Paystack webhook processing failed:", error);
        res.status(500).json({ message: "Webhook processing failed." });
      }
    }
  );

  app.use(express.json({ limit: "1mb" }));
  app.use("/uploads", express.static(uploadsDir));
  if (!isVercel) {
    app.use("/assets/demo-meals", express.static(fileURLToPath(new URL("./assets/demo-meals/", import.meta.url))));
  }

  const {
    clearExpiredRateLimits,
    loginRateLimit,
    registrationRateLimit,
    paymentInitializationRateLimit,
    paymentVerificationRateLimit,
  } = createRateLimiters(db);

  const {
    clearExpiredSessions,
    authenticate,
    requireRoles,
    createSession,
    clearSession,
  } = createAuthHelpers({
    db,
    requestContext,
    mfaKey,
    verifiedBuyersOnly,
    production,
  });

  if (!isVercel) {
    clearExpiredSessions().catch((error) => console.error("Session cleanup failed:", error));
    sessionCleanup = setInterval(() => {
      clearExpiredSessions().catch((error) => console.error("Session cleanup failed:", error));
    }, 60 * 60 * 1000);
    sessionCleanup.unref();

    rateLimitCleanup = setInterval(() => {
      clearExpiredRateLimits().catch((error) => console.error("Rate limit cleanup failed:", error));
    }, 15 * 60 * 1000);
    rateLimitCleanup.unref();
  }

  app.get(
    "/api/healthz",
    asyncHandler(async (req, res) => {
      try {
        await db.prepare("SELECT 1").get();
        res.json({ status: "ok" });
      } catch (error) {
        console.error("Health check failed:", error);
        res.status(503).json({ status: "unavailable" });
      }
    })
  );

  const isAdmin = requireRoles([ADMIN_ROLE]);
  const isStaff = requireRoles([ADMIN_ROLE, SELLER_ROLE]);
  const isBuyer = requireRoles([CUSTOMER_ROLE]);

  registerAuthRoutes(app, {
    db,
    requestContext,
    verifiedBuyersOnly,
    mfaKey,
    googleClientId,
    googleClientSecret,
    googleRedirectUri,
    googleCallbackPath,
    production,
    loginRateLimit,
    registrationRateLimit,
    hashPassword,
    verifyPassword,
    authenticate,
    createSession,
    clearSession,
  });

  registerMealsRoutes(app, {
    db,
    isStaff,
    isVercel,
    uploadsDir,
    appBaseUrl: APP_BASE_URL,
    syncToCsv,
  });

  registerOrdersRoutes(app, {
    db,
    authenticate,
    isAdmin,
    isStaff,
    isBuyer,
    paymentInitializationRateLimit,
    paymentVerificationRateLimit,
    paymentsService,
    appBaseUrl: APP_BASE_URL,
    syncToCsv,
  });

  registerSellersRoutes(app, { db, isAdmin, hashPassword });
  registerCommunityRoutes(app, { db, authenticate, isAdmin, isStaff, isBuyer });

  app.use("/api", (req, res) => {
    res.status(404).json({ message: "API route not found." });
  });

  app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({
        message: status === 413 ? "Image must be 5 MB or smaller." : "Upload a JPG, PNG, or WebP image.",
      });
    }
    const statusCode =
      Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599
        ? error.statusCode
        : 500;
    if (statusCode >= 500) console.error("Unhandled request error:", error);
    res.status(statusCode).json({
      message: statusCode === 500 ? "An unexpected server error occurred." : error.message,
    });
  });

  const serveBuiltApp = () => {
    app.use(express.static("public"));
    app.get("*", (req, res) => {
      res.sendFile(path.resolve("public/index.html"));
    });
  };

  if (!production) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const hmrEnabled = Boolean(httpServer) && process.env.DISABLE_HMR !== "true";
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: hmrEnabled ? { server: httpServer } : false,
          ...(hmrEnabled ? {} : { ws: false }),
        },
        appType: "spa",
      });
      app.use(vite.middlewares);
      app.locals.closeVite = () => vite.close();
    } catch (error) {
      const distIndex = path.resolve("public/index.html");
      if (!fs.existsSync(distIndex)) {
        throw error;
      }

      console.warn("Vite dev server unavailable, serving built dist instead.");
      serveBuiltApp();
    }
  } else if (!isVercel) {
    serveBuiltApp();
  }

  return app;
}

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("PORT must be a valid TCP port.");
  }
  const server = createHttpServer();
  const app = await createApp(express, server);
  server.on("request", app);
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} received; closing server.`);
    clearInterval(sessionCleanup);
    clearInterval(rateLimitCleanup);
    app.locals.closeVite?.().catch((error) => {
      console.error("Vite shutdown failed:", error);
      process.exitCode = 1;
    });
    server.close((error) => {
      if (error) {
        console.error("HTTP server shutdown failed:", error);
        process.exitCode = 1;
      }
      activePool.end().catch((poolError) => {
        console.error("PostgreSQL pool shutdown failed:", poolError);
        process.exitCode = 1;
      });
    });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch(async (error) => {
    console.error("Server startup failed:", error);
    if (activePool) {
      try {
        await activePool.end();
      } catch (poolError) {
        console.error("PostgreSQL pool cleanup failed:", poolError);
      }
    }
    process.exitCode = 1;
  });
}
