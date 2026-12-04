import crypto from "node:crypto";
import multer from "multer";
import { put } from "@vercel/blob";
import { DAILY_MEAL_DAYS, isTime, normalizeMealDays } from "../../lib/mealAvailability.js";
import { ADMIN_ROLE, SELLER_ROLE, asyncHandler } from "../constants.js";
import { notifyBuyersOfMealChange } from "../services/notificationsService.js";

const isSafeImageUrl = (value) => {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//");
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

export function registerMealsRoutes(app, { db, isStaff, isVercel, uploadsDir, appBaseUrl, syncToCsv }) {
  const storage = isVercel
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadsDir),
        filename: (req, file, cb) => {
          const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
          const extension = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[file.mimetype];
          cb(null, uniqueSuffix + extension);
        },
      });

  const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
        return cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", "image"));
      }
      cb(null, true);
    },
  });

  const saveUploadedImage = async (file) => {
    if (!isVercel) return `/uploads/${file.filename}`;
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      throw Object.assign(new Error("Image storage is not configured. Connect a Vercel Blob store."), {
        statusCode: 503,
      });
    }

    const extension = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[file.mimetype];
    const blob = await put(`meals/${crypto.randomUUID()}${extension}`, file.buffer, {
      access: "public",
      addRandomSuffix: true,
    });
    return blob.url;
  };

  app.get(
    "/api/meals",
    asyncHandler(async (req, res) => {
      const meals = await db.prepare("SELECT * FROM meals").all();
      res.json(meals);
    })
  );

  app.get(
    "/api/inventory",
    isStaff,
    asyncHandler(async (req, res) => {
      const inventory = await db.prepare("SELECT * FROM meals ORDER BY name").all();
      res.json(inventory);
    })
  );

  app.get(
    "/api/inventory/low-stock",
    isStaff,
    asyncHandler(async (req, res) => {
      const meals = await db.prepare("SELECT * FROM meals").all();
      const lowStock = meals.filter((meal) => {
        const stock = Number(meal.stock ?? 0);
        const threshold = Number(meal.minimum_threshold ?? meal.lowStockThreshold ?? 10);
        return stock <= threshold;
      });
      res.json(lowStock);
    })
  );

  app.post(
    "/api/upload",
    isStaff,
    upload.single("image"),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }
      const imageUrl = await saveUploadedImage(req.file);
      res.json({ url: imageUrl, imageUrl });
    })
  );

  app.post(
    "/api/meals",
    isStaff,
    upload.single("image"),
    asyncHandler(async (req, res) => {
      const {
        id,
        name,
        category,
        description,
        price,
        stock,
        image_url,
        imageUrl,
        available_start,
        available_end,
        available_days,
        availability_status,
        notify_buyers,
      } = req.body;

      const resolvedImageUrl = (image_url || imageUrl || null)?.trim?.() || null;
      const parsedPrice = Number(price);
      const parsedStock = Number(stock);
      const normalizedAvailability = availability_status || "available";
      const normalizedDays = normalizeMealDays(available_days);

      if (available_days !== undefined && !normalizedDays) {
        return res.status(400).json({ message: "Choose at least one available day." });
      }
      if (
        typeof id !== "string" ||
        !id.trim() ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 120 ||
        typeof category !== "string" ||
        !category.trim() ||
        category.length > 80 ||
        !Number.isFinite(parsedPrice) ||
        parsedPrice < 0 ||
        !Number.isSafeInteger(parsedStock) ||
        parsedStock < 0 ||
        !["available", "unavailable", "sold_out"].includes(normalizedAvailability) ||
        !isTime(available_start) ||
        !isTime(available_end) ||
        (description != null && (typeof description !== "string" || description.length > 2000)) ||
        !isSafeImageUrl(resolvedImageUrl)
      ) {
        return res.status(400).json({ message: "Invalid meal details." });
      }

      const existingMeal = await db.prepare("SELECT seller_id, available_days FROM meals WHERE id = ?").get(id.trim());
      if (req.user.role === SELLER_ROLE && existingMeal && existingMeal.seller_id !== req.user.id) {
        return res.status(403).json({ message: "You can only manage foods that you added." });
      }

      const sellerId = req.user.role === SELLER_ROLE ? req.user.id : null;
      const availableDays =
        normalizedDays || normalizeMealDays(existingMeal?.available_days) || DAILY_MEAL_DAYS;
      const hasScheduleDuplicate = async () => {
        const existingMeals = await db
          .prepare(`
            SELECT id, available_days FROM meals
            WHERE seller_id = ? AND lower(trim(name)) = ? AND id <> ?
          `)
          .all(sellerId, name.trim().toLowerCase(), id.trim());
        const selectedDays = new Set(availableDays.split(","));
        return existingMeals.some((meal) => {
          const mealDays = (normalizeMealDays(meal.available_days) || DAILY_MEAL_DAYS).split(",");
          return mealDays.some((day) => selectedDays.has(day));
        });
      };
      const duplicateResponse = () =>
        res.status(409).json({
          message:
            "You already have this meal on one or more of those days. Edit the existing meal to update its stock or availability.",
        });
      if (sellerId && (await hasScheduleDuplicate())) return duplicateResponse();

      const savedImageUrl = req.file ? await saveUploadedImage(req.file) : resolvedImageUrl;
      const saveMeal = async () => {
        if (sellerId) {
          await db
            .prepare("SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))")
            .get(sellerId, name.trim().toLowerCase());
          if (await hasScheduleDuplicate()) {
            return { duplicate: true, savedMeal: null };
          }
        }

        const savedMeal = await db
          .prepare(`
            INSERT INTO meals (id, name, category, description, price, stock, image_url, available_start, available_end, seller_id, availability_status, available_days)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description,
              price = EXCLUDED.price, stock = EXCLUDED.stock, image_url = EXCLUDED.image_url,
              available_start = EXCLUDED.available_start, available_end = EXCLUDED.available_end,
              availability_status = EXCLUDED.availability_status, available_days = COALESCE(?, meals.available_days)
            WHERE ? = ? OR meals.seller_id = ?
            RETURNING id, item_code
          `)
          .get(
            id.trim(),
            name.trim(),
            category.trim(),
            description || "",
            parsedPrice,
            parsedStock,
            savedImageUrl,
            available_start,
            available_end,
            sellerId,
            normalizedAvailability,
            normalizedDays || DAILY_MEAL_DAYS,
            normalizedDays,
            req.user.role,
            ADMIN_ROLE,
            req.user.id
          );
        return { duplicate: false, savedMeal };
      };
      const result =
        req.user.role === SELLER_ROLE ? await db.transaction(saveMeal)() : await saveMeal();
      if (result.duplicate) return duplicateResponse();
      const savedMeal = result.savedMeal;

      if (!savedMeal) {
        return res.status(403).json({ message: "You can only manage foods that you added." });
      }

      await syncToCsv();

      const shouldNotifyBuyers = notify_buyers !== false && notify_buyers !== "false";
      let notifications;
      let notificationError;
      if (shouldNotifyBuyers) {
        try {
          const appUrl = appBaseUrl || `${req.protocol}://${req.get("host")}`;
          notifications = await notifyBuyersOfMealChange(
            db,
            {
              id: id.trim(),
              name: name.trim(),
              category: category.trim(),
              price: parsedPrice,
            },
            appUrl,
            existingMeal ? "updated" : "new"
          );
        } catch (error) {
          console.error("Meal notifications could not be created:", error);
          notificationError = "The meal was saved, but buyer notifications could not be created.";
        }
      }

      res.json({ success: true, item_code: savedMeal.item_code, notifications, notificationError });
    })
  );

  app.delete(
    "/api/meals/:id",
    isStaff,
    asyncHandler(async (req, res) => {
      let result;
      try {
        result = await db
          .prepare(`
            DELETE FROM meals
            WHERE id = ? AND (? = ? OR seller_id = ?)
          `)
          .run(req.params.id, req.user.role, ADMIN_ROLE, req.user.id);
      } catch (error) {
        if (error?.code === "23503") {
          return res.status(409).json({
            message:
              "This meal is linked to existing records and cannot be deleted. Keep it and set its stock to 0 instead.",
          });
        }
        throw error;
      }
      if (result.changes === 0) return res.status(404).json({ message: "Meal not found." });
      await syncToCsv();
      res.json({ success: true });
    })
  );
}
