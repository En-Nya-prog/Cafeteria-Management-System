import crypto from "node:crypto";
import { sendSellerOrderEmail, sendSellerOrderSms } from "../../lib/mealNotifications.js";
import { isVerifiedPaystackPayment } from "../../lib/payments.js";
import { SELLER_ROLE } from "../constants.js";

export function createPaymentsService({ db, paystackSecretKey, appBaseUrl, syncToCsv }) {
  const paystackRequest = async (endpoint, options = {}) => {
    if (!paystackSecretKey) {
      const error = new Error("Online payments are not configured.");
      error.statusCode = 503;
      throw error;
    }

    let response;
    try {
      response = await fetch(`https://api.paystack.co${endpoint}`, {
        ...options,
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${paystackSecretKey}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
    } catch (error) {
      console.error("Paystack request failed:", error);
      const requestError = new Error("Payment provider is temporarily unavailable.");
      requestError.statusCode = 502;
      throw requestError;
    }

    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.status || !result?.data) {
      console.error(
        "Paystack returned an unsuccessful response:",
        response.status,
        result?.message || "invalid response"
      );
      const requestError = new Error("Payment provider could not process the request.");
      requestError.statusCode = 502;
      throw requestError;
    }
    return result.data;
  };

  const fulfillVerifiedPayment = db.transaction(async (reference) => {
    const payment = await db.prepare("SELECT * FROM payments WHERE reference = ? FOR UPDATE").get(reference);
    if (!payment) throw new Error("Payment reference not found.");
    if (payment.status === "paid") return "paid";
    if (payment.status === "needs_review") return "needs_review";
    if (payment.status !== "pending" || Date.parse(payment.reserved_until) <= Date.now()) {
      await db
        .prepare("UPDATE payments SET status = 'needs_review', verified_at = ? WHERE reference = ?")
        .run(new Date().toISOString(), reference);
      return "needs_review";
    }

    const items = await db.prepare("SELECT * FROM payment_items WHERE reference = ?").all(reference);
    const user = await db.prepare("SELECT name FROM users WHERE id = ?").get(payment.user_id);
    if (!user) throw new Error("Payment account no longer exists.");
    const requiredByMeal = new Map();
    for (const item of items) {
      requiredByMeal.set(item.meal_id, (requiredByMeal.get(item.meal_id) || 0) + item.quantity);
    }

    const now = new Date().toISOString();
    const meals = new Map();
    for (const mealId of [...requiredByMeal.keys()].sort()) {
      const meal = await db.prepare("SELECT stock FROM meals WHERE id = ? FOR UPDATE").get(mealId);
      if (meal) meals.set(mealId, meal);
    }
    for (const [mealId, requiredQuantity] of requiredByMeal) {
      const meal = meals.get(mealId);
      const reservedElsewhere = Number(
        (
          await db
            .prepare(`
              SELECT COALESCE(SUM(payment_items.quantity), 0) AS quantity
              FROM payment_items
              JOIN payments ON payments.reference = payment_items.reference
              WHERE payment_items.meal_id = ?
                AND payments.reference != ?
                AND payments.status = 'pending'
                AND payments.reserved_until > ?
            `)
            .get(mealId, reference, now)
        ).quantity
      );
      if (!meal || meal.stock < reservedElsewhere + requiredQuantity) {
        await db
          .prepare("UPDATE payments SET status = 'needs_review', verified_at = ? WHERE reference = ?")
          .run(now, reference);
        return "needs_review";
      }
    }

    const saleStatement = db.prepare(`
      INSERT INTO sales (id, meal_id, quantity, total_price, customer_name, timestamp, user_id, reference, pickup_time, pickup_date, order_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')
    `);
    const preorderStatement = db.prepare(`
      INSERT INTO preorders (id, customer_name, meal_id, quantity, pickup_time, pickup_date, status, timestamp, user_id)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `);
    for (const item of items) {
      const saleId = crypto.randomUUID();
      const meal = await db.prepare("SELECT seller_id, name FROM meals WHERE id = ?").get(item.meal_id);
      await saleStatement.run(
        saleId,
        item.meal_id,
        item.quantity,
        (item.unit_amount * item.quantity) / 100,
        user.name,
        now,
        payment.user_id,
        reference,
        item.pickup_time,
        item.pickup_date
      );
      await db
        .prepare(`
          INSERT INTO order_assignments (id, sale_id, seller_id, status, assigned_at, updated_at)
          VALUES (?, ?, ?, 'new', ?, ?)
          ON CONFLICT (sale_id) DO NOTHING
        `)
        .run(crypto.randomUUID(), saleId, meal?.seller_id || null, now, now);

      if (meal?.seller_id) {
        await db
          .prepare(`
            INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, related_id, timestamp, read_at)
            VALUES (?, ?, 'order', 'New buyer order', ?, ?, ?, ?, NULL)
          `)
          .run(crypto.randomUUID(), meal.seller_id, `${meal.name} was ordered (${item.quantity}).`, item.meal_id, saleId, now);
      } else {
        const sellerAccounts = await db.prepare("SELECT id FROM users WHERE role = ?").all(SELLER_ROLE);
        for (const seller of sellerAccounts) {
          await db
            .prepare(`
              INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, related_id, timestamp, read_at)
              VALUES (?, ?, 'order', 'New shared-menu order', ?, ?, ?, ?, NULL)
            `)
            .run(
              crypto.randomUUID(),
              seller.id,
              `${meal?.name || "A shared menu meal"} was ordered (${item.quantity}); accept it to take responsibility.`,
              item.meal_id,
              saleId,
              now
            );
        }
      }

      if (item.pickup_time) {
        const preorderId = crypto.randomUUID();
        await preorderStatement.run(
          preorderId,
          user.name,
          item.meal_id,
          item.quantity,
          item.pickup_time,
          item.pickup_date,
          now,
          payment.user_id
        );
        await db
          .prepare("UPDATE preorders SET seller_id = ?, payment_status = 'paid' WHERE id = ?")
          .run(meal?.seller_id || null, preorderId);
        const recipients = meal?.seller_id
          ? [{ id: meal.seller_id }]
          : await db.prepare("SELECT id FROM users WHERE role = ?").all(SELLER_ROLE);
        for (const recipient of recipients) {
          await db
            .prepare(
              "INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, related_id, timestamp, read_at) VALUES (?, ?, 'preorder', 'New pre-order', ?, ?, ?, ?, NULL)"
            )
            .run(
              crypto.randomUUID(),
              recipient.id,
              `${meal?.name || "Shared menu meal"} (x${item.quantity}) requested for pickup: ${[item.pickup_date, item.pickup_time].filter(Boolean).join(" ")}.`,
              item.meal_id,
              preorderId,
              now
            );
        }
      }
    }
    for (const [mealId, quantity] of requiredByMeal) {
      await db.prepare("UPDATE meals SET stock = stock - ? WHERE id = ?").run(quantity, mealId);
    }
    await db
      .prepare("UPDATE payments SET status = 'paid', verified_at = ? WHERE reference = ?")
      .run(now, reference);
    return "paid";
  });

  const notifySellersOfPaidOrder = async (reference) => {
    try {
      const payment = await db
        .prepare("SELECT user_id FROM payments WHERE reference = ? AND status = 'paid'")
        .get(reference);
      if (!payment) return;

      const buyer = await db.prepare("SELECT name FROM users WHERE id = ?").get(payment.user_id);
      if (!buyer) return;

      const orderItems = await db
        .prepare(`
          SELECT
            u.id AS seller_id,
            u.name AS seller_name,
            u.email AS seller_email,
            u.phone AS seller_phone,
            m.name AS meal_name,
            pi.quantity,
            pi.unit_amount
          FROM payment_items pi
          JOIN meals m ON m.id = pi.meal_id
          JOIN users u ON u.id = m.seller_id
          WHERE pi.reference = ?
            AND u.role = ?
          ORDER BY u.id, m.name
        `)
        .all(reference, SELLER_ROLE);

      const sellers = new Map();
      for (const item of orderItems) {
        if (!sellers.has(item.seller_id)) {
          sellers.set(item.seller_id, {
            id: item.seller_id,
            name: item.seller_name,
            email: item.seller_email,
            phone: item.seller_phone,
            items: [],
            totalAmount: 0,
          });
        }
        const seller = sellers.get(item.seller_id);
        const unitPrice = Number(item.unit_amount) / 100;
        seller.items.push({
          name: item.meal_name,
          quantity: Number(item.quantity),
          unitPrice,
        });
        seller.totalAmount += unitPrice * Number(item.quantity);
      }

      const appUrl = appBaseUrl || "http://localhost:3000";
      const buyerName = buyer.name || "Customer";

      const deliver = async (seller, channel, send) => {
        const now = new Date();
        const timestamp = now.toISOString();
        const staleBefore = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

        const claim = await db
          .prepare(`
            INSERT INTO seller_order_notification_deliveries
              (reference, seller_id, channel, status, updated_at)
            VALUES (?, ?, ?, 'sending', ?)
            ON CONFLICT (reference, seller_id, channel)
            DO UPDATE SET
              status = 'sending',
              updated_at = EXCLUDED.updated_at
            WHERE
              seller_order_notification_deliveries.status = 'failed'
              OR (
                seller_order_notification_deliveries.status = 'sending'
                AND seller_order_notification_deliveries.updated_at < ?
              )
            RETURNING channel
          `)
          .get(reference, seller.id, channel, timestamp, staleBefore);

        if (!claim) return;

        try {
          await send();
          await db
            .prepare(`
              UPDATE seller_order_notification_deliveries
              SET status = 'sent', updated_at = ?
              WHERE reference = ? AND seller_id = ? AND channel = ?
            `)
            .run(new Date().toISOString(), reference, seller.id, channel);
        } catch (error) {
          await db
            .prepare(`
              UPDATE seller_order_notification_deliveries
              SET status = 'failed', updated_at = ?
              WHERE reference = ? AND seller_id = ? AND channel = ?
            `)
            .run(new Date().toISOString(), reference, seller.id, channel);
          console.error(`Seller ${channel} notification failed for ${seller.id}:`, error);
        }
      };

      for (const seller of sellers.values()) {
        const tasks = [];
        if (seller.email) {
          tasks.push(
            deliver(seller, "email", () =>
              sendSellerOrderEmail({
                sellerEmail: seller.email,
                sellerName: seller.name,
                buyerName,
                orderReference: reference,
                items: seller.items,
                totalAmount: seller.totalAmount,
                appUrl,
              })
            )
          );
        }
        if (seller.phone) {
          tasks.push(
            deliver(seller, "sms", () =>
              sendSellerOrderSms({
                phone: seller.phone,
                sellerName: seller.name,
                buyerName,
                orderReference: reference,
                items: seller.items,
                totalAmount: seller.totalAmount,
              })
            )
          );
        }
        await Promise.allSettled(tasks);
      }
    } catch (error) {
      console.error("Seller order notifications could not be processed:", error);
    }
  };

  const verifyAndFulfillPayment = async (reference) => {
    if (typeof reference !== "string" || !/^ebd_[a-f0-9-]{36}$/.test(reference)) {
      throw new Error("Invalid payment reference.");
    }

    const payment = await db.prepare("SELECT * FROM payments WHERE reference = ?").get(reference);
    if (!payment) throw new Error("Payment reference not found.");

    if (payment.status === "paid") {
      await notifySellersOfPaidOrder(reference);
      return "paid";
    }
    if (payment.status === "needs_review") return "needs_review";

    const transaction = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, {
      method: "GET",
      headers: {},
    });

    if (transaction.status !== "success") {
      if (transaction.status === "failed" || transaction.status === "abandoned") {
        await db
          .prepare("UPDATE payments SET status = 'failed' WHERE reference = ? AND status = 'pending'")
          .run(reference);
        return "failed";
      }
      return Date.parse(payment.reserved_until) <= Date.now() ? "expired" : "pending";
    }

    const user = await db.prepare("SELECT email FROM users WHERE id = ?").get(payment.user_id);
    if (!user || !isVerifiedPaystackPayment(transaction, payment, user.email)) {
      throw new Error("Payment provider verification did not match this order.");
    }

    const status = await fulfillVerifiedPayment(reference);
    if (status === "paid") {
      await syncToCsv?.();
      await notifySellersOfPaidOrder(reference);
    }
    return status;
  };

  return {
    paystackRequest,
    fulfillVerifiedPayment,
    notifySellersOfPaidOrder,
    verifyAndFulfillPayment,
  };
}
