import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { applyDatabaseSchema } from "../lib/databaseSchema.js";
import { ADMIN_ROLE, CUSTOMER_ROLE, SELLER_ROLE } from "./constants.js";

const toPostgresParameters = (sql) => {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
};

export function createDatabase(pool, requestContext) {
  const transactionContext = new AsyncLocalStorage();

  const query = (sql, params = []) => {
    const transaction = transactionContext.getStore();
    if (
      !transaction &&
      requestContext.getStore()?.actorId &&
      /^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:meals|payments|users|staff_mfa)\b/i.test(sql)
    ) {
      return db.transaction(() => query(sql, params))();
    }
    const executor = transaction || pool;
    return executor.query(toPostgresParameters(sql), params);
  };

  const db = {
    exec: (sql) => query(sql),
    prepare: (sql) => ({
      get: async (...params) => (await query(sql, params)).rows[0],
      all: async (...params) => (await query(sql, params)).rows,
      run: async (...params) => ({ changes: (await query(sql, params)).rowCount }),
    }),
    transaction: (callback) => async (...args) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const actorId = requestContext.getStore()?.actorId;
        if (actorId) {
          await client.query("SELECT set_config('cafeteria.actor_id', $1, true)", [actorId]);
        }
        const result = await transactionContext.run(client, () => callback(...args));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("PostgreSQL transaction rollback failed:", rollbackError);
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };

  return db;
}

const DEMO_MEALS = {
  "Breakfast Meals": [
    ["Hausa Koko", "Spiced millet porridge.", "hausa-koko.jpg"],
    ["Waakye", "Rice and beans served with Ghanaian pepper sauce.", "waakye.jpg"],
  ],
  "Lunch Meals": [
    ["Ghanaian Jollof Rice", "Rice cooked in a seasoned tomato base.", "jollof.jpg"],
    ["Banku and Tilapia", "Fermented corn and cassava dough served with tilapia.", "banku-tilapia.jpg"],
  ],
  Snacks: [
    ["Kelewele", "Spiced fried ripe plantain.", "kelewele.jpg"],
    ["Bofrot", "Golden Ghanaian fried dough.", "bofrot.jpg"],
  ],
  Beverages: [
    ["Sobolo", "Chilled hibiscus drink.", "sobolo.png"],
    ["Mashed Kenkey", "A chilled maize drink with honey and ginger.", "mashed-kenkey.jpg"],
  ],
  Desserts: [
    ["Nkatie Cake", "Sweet, crunchy groundnut brittle.", "nkatie-cake.jpg"],
    ["Fresh Mango", "Ripe seasonal mango.", "mango.jpg"],
  ],
};

export async function bootstrapDatabase({ db, production, hashPassword, verifyPassword }) {
  if (!production) {
    await db.transaction(() => applyDatabaseSchema(db))();
  } else {
    const databaseRole = await db.prepare(`
      SELECT r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls
        OR has_schema_privilege(current_user, current_schema(), 'CREATE')
        OR EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = current_schema() AND c.relname IN ('meals', 'users', 'security_audit')
            AND pg_has_role(current_user, c.relowner, 'MEMBER')
        ) AS elevated
      FROM pg_roles r WHERE r.rolname = current_user
    `).get();
    if (databaseRole?.elevated) {
      throw new Error(
        "Production DATABASE_URL must use a restricted role. Run npm run migrate:schema with the schema-owner URL."
      );
    }
  }

  const userCount = await db.prepare("SELECT COUNT(*) as count FROM users").get();
  if (Number(userCount.count) === 0 && !production) {
    const userStmt = db.prepare("INSERT INTO users (id, name, email, role, password) VALUES (?, ?, ?, ?, ?)");
    await userStmt.run("user-admin", "Administrator", "admin@ebd.com", ADMIN_ROLE, await hashPassword("admin123"));
    await userStmt.run("user-seller", "Seller", "seller@ebd.com", SELLER_ROLE, await hashPassword("seller123"));
    await userStmt.run("user-customer", "Customer", "student@ebd.com", CUSTOMER_ROLE, await hashPassword("student123"));
  } else if (production) {
    const adminEmail = process.env.EBD_ADMIN_EMAIL?.trim().toLowerCase();
    const adminPassword = process.env.EBD_ADMIN_PASSWORD;
    const hasBootstrapConfig = Boolean(adminEmail || adminPassword);
    if (
      hasBootstrapConfig &&
      (
        !adminEmail ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) ||
        adminEmail.length > 254 ||
        typeof adminPassword !== "string" ||
        adminPassword.length < 10 ||
        adminPassword.length > 128
      )
    ) {
      throw new Error("EBD_ADMIN_EMAIL must be valid and EBD_ADMIN_PASSWORD must contain 10 to 128 characters.");
    }

    if (Number(userCount.count) === 0 && hasBootstrapConfig) {
      await db.prepare("INSERT INTO users (id, name, email, role, password) VALUES (?, ?, ?, ?, ?)").run(
        crypto.randomUUID(),
        "Administrator",
        adminEmail,
        ADMIN_ROLE,
        await hashPassword(adminPassword)
      );
    } else if (Number(userCount.count) === 0) {
      throw new Error("Set EBD_ADMIN_EMAIL and EBD_ADMIN_PASSWORD to bootstrap a production administrator.");
    }

    const legacyAdmin = await db
      .prepare("SELECT id, email, password FROM users WHERE id = ? OR email = ?")
      .get("user-admin", "admin@ebd.com");
    if (legacyAdmin && (await verifyPassword("admin123", legacyAdmin.password))) {
      if (!hasBootstrapConfig) {
        throw new Error(
          "The default administrator password is still active. Set EBD_ADMIN_EMAIL and EBD_ADMIN_PASSWORD to rotate it."
        );
      }
      const emailOwner = await db
        .prepare("SELECT id FROM users WHERE email = ? AND id != ?")
        .get(adminEmail, legacyAdmin.id);
      if (emailOwner) throw new Error("EBD_ADMIN_EMAIL is already assigned to another account.");
      await db
        .prepare("UPDATE users SET email = ?, password = ?, role = ? WHERE id = ?")
        .run(adminEmail, await hashPassword(adminPassword), ADMIN_ROLE, legacyAdmin.id);
    }

    for (const [id, email, password] of [
      ["user-seller", "seller@ebd.com", "seller123"],
      ["user-customer", "student@ebd.com", "student123"],
    ]) {
      const legacyUser = await db.prepare("SELECT id, password FROM users WHERE id = ? OR email = ?").get(id, email);
      if (legacyUser && (await verifyPassword(password, legacyUser.password))) {
        await db.prepare("DELETE FROM users WHERE id = ?").run(legacyUser.id);
      }
    }
  }

  const mealCount = await db.prepare("SELECT COUNT(*) as count FROM meals").get();
  if (Number(mealCount.count) === 0 && !production) {
    const stmt = db.prepare(
      "INSERT INTO meals (id, name, category, description, price, stock, image_url, available_start, available_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );

    let i = 0;
    for (const [cat, dishes] of Object.entries(DEMO_MEALS)) {
      let start = "06:00";
      let end = "20:00";
      if (cat === "Breakfast Meals") {
        start = "06:00";
        end = "10:30";
      } else if (cat === "Lunch Meals") {
        start = "11:30";
        end = "15:00";
      } else if (cat === "Snacks" || cat === "Beverages") {
        start = "15:00";
        end = "20:00";
      }

      for (const [name, description, image] of dishes) {
        await stmt.run(
          `meal-${++i}`,
          name,
          cat,
          description,
          (Math.random() * 30 + 5).toFixed(2),
          Math.floor(Math.random() * 100),
          `/assets/demo-meals/${image}`,
          start,
          end
        );
      }
    }
  } else if (Number(mealCount.count) === 0) {
    console.warn("The production menu is empty. Add meals using the admin account after deployment.");
  }

  if (!production && Number(mealCount.count) > 0) {
    const findDemoMeals = db.prepare(`
      SELECT id FROM meals
      WHERE category = ? AND seller_id IS NULL AND id ~ '^meal-[0-9]+$'
        AND name = category || ' Option ' || substr(id, 6)
        AND description = 'Freshly prepared ' || lower(category) || ' special'
        AND (image_url = ? OR image_url = 'https://picsum.photos/seed/meal' || substr(id, 6) || '/400/300')
      ORDER BY length(id), id
      FOR UPDATE
    `);
    const updateDemoMeal = db.prepare("UPDATE meals SET name = ?, description = ?, image_url = ? WHERE id = ?");
    await db.transaction(async () => {
      for (const [category, dishes] of Object.entries(DEMO_MEALS)) {
        const meals = await findDemoMeals.all(category, `/demo-meals/${dishes[0][2]}`);
        for (const [index, meal] of meals.entries()) {
          const [name, description, image] = dishes[index % dishes.length];
          await updateDemoMeal.run(name, description, `/assets/demo-meals/${image}`, meal.id);
        }
      }
    })();
    await db.prepare(`
      UPDATE meals SET image_url = '/assets' || image_url
      WHERE seller_id IS NULL AND id ~ '^meal-[0-9]+$' AND image_url LIKE '/demo-meals/%'
    `).run();
  }
}
