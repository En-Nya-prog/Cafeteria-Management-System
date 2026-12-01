import crypto from "node:crypto";
import { promisify } from "node:util";
import { argon2id, hash as hashArgon2, verify as verifyArgon2 } from "argon2";
import { ADMIN_ROLE, CUSTOMER_ROLE, SELLER_ROLE, SESSION_DURATION_MS } from "../constants.js";

const scrypt = promisify(crypto.scrypt);

export const hashPassword = (password) =>
  hashArgon2(password, {
    type: argon2id,
    memoryCost: 64 * 1024,
    timeCost: 3,
    parallelism: 1,
  });

export const verifyPassword = async (password, storedPassword) => {
  if (typeof storedPassword !== "string") return false;
  if (storedPassword.startsWith("$argon2id$")) {
    return verifyArgon2(storedPassword, password);
  }
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(storedPassword)) return false;

  const [salt, hash] = storedPassword.split(":");
  const derived = await scrypt(password, salt, 64);
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), derived);
};

export function createAuthHelpers({ db, requestContext, mfaKey, verifiedBuyersOnly, production }) {
  const clearExpiredSessions = async () => {
    await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());
  };

  const loadSession = async (req) => {
    const cookie = req.headers.cookie || "";
    const match = cookie.match(/(?:^|;\s*)ebd_session=([a-f0-9]{64})(?:;|$)/);
    if (!match) return null;

    const tokenHash = crypto.createHash("sha256").update(match[1]).digest("hex");
    const session = await db
      .prepare(`
        SELECT users.id, users.name, users.email, users.role, users.google_subject,
          sessions.expires_at, sessions.mfa_verified
        FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ?
      `)
      .get(tokenHash);

    if (!session || Date.parse(session.expires_at) <= Date.now()) {
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }
    if (
      (mfaKey && [ADMIN_ROLE, SELLER_ROLE].includes(session.role) && !session.mfa_verified) ||
      (verifiedBuyersOnly && session.role === CUSTOMER_ROLE && !session.google_subject)
    ) {
      return null;
    }

    req.user = {
      id: session.id,
      name: session.name,
      email: session.email,
      role: session.role,
    };
    const auditContext = requestContext.getStore();
    if (auditContext) auditContext.actorId = session.id;
    return req.user;
  };

  const authenticate = (req, res, next) => {
    loadSession(req)
      .then((user) => {
        if (!user) return res.status(401).json({ message: "Authentication required" });
        next();
      })
      .catch(next);
  };

  const requireRoles = (allowedRoles) => (req, res, next) => {
    loadSession(req)
      .then((user) => {
        if (!user) return res.status(401).json({ message: "Authentication required" });
        if (!allowedRoles.includes(user.role)) return res.status(403).json({ message: "Forbidden" });
        next();
      })
      .catch(next);
  };

  const createSession = async (user, res, mfaVerified = false) => {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await db
      .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, mfa_verified) VALUES (?, ?, ?, ?)")
      .run(tokenHash, user.id, expiresAt, mfaVerified);
    const secure = production ? "; Secure" : "";
    res.append(
      "Set-Cookie",
      `ebd_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DURATION_MS / 1000}${secure}`
    );
  };

  const clearSession = async (req, res) => {
    const cookie = req.headers.cookie || "";
    const match = cookie.match(/(?:^|;\s*)ebd_session=([a-f0-9]{64})(?:;|$)/);
    if (match) {
      const tokenHash = crypto.createHash("sha256").update(match[1]).digest("hex");
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    }
    const secure = production ? "; Secure" : "";
    res.setHeader("Set-Cookie", `ebd_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
  };

  return {
    clearExpiredSessions,
    loadSession,
    authenticate,
    requireRoles,
    createSession,
    clearSession,
  };
}
