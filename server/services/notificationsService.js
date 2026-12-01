import crypto from "node:crypto";
import { sendMealEmail, sendMealSms } from "../../lib/mealNotifications.js";
import { CUSTOMER_ROLE } from "../constants.js";

export async function notifyBuyersOfMealChange(db, meal, appUrl, action) {
  const buyers = await db
    .prepare(`
      SELECT id, email, phone, meal_email_opt_in, meal_sms_opt_in
      FROM users
      WHERE role = ?
    `)
    .all(CUSTOMER_ROLE);

  const timestamp = new Date().toISOString();
  const title = action === "updated" ? "Meal updated" : "New meal available";
  const message =
    action === "updated"
      ? `${meal.name} has been updated and is available for GHS ${Number(meal.price).toFixed(2)}.`
      : `${meal.name} is now available for GHS ${Number(meal.price).toFixed(2)}.`;

  for (let offset = 0; offset < buyers.length; offset += 500) {
    const batch = buyers.slice(offset, offset + 500);
    const placeholders = batch.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const params = batch.flatMap((buyer) => [
      crypto.randomUUID(),
      buyer.id,
      "meal",
      title,
      message,
      meal.id,
      timestamp,
      null,
    ]);
    await db
      .prepare(`
        INSERT INTO user_notifications (id, user_id, type, title, message, meal_id, timestamp, read_at)
        VALUES ${placeholders}
      `)
      .run(...params);
  }

  const deliverToOptedInBuyers = async (channel, optedInBuyers, send) => {
    const results = await Promise.allSettled(optedInBuyers.map((buyer) => send(buyer)));
    let failed = 0;
    results.forEach((result, index) => {
      if (result.status !== "rejected") return;
      failed += 1;
      console.error(
        `New meal ${channel} notification failed for buyer ${optedInBuyers[index].id}:`,
        result.reason
      );
    });
    return { sent: results.length - failed, failed };
  };

  const emailBuyers = buyers.filter((buyer) => buyer.meal_email_opt_in);
  const smsBuyers = buyers.filter((buyer) => buyer.meal_sms_opt_in && buyer.phone);
  const [email, sms] = await Promise.all([
    deliverToOptedInBuyers("email", emailBuyers, (buyer) =>
      sendMealEmail({ buyerEmail: buyer.email, meal, appUrl, action })
    ),
    deliverToOptedInBuyers("SMS", smsBuyers, (buyer) =>
      sendMealSms({ phone: buyer.phone, meal, appUrl, action })
    ),
  ]);

  return { inApp: buyers.length, email, sms };
}
