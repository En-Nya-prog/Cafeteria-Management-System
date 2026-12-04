import crypto from "node:crypto";
import { createMfaSecret, matchingMfaCounter, sealMfa, unsealMfa } from "../../lib/staffMfa.js";
import { ADMIN_ROLE, CUSTOMER_ROLE, SELLER_ROLE, asyncHandler } from "../constants.js";

export function registerAuthRoutes(
  app,
  {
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
  }
) {
  app.get("/api/auth/options", (req, res) => {
    res.json({ passwordRegistration: !verifiedBuyersOnly });
  });

  app.post(
    "/api/register",
    registrationRateLimit,
    asyncHandler(async (req, res) => {
      if (verifiedBuyersOnly) {
        return res.status(403).json({ message: "Use Sign in with Google to create a verified Buyer account." });
      }
      const { name, email, password, role } = req.body || {};

      if (role != null && role !== CUSTOMER_ROLE) {
        return res.status(400).json({ message: "New accounts are limited to the Buyer role." });
      }

      if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ message: "Name, email, and password are required." });
      }
      const trimmedEmail = String(email).trim().toLowerCase();
      const trimmedName = String(name).trim();

      if (
        !trimmedName ||
        trimmedName.length > 120 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) ||
        trimmedEmail.length > 254 ||
        password.length < 10 ||
        password.length > 128
      ) {
        return res.status(400).json({
          message: "Provide a valid name, email, and password with 10 to 128 characters.",
        });
      }

      const existingUser = await db.prepare("SELECT id FROM users WHERE email = ?").get(trimmedEmail);
      if (existingUser) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }

      const userId = crypto.randomUUID();
      const user = {
        id: userId,
        name: trimmedName,
        email: trimmedEmail,
        role: CUSTOMER_ROLE,
        password: await hashPassword(password),
      };

      const insertedUser = await db
        .prepare(`
          INSERT INTO users (id, name, email, role, password)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (email) DO NOTHING
          RETURNING id
        `)
        .get(user.id, user.name, user.email, user.role, user.password);

      if (!insertedUser) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }

      await createSession(user, res);
      return res.status(201).json({
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      });
    })
  );

  const googleCookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: production,
    path: "/",
  };
  const googleCookie = googleCookieOptions.secure ? "__Host-ebd_google" : "ebd_google";

  const startGoogleAuthorization = (res) => {
    const state = crypto.randomBytes(32).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    res.cookie(googleCookie, `${state}.${verifier}`, {
      ...googleCookieOptions,
      maxAge: 10 * 60 * 1000,
    });
    const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorize.search = new URLSearchParams({
      client_id: googleClientId,
      redirect_uri: googleRedirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    return { state, authorizationUrl: authorize.href };
  };

  app.get("/api/auth/google", loginRateLimit, (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!googleRedirectUri) return res.redirect("/?google_signin=unavailable");
    const origin = new URL(googleRedirectUri).origin;
    if (`${req.protocol}://${req.get("host")}` !== origin) {
      return res.redirect(`${origin}/api/auth/google`);
    }
    return res.redirect(startGoogleAuthorization(res).authorizationUrl);
  });

  app.post(
    "/api/auth/google/link",
    loginRateLimit,
    asyncHandler(async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!googleRedirectUri) {
        return res.status(503).json({ message: "Google sign-in is not configured yet." });
      }

      const { email, password } = req.body || {};
      if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        !email.trim() ||
        email.length > 254 ||
        !password ||
        password.length > 128
      ) {
        return res.status(400).json({ message: "Email and password are required." });
      }

      const account = await db
        .prepare("SELECT id, email, role, password, google_subject FROM users WHERE email = ?")
        .get(email.trim().toLowerCase());
      if (!account || !(await verifyPassword(password, account.password))) {
        return res.status(401).json({ message: "Invalid email or password." });
      }
      if (account.role !== CUSTOMER_ROLE) {
        return res.status(403).json({ message: "Only Buyer accounts can be linked to Google." });
      }
      if (account.google_subject) {
        return res.status(409).json({ message: "This Buyer account is already linked to Google." });
      }

      const origin = new URL(googleRedirectUri).origin;
      if (`${req.protocol}://${req.get("host")}` !== origin) {
        return res.status(409).json({
          message: "Open the cafeteria app at its configured address before linking Google.",
        });
      }

      const { state, authorizationUrl } = startGoogleAuthorization(res);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const stateHash = crypto.createHash("sha256").update(state).digest("hex");
      await db.prepare("DELETE FROM google_link_challenges WHERE expires_at <= ?").run(new Date().toISOString());
      await db
        .prepare("INSERT INTO google_link_challenges (state_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .run(stateHash, account.id, expiresAt);
      return res.json({ authorizationUrl });
    })
  );

  app.get(
    googleCallbackPath,
    loginRateLimit,
    asyncHandler(async (req, res) => {
      res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.clearCookie(googleCookie, googleCookieOptions);
      if (!googleRedirectUri) return res.redirect("/?google_signin=unavailable");

      const transaction = (req.headers.cookie || "").match(
        new RegExp(`(?:^|;\\s*)${googleCookie}=([A-Za-z0-9_-]{43})\\.([A-Za-z0-9_-]{43})(?:;|$)`)
      );
      const failGoogleSignIn = (reason) => {
        console.warn(`Google sign-in failed: ${reason}`);
        return res.redirect("/?google_signin=failed");
      };
      if (req.query.error === "access_denied") return failGoogleSignIn("Google access denied");
      if (!transaction || req.query.state !== transaction[1] || typeof req.query.code !== "string") {
        return failGoogleSignIn(
          !transaction
            ? "sign-in cookie missing"
            : req.query.state !== transaction[1]
              ? "state mismatch"
              : "authorization code missing"
        );
      }
      let profile;
      let googleStage = "token exchange";
      try {
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: googleClientId,
            client_secret: googleClientSecret,
            redirect_uri: googleRedirectUri,
            grant_type: "authorization_code",
            code: req.query.code,
            code_verifier: transaction[2],
          }),
          signal: AbortSignal.timeout(8000),
          redirect: "error",
        });
        if (!tokenResponse.ok) {
          const { error } = await tokenResponse.json().catch(() => ({}));
          const knownErrors = [
            "invalid_client",
            "invalid_grant",
            "invalid_request",
            "redirect_uri_mismatch",
            "unauthorized_client",
          ];
          return failGoogleSignIn(
            `token exchange rejected (HTTP ${tokenResponse.status}${knownErrors.includes(error) ? `, ${error}` : ""})`
          );
        }
        const { access_token: accessToken } = await tokenResponse.json();
        if (typeof accessToken !== "string" || !accessToken) return failGoogleSignIn("access token missing");
        googleStage = "profile lookup";
        const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
          redirect: "error",
        });
        if (!profileResponse.ok) {
          return failGoogleSignIn(`profile lookup rejected (HTTP ${profileResponse.status})`);
        }
        profile = await profileResponse.json();
      } catch (error) {
        const detail =
          error.name === "TimeoutError"
            ? "timed out"
            : error instanceof SyntaxError
              ? "returned invalid JSON"
              : "request failed";
        return failGoogleSignIn(`${googleStage} ${detail}`);
      }

      const email = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
      if (
        typeof profile?.sub !== "string" ||
        !profile.sub ||
        profile.sub.length > 255 ||
        profile.email_verified !== true ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.length > 254
      ) {
        return failGoogleSignIn("Google profile missing a verified email or valid subject");
      }

      const findGoogleUser = db.prepare("SELECT id FROM users WHERE google_subject = ?");
      const stateHash = crypto.createHash("sha256").update(transaction[1]).digest("hex");
      const linkChallenge = await db
        .prepare("DELETE FROM google_link_challenges WHERE state_hash = ? AND expires_at > ? RETURNING user_id")
        .get(stateHash, new Date().toISOString());
      let user;

      if (linkChallenge) {
        const account = await db
          .prepare("SELECT id, email, role, google_subject FROM users WHERE id = ?")
          .get(linkChallenge.user_id);
        if (!account || account.role !== CUSTOMER_ROLE) {
          return res.redirect("/?google_signin=failed");
        }
        if (account.email?.trim().toLowerCase() !== email) {
          return res.redirect("/?google_signin=link_email_mismatch");
        }

        const existingGoogleUser = await findGoogleUser.get(profile.sub);
        if (account.google_subject && account.google_subject !== profile.sub) {
          return res.redirect("/?google_signin=google_already_linked");
        }
        if (existingGoogleUser && existingGoogleUser.id !== account.id) {
          return res.redirect("/?google_signin=google_already_linked");
        }

        if (account.google_subject === profile.sub) {
          user = account;
        } else {
          try {
            user = await db
              .prepare(`
                UPDATE users SET google_subject = ?
                WHERE id = ? AND role = ? AND google_subject IS NULL AND lower(email) = ?
                RETURNING id
              `)
              .get(profile.sub, account.id, CUSTOMER_ROLE, email);
          } catch (error) {
            if (error.code === "23505") {
              return res.redirect("/?google_signin=google_already_linked");
            }
            throw error;
          }
          if (!user) return res.redirect("/?google_signin=google_already_linked");
        }
      } else {
        user = await findGoogleUser.get(profile.sub);
      }
      if (!user) {
        const name =
          (typeof profile.name === "string" && profile.name.trim().slice(0, 120)) || email.slice(0, 120);
        user = await db
          .prepare(`
            INSERT INTO users (id, name, email, role, google_subject)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT DO NOTHING
            RETURNING id
          `)
          .get(crypto.randomUUID(), name, email, CUSTOMER_ROLE, profile.sub);
        user ||= await findGoogleUser.get(profile.sub);
        if (!user) return res.redirect("/?google_signin=existing");
      }

      await createSession(user, res);
      return res.redirect("/");
    })
  );

  app.post(
    "/api/login",
    loginRateLimit,
    asyncHandler(async (req, res) => {
      const { email, password, role, mfaCode, enrollment } = req.body || {};

      if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        !email.trim() ||
        email.length > 254 ||
        !password ||
        password.length > 128
      ) {
        return res.status(400).json({ message: "Email and password are required." });
      }

      const trimmedEmail = email.trim().toLowerCase();
      const user = await db.prepare("SELECT * FROM users WHERE email = ?").get(trimmedEmail);

      if (!user || !(await verifyPassword(password, user.password))) {
        return res.status(401).json({ message: "Invalid email or password." });
      }

      if (role && (![ADMIN_ROLE, SELLER_ROLE, CUSTOMER_ROLE].includes(role) || user.role !== role)) {
        return res.status(401).json({ message: "This account is not allowed for the selected role." });
      }
      if (verifiedBuyersOnly && user.role === CUSTOMER_ROLE && !user.google_subject) {
        return res.status(403).json({
          code: "GOOGLE_LINK_REQUIRED",
          message: "This Buyer account needs verified Google sign-in. Enter your password and choose Link existing account with Google.",
        });
      }
      const auditContext = requestContext.getStore();
      if (auditContext) auditContext.actorId = user.id;
      const requiresMfa = Boolean(mfaKey && [ADMIN_ROLE, SELLER_ROLE].includes(user.role));
      if (requiresMfa) {
        res.set("Cache-Control", "no-store");
        const existing = await db.prepare("SELECT encrypted_secret FROM staff_mfa WHERE user_id = ?").get(user.id);
        const secretPurpose = `staff-mfa:${user.id}`;
        const enrollmentPurpose = `staff-enrollment:${user.id}:${crypto.createHash("sha256").update(user.password).digest("hex")}`;
        if (!mfaCode) {
          if (existing) return res.status(202).json({ mfaRequired: true });
          const secret = createMfaSecret();
          const sealed = sealMfa({ secret, expires: Date.now() + 5 * 60 * 1000 }, mfaKey, enrollmentPurpose);
          return res.status(202).json({ mfaRequired: true, enrollment: sealed, setupKey: secret });
        }

        const setup = !existing && unsealMfa(enrollment, mfaKey, enrollmentPurpose);
        if (!existing && (!setup || setup.expires <= Date.now())) {
          return res.status(400).json({ message: "Authenticator setup expired. Go back and sign in again." });
        }
        const secret = existing ? unsealMfa(existing.encrypted_secret, mfaKey, secretPurpose) : setup.secret;
        const counter = matchingMfaCounter(secret, mfaCode);
        if (counter === null) {
          return res.status(401).json({ message: "The authenticator code is invalid or expired." });
        }
        const accepted = existing
          ? await db
              .prepare("UPDATE staff_mfa SET last_counter = ? WHERE user_id = ? AND last_counter < ?")
              .run(counter, user.id, counter)
          : await db
              .prepare("INSERT INTO staff_mfa (user_id, encrypted_secret, last_counter) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
              .run(user.id, sealMfa(secret, mfaKey, secretPurpose), counter);
        if (!accepted.changes) {
          return res.status(401).json({ message: "Use a new authenticator code and try again." });
        }
      }

      if (!user.password.startsWith("$argon2id$")) {
        const upgraded = await db
          .prepare("UPDATE users SET password = ? WHERE id = ? AND password = ?")
          .run(await hashPassword(password), user.id, user.password);
        if (upgraded.changes === 0) {
          const current = await db.prepare("SELECT password FROM users WHERE id = ?").get(user.id);
          if (!current || !(await verifyPassword(password, current.password))) {
            return res.status(401).json({ message: "Invalid email or password." });
          }
        }
      }

      await createSession(user, res, requiresMfa);
      return res.json({
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      });
    })
  );

  app.get("/api/session", authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  app.post(
    "/api/logout",
    asyncHandler(async (req, res) => {
      await clearSession(req, res);
      res.json({ success: true });
    })
  );
}
