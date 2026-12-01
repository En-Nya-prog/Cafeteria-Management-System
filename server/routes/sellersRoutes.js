import crypto from "node:crypto";
import { SELLER_ROLE, asyncHandler } from "../constants.js";

export function registerSellersRoutes(app, { db, isAdmin, hashPassword }) {
  app.get(
    "/api/sellers",
    isAdmin,
    asyncHandler(async (req, res) => {
      const sellers = await db
        .prepare(`
          SELECT id, name, email, phone
          FROM users
          WHERE role = ?
          ORDER BY name ASC
        `)
        .all(SELLER_ROLE);

      return res.json({
        success: true,
        sellers,
      });
    })
  );

  app.post(
    "/api/sellers",
    isAdmin,
    asyncHandler(async (req, res) => {
      const { name, email, password } = req.body || {};
      if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ message: "Name, email, and temporary password are required." });
      }

      const trimmedName = name.trim();
      const trimmedEmail = email.trim().toLowerCase();
      if (
        !trimmedName ||
        trimmedName.length > 120 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) ||
        trimmedEmail.length > 254 ||
        password.length < 10 ||
        password.length > 128
      ) {
        return res.status(400).json({
          message: "Provide a valid name, email, and temporary password with 10 to 128 characters.",
        });
      }

      const sellerId = crypto.randomUUID();
      const insertedSeller = await db
        .prepare(`
          INSERT INTO users (id, name, email, role, password)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (email) DO NOTHING
          RETURNING id, name, email, role
        `)
        .get(sellerId, trimmedName, trimmedEmail, SELLER_ROLE, await hashPassword(password));
      if (!insertedSeller) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }

      return res.status(201).json({ success: true, user: insertedSeller });
    })
  );

  app.patch(
    "/api/sellers/:id",
    isAdmin,
    asyncHandler(async (req, res) => {
      const { name, email, phone, password } = req.body || {};
      const normalizedName = typeof name === "string" ? name.trim() : "";
      const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
      const normalizedPhone = typeof phone === "string" ? phone.trim() : "";
      if (
        !normalizedName ||
        normalizedName.length > 120 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
        normalizedEmail.length > 254 ||
        normalizedPhone.length > 40 ||
        (password != null && password !== "" && (typeof password !== "string" || password.length < 10 || password.length > 128))
      ) {
        return res.status(400).json({
          message: "Provide a valid seller name, email, phone number, and optional password of 10 to 128 characters.",
        });
      }
      const seller = await db.prepare("SELECT id FROM users WHERE id = ? AND role = ?").get(req.params.id, SELLER_ROLE);
      if (!seller) return res.status(404).json({ message: "Seller account not found." });
      const emailOwner = await db
        .prepare("SELECT id FROM users WHERE email = ? AND id <> ?")
        .get(normalizedEmail, seller.id);
      if (emailOwner) return res.status(409).json({ message: "An account with this email already exists." });
      const updated = await db.transaction(async () => {
        if (!password) {
          return db
            .prepare(`UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ? AND role = ? RETURNING id, name, email, phone`)
            .get(normalizedName, normalizedEmail, normalizedPhone || null, seller.id, SELLER_ROLE);
        }
        const account = await db
          .prepare(
            `UPDATE users SET name = ?, email = ?, phone = ?, password = ? WHERE id = ? AND role = ? RETURNING id, name, email, phone`
          )
          .get(
            normalizedName,
            normalizedEmail,
            normalizedPhone || null,
            await hashPassword(password),
            seller.id,
            SELLER_ROLE
          );
        if (account) await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(account.id);
        return account;
      })();
      return res.json({ success: true, seller: updated });
    })
  );

  app.delete(
    "/api/sellers/:id",
    isAdmin,
    asyncHandler(async (req, res) => {
      const deleted = await db
        .prepare("DELETE FROM users WHERE id = ? AND role = ? RETURNING id, name, email")
        .get(req.params.id, SELLER_ROLE);
      if (!deleted) return res.status(404).json({ message: "Seller account not found." });
      return res.json({ success: true, seller: deleted });
    })
  );
}
