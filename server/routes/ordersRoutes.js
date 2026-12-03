import crypto from "node:crypto";
import { ghanaDate, ghanaTime, isMealScheduled, isTime, nextMealDate } from "../../lib/mealAvailability.js";
import { buildPaymentLines } from "../../lib/payments.js";
import {
  ADMIN_ROLE,
  CUSTOMER_ROLE,
  PAYMENT_RESERVATION_MS,
  SELLER_ROLE,
  asyncHandler,
  clientError,
  isPositiveInteger,
} from "../constants.js";

export function registerOrdersRoutes(
  app,
  {
    db,
    authenticate,
    isAdmin,
    isStaff,
    isBuyer,
    paymentInitializationRateLimit,
    paymentVerificationRateLimit,
    paymentsService,
    appBaseUrl,
    syncToCsv,
  }
) {
  app.get(
    "/api/sales",
    isAdmin,
    asyncHandler(async (req, res) => {
      res.set("Cache-Control", "no-store, max-age=0");
      const sales =
        await db
          .prepare(`
            SELECT s.*, m.name AS meal_name, a.seller_id AS assigned_seller_id,
              a.status AS assignment_status, p.status AS payment_status, p.reference AS order_reference
            FROM sales s LEFT JOIN meals m ON m.id = s.meal_id
            LEFT JOIN order_assignments a ON a.sale_id = s.id
            LEFT JOIN payments p ON p.reference = s.reference
            ORDER BY s.timestamp DESC
          `)
          .all();
      res.json(sales);
    })
  );

  app.get(
    "/api/orders",
    isStaff,
    asyncHandler(async (req, res) => {
      res.set("Cache-Control", "no-store, max-age=0");
      if (req.user.role !== SELLER_ROLE) {
        return res.status(403).json({ message: "Seller order access required." });
      }

      const orders = await db
        .prepare(`
          SELECT s.id, s.meal_id, s.quantity, s.customer_name, s.timestamp, s.pickup_time, s.pickup_date,
            s.order_status, m.name AS meal_name, a.seller_id AS assigned_seller_id,
            a.status AS assignment_status, p.status AS payment_status, p.reference AS order_reference
          FROM sales s JOIN meals m ON m.id = s.meal_id
          LEFT JOIN order_assignments a ON a.sale_id = s.id
          LEFT JOIN payments p ON p.reference = s.reference
          WHERE m.seller_id = ? OR (m.seller_id IS NULL AND (a.seller_id IS NULL OR a.seller_id = ?))
          ORDER BY s.timestamp DESC
        `)
        .all(req.user.id, req.user.id);
      res.json(orders);
    })
  );

  app.get(
    "/api/my-orders",
    isBuyer,
    asyncHandler(async (req, res) => {
      const orders = await db
        .prepare(`
          SELECT s.id, s.meal_id, m.name AS meal_name, s.quantity, s.total_price, s.timestamp,
            s.order_status, s.pickup_time, s.pickup_date, a.status AS assignment_status, p.status AS payment_status, p.reference AS order_reference
          FROM sales s JOIN meals m ON m.id = s.meal_id
          LEFT JOIN order_assignments a ON a.sale_id = s.id
          LEFT JOIN payments p ON p.reference = s.reference
          WHERE s.user_id = ? ORDER BY s.timestamp DESC
        `)
        .all(req.user.id);
      res.json(orders);
    })
  );

  app.patch(
    "/api/sales/:id/status",
    isStaff,
    asyncHandler(async (req, res) => {
      const status = String(req.body?.status || "").toLowerCase();
      const allowed = ["accepted", "preparing", "ready", "completed", "cancelled"];
      if (!allowed.includes(status)) return res.status(400).json({ message: "Invalid order status." });

      const update = db.transaction(async () => {
        const sale = await db
          .prepare(`
            SELECT s.*, m.name AS meal_name, m.seller_id AS meal_seller_id, p.status AS payment_status
            FROM sales s JOIN meals m ON m.id = s.meal_id
            LEFT JOIN payments p ON p.reference = s.reference
            WHERE s.id = ? FOR UPDATE OF s
          `)
          .get(req.params.id);
        if (!sale) throw clientError("Order not found.", 404);
        if (sale.payment_status && sale.payment_status !== "paid") {
          throw clientError("Only paid orders can be processed.", 409);
        }

        let assignment = await db
          .prepare("SELECT * FROM order_assignments WHERE sale_id = ? FOR UPDATE")
          .get(sale.id);
        if (!assignment) {
          await db
            .prepare(
              `INSERT INTO order_assignments (id, sale_id, seller_id, status, assigned_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              sale.id,
              sale.meal_seller_id || null,
              new Date().toISOString(),
              new Date().toISOString()
            );
          assignment = await db
            .prepare("SELECT * FROM order_assignments WHERE sale_id = ? FOR UPDATE")
            .get(sale.id);
        }

        if (req.user.role === SELLER_ROLE) {
          if (sale.meal_seller_id && sale.meal_seller_id !== req.user.id) {
            throw clientError("This order belongs to another seller.", 403);
          }
          if (assignment.seller_id && assignment.seller_id !== req.user.id) {
            throw clientError("Another seller has accepted this shared order.", 409);
          }
        }
        if (status !== "accepted" && assignment.status === "new") {
          throw clientError("Accept this order before updating its progress.", 409);
        }

        const now = new Date().toISOString();
        const assignedSeller = assignment.seller_id || (req.user.role === SELLER_ROLE ? req.user.id : null);
        await db
          .prepare("UPDATE order_assignments SET seller_id = ?, status = ?, updated_at = ? WHERE sale_id = ?")
          .run(assignedSeller, status, now, sale.id);
        await db.prepare("UPDATE sales SET order_status = ? WHERE id = ?").run(status, sale.id);

        const title = `Order ${status === "ready" ? "ready for pickup" : status}`;
        const message = `${sale.meal_name} (x${sale.quantity}) — order ${sale.reference || sale.id}.`;
        if (sale.user_id) {
          await db
            .prepare(`
              INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, related_id, timestamp, read_at)
              VALUES (?, ?, 'order', ?, ?, ?, ?, ?, NULL)
            `)
            .run(crypto.randomUUID(), sale.user_id, title, message, sale.meal_id, sale.id, now);
        }
        return { success: true, status, seller_id: assignedSeller };
      });

      res.json(await update());
    })
  );

  app.post(
    "/api/sales",
    isStaff,
    asyncHandler(async (req, res) => {
      const { meal_id, quantity, customer_name } = req.body || {};
      if (typeof meal_id !== "string" || !meal_id.trim() || !isPositiveInteger(quantity)) {
        return res.status(400).json({ message: "A meal and positive whole-number quantity are required." });
      }
      if (customer_name != null && (typeof customer_name !== "string" || customer_name.length > 120)) {
        return res.status(400).json({ message: "Customer name must be 120 characters or fewer." });
      }

      const processSale = db.transaction(async () => {
        const meal = await db
          .prepare("SELECT id, price, stock, availability_status, seller_id FROM meals WHERE id = ? FOR UPDATE")
          .get(meal_id.trim());
        if (!meal) throw clientError("Meal not found.", 404);
        if (req.user.role === SELLER_ROLE && meal.seller_id && meal.seller_id !== req.user.id) {
          throw clientError("This meal belongs to another seller.", 403);
        }
        if (meal.availability_status !== "available") {
          throw clientError("This meal is not currently available.", 409);
        }
        const reserved = Number(
          (
            await db
              .prepare(`
                SELECT COALESCE(SUM(payment_items.quantity), 0) AS quantity
                FROM payment_items
                JOIN payments ON payments.reference = payment_items.reference
                WHERE payment_items.meal_id = ?
                  AND payments.status = 'pending'
                  AND payments.reserved_until > ?
              `)
              .get(meal.id, new Date().toISOString())
          ).quantity
        );
        const preorderReserved = Number(
          (
            await db
              .prepare(`
                SELECT COALESCE(SUM(quantity), 0) AS quantity
                FROM preorders
                WHERE meal_id = ?
                  AND payment_status != 'paid'
                  AND status NOT IN ('Rejected', 'Cancelled', 'Completed', 'Collected')
              `)
              .get(meal.id)
          ).quantity
        );
        if (meal.stock - reserved - preorderReserved < Number(quantity)) {
          throw clientError("Not enough unreserved stock.", 409);
        }

        await db
          .prepare(
            "INSERT INTO sales (id, meal_id, quantity, total_price, customer_name, timestamp, user_id, order_status) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed')"
          )
          .run(
            crypto.randomUUID(),
            meal.id,
            Number(quantity),
            Number(meal.price) * Number(quantity),
            customer_name?.trim() || req.user.name,
            new Date().toISOString(),
            req.user.id
          );
        await db.prepare("UPDATE meals SET stock = stock - ? WHERE id = ?").run(Number(quantity), meal.id);
      });

      await processSale();
      await syncToCsv();
      res.json({ success: true });
    })
  );

  app.post("/api/payments/initialize", isBuyer, paymentInitializationRateLimit, async (req, res) => {
    const reference = `ebd_${crypto.randomUUID()}`;
    let order;
    try {
      const createPayment = db.transaction(async () => {
        const now = new Date();
        const nowIso = now.toISOString();
        await db
          .prepare("UPDATE payments SET status = 'expired' WHERE status = 'pending' AND reserved_until <= ?")
          .run(nowIso);

        if (!Array.isArray(req.body?.cart) || req.body.cart.length === 0 || req.body.cart.length > 50) {
          throw clientError("Your cart is empty or contains too many items.");
        }
        const requestedMealIds = [
          ...new Set(req.body.cart.map((item) => String(item?.meal?.id || item?.meal_id || "").trim())),
        ].sort();
        const meals = new Map();
        for (const mealId of requestedMealIds) {
          if (!mealId) continue;
          const meal = await db
            .prepare(
              "SELECT id, name, price, stock, availability_status, available_start, available_end, available_days FROM meals WHERE id = ? FOR UPDATE"
            )
            .get(mealId);
          if (meal) meals.set(mealId, meal);
        }
        try {
          order = buildPaymentLines(req.body.cart, (mealId) => meals.get(mealId), isTime);
        } catch (error) {
          throw clientError(error instanceof Error ? error.message : "Invalid payment order.");
        }
        const currentTime = ghanaTime(now);
        const currentDate = ghanaDate(now);
        for (const item of order.lines) {
          const meal = meals.get(item.meal_id);
          const time = item.pickup_time || currentTime;
          const date = item.pickup_time ? item.pickup_date ?? nextMealDate(meal, time, now) : currentDate;
          if (!isMealScheduled(meal, date, time) || `${date}T${time}` < `${currentDate}T${currentTime}`) {
            throw clientError(`${meal.name} is outside its ordering days or hours in Ghana time.`, 409);
          }
          item.pickup_date = item.pickup_time ? date : null;
        }

        const reservedQuantity = db.prepare(`
          SELECT COALESCE(SUM(payment_items.quantity), 0) AS quantity
          FROM payment_items
          JOIN payments ON payments.reference = payment_items.reference
          WHERE payment_items.meal_id = ?
            AND payments.status = 'pending'
            AND payments.reserved_until > ?
        `);
        const orderQuantityByMeal = new Map();
        for (const item of order.lines) {
          orderQuantityByMeal.set(item.meal_id, (orderQuantityByMeal.get(item.meal_id) || 0) + item.quantity);
        }
        for (const [mealId, quantity] of orderQuantityByMeal) {
          const meal = meals.get(mealId);
          if (meal && meal.availability_status !== "available") {
            throw clientError("One or more meals are not currently available.", 409);
          }
          const reserved = Number((await reservedQuantity.get(mealId, nowIso)).quantity);
          const preorderReserved = Number(
            (
              await db
                .prepare(`
                  SELECT COALESCE(SUM(quantity), 0) AS quantity
                  FROM preorders
                  WHERE meal_id = ?
                    AND payment_status != 'paid'
                    AND status NOT IN ('Rejected', 'Cancelled', 'Completed', 'Collected')
                `)
                .get(mealId)
            ).quantity
          );
          if (!meal || meal.stock < reserved + preorderReserved + quantity) {
            throw clientError("There is not enough stock to complete this order.", 409);
          }
        }

        const reservedUntil = new Date(now.getTime() + PAYMENT_RESERVATION_MS).toISOString();
        await db
          .prepare(`
            INSERT INTO payments (reference, user_id, amount_kobo, status, created_at, reserved_until)
            VALUES (?, ?, ?, 'pending', ?, ?)
          `)
          .run(reference, req.user.id, order.totalMinorUnits, nowIso, reservedUntil);

        const itemStatement = db.prepare(`
          INSERT INTO payment_items (reference, meal_id, quantity, pickup_time, pickup_date, unit_amount)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const item of order.lines) {
          await itemStatement.run(
            reference,
            item.meal_id,
            item.quantity,
            item.pickup_time,
            item.pickup_date,
            item.unit_amount
          );
        }
      });
      await createPayment();
    } catch (error) {
      if (Number.isInteger(error?.statusCode)) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error("Payment order creation failed:", error);
      return res.status(500).json({ message: "Unable to prepare checkout." });
    }

    try {
      const baseUrl = appBaseUrl || `${req.protocol}://${req.get("host")}`;
      const initialized = await paymentsService.paystackRequest("/transaction/initialize", {
        method: "POST",
        body: JSON.stringify({
          email: req.user.email,
          amount: String(order.totalMinorUnits),
          currency: "GHS",
          reference,
          callback_url: `${baseUrl}/?payment=return`,
          channels: ["card", "mobile_money"],
          metadata: {
            user_id: req.user.id,
            item_count: order.lines.reduce((sum, item) => sum + item.quantity, 0),
          },
        }),
      });
      const authorizationUrl = new URL(initialized.authorization_url);
      if (
        authorizationUrl.protocol !== "https:" ||
        !["checkout.paystack.com", "paystack.com"].includes(authorizationUrl.hostname) ||
        typeof initialized.access_code !== "string" ||
        !initialized.access_code.trim() ||
        initialized.reference !== reference
      ) {
        throw new Error("Payment provider returned invalid checkout details.");
      }
      res.json({
        access_code: initialized.access_code,
        authorization_url: authorizationUrl.toString(),
        reference,
      });
    } catch (error) {
      // Release the stock reservation immediately if Paystack checkout initialization failed.
      await db
        .prepare("UPDATE payments SET status = 'failed' WHERE reference = ? AND status = 'pending'")
        .run(reference)
        .catch((releaseError) =>
          console.error("Failed to release abandoned payment reservation:", releaseError)
        );
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 502;
      res.status(status).json({ message: error instanceof Error ? error.message : "Unable to start checkout." });
    }
  });

  app.post("/api/payments/verify/:reference", isBuyer, paymentVerificationRateLimit, async (req, res) => {
    const payment = await db
      .prepare("SELECT * FROM payments WHERE reference = ? AND user_id = ?")
      .get(req.params.reference, req.user.id);
    if (!payment) return res.status(404).json({ message: "Payment not found." });

    try {
      const status = await paymentsService.verifyAndFulfillPayment(payment.reference);
      res.json({ status });
    } catch (error) {
      console.error("Payment verification failed:", error);
      res.status(Number.isInteger(error?.statusCode) ? error.statusCode : 502).json({
        message: "Unable to confirm payment yet. Your order has not been marked paid.",
      });
    }
  });

  app.get(
    "/api/preorders",
    authenticate,
    asyncHandler(async (req, res) => {
      const preorders =
        req.user.role === CUSTOMER_ROLE
          ? await db.prepare("SELECT * FROM preorders WHERE user_id = ? ORDER BY timestamp DESC").all(req.user.id)
          : req.user.role === SELLER_ROLE
            ? await db
                .prepare(
                  "SELECT p.*, m.name AS meal_name, m.seller_id AS meal_seller_id FROM preorders p JOIN meals m ON m.id = p.meal_id WHERE p.seller_id = ? OR (p.seller_id IS NULL AND m.seller_id IS NULL) ORDER BY p.timestamp DESC"
                )
                .all(req.user.id)
            : await db.prepare("SELECT * FROM preorders ORDER BY timestamp DESC").all();
      res.json(preorders);
    })
  );

  app.post(
    "/api/preorders",
    isBuyer,
    asyncHandler(async (req, res) => {
      const { meal_id, quantity, pickup_time, pickup_date } = req.body || {};
      if (typeof meal_id !== "string" || !meal_id.trim() || !isPositiveInteger(quantity) || !isTime(pickup_time)) {
        return res.status(400).json({
          message: "A meal, positive whole-number quantity, and valid pickup time are required.",
        });
      }

      const createPreorder = db.transaction(async () => {
        const meal = await db
          .prepare(
            "SELECT id, seller_id, name, stock, availability_status, available_start, available_end, available_days FROM meals WHERE id = ? FOR UPDATE"
          )
          .get(meal_id.trim());
        if (!meal) throw clientError("Meal not found.", 404);

        const today = new Date();
        const nowIso = today.toISOString();
        const date = pickup_date ?? nextMealDate(meal, pickup_time, today);
        const reserved = Number(
          (
            await db
              .prepare(`
                SELECT COALESCE(SUM(payment_items.quantity), 0) AS quantity
                FROM payment_items
                JOIN payments ON payments.reference = payment_items.reference
                WHERE payment_items.meal_id = ?
                  AND payments.status = 'pending'
                  AND payments.reserved_until > ?
              `)
              .get(meal.id, nowIso)
          ).quantity
        );
        const preorderReserved = Number(
          (
            await db
              .prepare(`
                SELECT COALESCE(SUM(quantity), 0) AS quantity
                FROM preorders
                WHERE meal_id = ?
                  AND payment_status != 'paid'
                  AND status NOT IN ('Rejected', 'Cancelled', 'Completed', 'Collected')
              `)
              .get(meal.id)
          ).quantity
        );
        if (
          meal.availability_status !== "available" ||
          meal.stock - reserved - preorderReserved < Number(quantity) ||
          !isMealScheduled(meal, date, pickup_time) ||
          `${date}T${pickup_time}` < `${ghanaDate(today)}T${ghanaTime(today)}`
        ) {
          throw clientError(
            "This meal cannot be reserved at that pickup time. Check its stock and Ghana ordering hours.",
            409
          );
        }

        const preorderId = crypto.randomUUID();
        await db
          .prepare(
            "INSERT INTO preorders (id, customer_name, meal_id, quantity, pickup_time, pickup_date, status, timestamp, user_id, seller_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .run(
            preorderId,
            req.user.name,
            meal.id,
            Number(quantity),
            pickup_time,
            date,
            "Pending",
            nowIso,
            req.user.id,
            meal.seller_id || null
          );

        const recipients = meal.seller_id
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
              `${meal.name} (x${quantity}) requested for pickup: ${date} ${pickup_time}.`,
              meal.id,
              preorderId,
              nowIso
            );
        }
      });

      await createPreorder();
      res.json({ success: true });
    })
  );

  app.patch(
    "/api/preorders/:id",
    isStaff,
    asyncHandler(async (req, res) => {
      const { status } = req.body || {};
      const nextStatus = { Ready: "Ready", Collected: "Completed" }[status] || status;
      const transitions = {
        Pending: ["Accepted", "Rejected", "Ready"],
        Accepted: ["Preparing", "Cancelled"],
        Preparing: ["Ready"],
        Ready: ["Completed", "Collected"],
      };
      if (!Object.values(transitions).flat().includes(nextStatus)) {
        return res.status(400).json({ message: "Invalid pre-order status." });
      }

      const update = db.transaction(async () => {
        const preorder = await db
          .prepare(
            "SELECT p.*, m.name AS meal_name, m.seller_id AS owner_id, m.stock FROM preorders p JOIN meals m ON m.id = p.meal_id WHERE p.id = ? FOR UPDATE"
          )
          .get(req.params.id);
        if (!preorder) throw clientError("Pre-order not found.", 404);
        if (req.user.role === SELLER_ROLE) {
          if (preorder.owner_id && preorder.owner_id !== req.user.id) {
            throw clientError("This pre-order belongs to another seller.", 403);
          }
          if (preorder.seller_id && preorder.seller_id !== req.user.id) {
            throw clientError("Another seller is handling this pre-order.", 409);
          }
        }
        if (!(transitions[preorder.status] || []).includes(nextStatus)) {
          throw clientError("This pre-order status has already changed.", 409);
        }

        if (nextStatus === "Completed" && preorder.payment_status !== "paid") {
          if (Number(preorder.stock) < Number(preorder.quantity)) {
            throw clientError("Not enough stock is available to complete this pre-order.", 409);
          }
          await db
            .prepare("UPDATE meals SET stock = stock - ? WHERE id = ?")
            .run(Number(preorder.quantity), preorder.meal_id);
        }

        const now = new Date().toISOString();
        const sellerId = preorder.seller_id || (req.user.role === SELLER_ROLE ? req.user.id : preorder.owner_id);
        const updated = await db
          .prepare(
            "UPDATE preorders SET status = ?, seller_id = ? WHERE id = ? AND status = ? AND (? = ? OR seller_id IS NULL OR seller_id = ?)"
          )
          .run(nextStatus, sellerId || null, preorder.id, preorder.status, req.user.role, ADMIN_ROLE, req.user.id);
        if (!updated.changes) {
          throw clientError("This pre-order status has already changed.", 409);
        }

        if (preorder.user_id) {
          await db
            .prepare(
              "INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, related_id, timestamp, read_at) VALUES (?, ?, 'preorder', ?, ?, ?, ?, ?, NULL)"
            )
            .run(
              crypto.randomUUID(),
              preorder.user_id,
              `Pre-order ${nextStatus.toLowerCase()}`,
              `${preorder.meal_name} (x${preorder.quantity}) for ${[preorder.pickup_date, preorder.pickup_time].filter(Boolean).join(" ")} is ${nextStatus.toLowerCase()}.`,
              preorder.meal_id,
              preorder.id,
              now
            );
        }
        return { success: true, status: nextStatus };
      });
      res.json(await update());
    })
  );
}
