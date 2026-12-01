import crypto from "node:crypto";
import { ADMIN_ROLE, CUSTOMER_ROLE, SELLER_ROLE, asyncHandler } from "../constants.js";

export function registerCommunityRoutes(app, { db, authenticate, isAdmin, isStaff, isBuyer }) {
  app.get(
    "/api/audit-log",
    isAdmin,
    asyncHandler(async (req, res) => {
      const { before } = req.query;
      if (
        before !== undefined &&
        (typeof before !== "string" || !/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n)
      ) {
        return res.status(400).json({ message: "Invalid audit log cursor." });
      }
      const events = await db
        .prepare(`
          SELECT * FROM cafeteria_audit_log
          WHERE (?::bigint IS NULL OR id < ?::bigint)
          ORDER BY id DESC LIMIT 51
        `)
        .all(before ?? null, before ?? null);
      res.set("Cache-Control", "no-store");
      res.json({ events: events.slice(0, 50), next: events.length > 50 ? events[49].id : null });
    })
  );

  app.get(
    "/api/feedback",
    authenticate,
    asyncHandler(async (req, res) => {
      const feedback =
        req.user.role === CUSTOMER_ROLE
          ? await db.prepare("SELECT * FROM feedback WHERE user_id = ? ORDER BY timestamp DESC").all(req.user.id)
          : req.user.role === SELLER_ROLE
            ? await db
                .prepare(`
                  SELECT f.*
                  FROM feedback f
                  JOIN meals m ON m.id = f.meal_id
                  WHERE m.seller_id = ? OR m.seller_id IS NULL
                  ORDER BY f.timestamp DESC
                `)
                .all(req.user.id)
            : await db.prepare("SELECT * FROM feedback ORDER BY timestamp DESC").all();
      res.json(feedback);
    })
  );

  app.post(
    "/api/feedback",
    authenticate,
    asyncHandler(async (req, res) => {
      const { meal_id, rating, comment } = req.body || {};
      if (
        typeof meal_id !== "string" ||
        !meal_id.trim() ||
        !Number.isInteger(Number(rating)) ||
        Number(rating) < 1 ||
        Number(rating) > 5 ||
        typeof comment !== "string" ||
        !comment.trim() ||
        comment.length > 2000
      ) {
        return res.status(400).json({
          message: "Provide a meal, a rating from 1 to 5, and a comment of at most 2,000 characters.",
        });
      }
      const meal = await db.prepare("SELECT id FROM meals WHERE id = ?").get(meal_id.trim());
      if (!meal) return res.status(404).json({ message: "Meal not found." });
      await db
        .prepare(
          "INSERT INTO feedback (id, customer_name, meal_id, rating, comment, timestamp, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          crypto.randomUUID(),
          req.user.name,
          meal.id,
          Number(rating),
          comment.trim(),
          new Date().toISOString(),
          req.user.id
        );
      res.json({ success: true });
    })
  );

  app.get(
    "/api/notifications",
    authenticate,
    asyncHandler(async (req, res) => {
      if (req.user.role === CUSTOMER_ROLE) {
        const notifications = await db
          .prepare(`
            SELECT id, type, title, message, meal_id, timestamp, read_at
            FROM user_notifications
            WHERE user_id = ?
            ORDER BY timestamp DESC
          `)
          .all(req.user.id);
        return res.json(notifications);
      }
      if (req.user.role === SELLER_ROLE) {
        const notifications = await db
          .prepare(`
            SELECT id, type, title, message, meal_id, related_id, timestamp, read_at
            FROM user_notifications WHERE user_id = ? ORDER BY timestamp DESC
          `)
          .all(req.user.id);
        return res.json(notifications);
      }
      if (![ADMIN_ROLE, SELLER_ROLE].includes(req.user.role)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      const notifications = await db.prepare("SELECT * FROM notifications ORDER BY timestamp DESC").all();
      res.json(notifications);
    })
  );

  app.post(
    "/api/notifications/read",
    authenticate,
    asyncHandler(async (req, res) => {
      const readAt = new Date().toISOString();
      const { id } = req.body || {};

      if (id) {
        await db
          .prepare(`
            UPDATE user_notifications
            SET read_at = ?
            WHERE (id::text = ?::text OR id = ?) AND user_id = ?
          `)
          .run(readAt, String(id).trim(), String(id).trim(), req.user.id);
      } else {
        await db
          .prepare(`
            UPDATE user_notifications
            SET read_at = ?
            WHERE user_id = ?
          `)
          .run(readAt, req.user.id);
      }

      res.json({ success: true, readAt });
    })
  );

  app.post(
    "/api/notifications/:id/read",
    authenticate,
    asyncHandler(async (req, res) => {
      const readAt = new Date().toISOString();
      const id = String(req.params.id).trim();

      await db
        .prepare(`
          UPDATE user_notifications
          SET read_at = ?
          WHERE (id::text = ?::text OR id = ?) AND user_id = ?
        `)
        .run(readAt, id, id, req.user.id);

      res.json({ success: true, readAt });
    })
  );

  app.get(
    "/api/notification-preferences",
    isBuyer,
    asyncHandler(async (req, res) => {
      const preferences = await db
        .prepare(`
          SELECT phone, meal_email_opt_in, meal_sms_opt_in
          FROM users
          WHERE id = ?
        `)
        .get(req.user.id);
      res.json({
        phone: preferences.phone || "",
        email_opt_in: preferences.meal_email_opt_in,
        sms_opt_in: preferences.meal_sms_opt_in,
      });
    })
  );

  app.put(
    "/api/notification-preferences",
    isBuyer,
    asyncHandler(async (req, res) => {
      const { phone, email_opt_in, sms_opt_in } = req.body || {};
      if (typeof phone !== "string" || typeof email_opt_in !== "boolean" || typeof sms_opt_in !== "boolean") {
        return res.status(400).json({ message: "Provide a phone number and email/SMS notification choices." });
      }
      const normalizedPhone = phone.trim();
      if (
        (sms_opt_in && !/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) ||
        (!sms_opt_in && normalizedPhone && !/^\+[1-9]\d{7,14}$/.test(normalizedPhone))
      ) {
        return res
          .status(400)
          .json({ message: "Enter the phone number in international format, such as +233241234567." });
      }
      await db
        .prepare(`
          UPDATE users
          SET phone = ?, meal_email_opt_in = ?, meal_sms_opt_in = ?
          WHERE id = ?
        `)
        .run(normalizedPhone || null, email_opt_in, sms_opt_in, req.user.id);
      res.json({ success: true });
    })
  );

  app.post(
    "/api/notifications",
    isStaff,
    asyncHandler(async (req, res) => {
      const { message, recipients_count, channel } = req.body || {};
      if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 2000 ||
        !Number.isSafeInteger(Number(recipients_count)) ||
        Number(recipients_count) < 0 ||
        !["SMS", "Email"].includes(channel)
      ) {
        return res.status(400).json({ message: "Provide a message, recipient count, and SMS or Email channel." });
      }
      await db
        .prepare("INSERT INTO notifications (id, message, recipients_count, channel, timestamp) VALUES (?, ?, ?, ?, ?)")
        .run(crypto.randomUUID(), message.trim(), Number(recipients_count), channel, new Date().toISOString());
      res.json({ success: true });
    })
  );
}
