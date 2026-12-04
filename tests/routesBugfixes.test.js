import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import express from "express";
import { registerMealsRoutes } from "../server/routes/mealsRoutes.js";
import { registerOrdersRoutes } from "../server/routes/ordersRoutes.js";
import { registerCommunityRoutes } from "../server/routes/communityRoutes.js";

const dispatch = (app, { method, url, body }) =>
  new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = { "content-type": "application/json" };
    req.body = body;
    req.socket = {};
    req.connection = {};

    const headers = {};
    let statusCode = 200;
    let payload = "";
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k, v) => {
      headers[k.toLowerCase()] = v;
    };
    res.getHeader = (k) => headers[k.toLowerCase()];
    res.removeHeader = (k) => delete headers[k.toLowerCase()];
    res.set = (k, v) => {
      if (typeof k === "object") Object.entries(k).forEach(([key, val]) => res.setHeader(key, val));
      else res.setHeader(k, v);
      return res;
    };
    res.status = (code) => {
      statusCode = code;
      res.statusCode = code;
      return res;
    };
    res.json = (data) => {
      payload = data;
      resolve({ status: statusCode, body: payload, headers });
      return res;
    };
    res.send = (data) => {
      payload = data;
      resolve({ status: statusCode, body: payload, headers });
      return res;
    };
    res.end = (data) => {
      if (data) payload = data;
      resolve({ status: statusCode, body: payload, headers });
      return res;
    };

    app.handle(req, res, (err) => {
      if (err) {
        const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
        resolve({ status: statusCode, body: { message: err.message }, headers });
      }
      else resolve({ status: 404, body: null, headers });
    });
  });

test("PATCH /api/preorders/:id allows Admin to update Seller-assigned pre-order", async () => {
  const queries = [];
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => ({
        id: "pre-1",
        meal_id: "meal-1",
        meal_name: "Waakye",
        owner_id: "seller-1",
        seller_id: "seller-1",
        user_id: "buyer-1",
        quantity: 2,
        pickup_date: "2026-12-01",
        pickup_time: "12:00",
        status: "Pending",
      }),
      run: async (...params) => {
        queries.push({ sql, params });
        if (sql.includes("UPDATE preorders")) {
          assert.match(sql, /\? = \? OR seller_id IS NULL OR seller_id = \?/);
          assert.equal(params[4], "Admin");
          assert.equal(params[5], "Admin");
          return { changes: 1 };
        }
        return { changes: 1 };
      },
      all: async () => [],
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "Admin", name: "Admin" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {},
    appBaseUrl: "http://localhost:3000",
    syncToCsv: async () => {},
  });

  const res = await dispatch(app, {
    method: "PATCH",
    url: "/api/preorders/pre-1",
    body: { status: "Ready" },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { success: true, status: "Ready" });
  assert.ok(queries.some((q) => q.sql.includes("INSERT INTO user_notifications")));
});

test("GET /api/sales is Admin-only while Sellers receive operational orders only", async () => {
  const queries = [];
  let user = { id: "seller-1", role: "Seller" };
  const sellerOrder = { id: "order-1", meal_id: "meal-1", quantity: 1, customer_name: "Buyer" };
  const adminSale = { id: "sale-1", total_price: 25 };
  const db = {
    prepare: (sql) => ({
      all: async (...params) => {
        queries.push({ sql, params });
        return sql.includes("SELECT s.id, s.meal_id") ? [sellerOrder] : [adminSale];
      },
    }),
  };
  const app = express();
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  const pass = (_req, _res, next) => next();
  const isAdmin = (req, res, next) =>
    req.user.role === "Admin" ? next() : res.status(403).json({ message: "Admin access required." });
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {},
  });

  const sellerSales = await dispatch(app, { method: "GET", url: "/api/sales" });
  assert.equal(sellerSales.status, 403);
  assert.equal(queries.length, 0);

  const sellerOrders = await dispatch(app, { method: "GET", url: "/api/orders" });
  assert.equal(sellerOrders.status, 200);
  assert.deepEqual(sellerOrders.body, [sellerOrder]);
  assert.doesNotMatch(queries[0].sql, /total_price/);
  assert.deepEqual(queries[0].params, ["seller-1", "seller-1"]);

  user = { id: "admin-1", role: "Admin" };
  const adminSales = await dispatch(app, { method: "GET", url: "/api/sales" });
  assert.equal(adminSales.status, 200);
  assert.deepEqual(adminSales.body, [adminSale]);
  assert.match(queries[1].sql, /ORDER BY s\.timestamp DESC/);
});

test("POST /api/payments/initialize marks reservation failed if Paystack initialize fails", async () => {
  const statusUpdates = [];
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("FROM meals")) {
          return {
            id: "meal-1",
            name: "Jollof",
            price: 20,
            stock: 10,
            availability_status: "available",
            available_start: "00:00",
            available_end: "23:59",
            available_days: "0,1,2,3,4,5,6",
          };
        }
        return { quantity: 0 };
      },
      run: async (...params) => {
        if (sql.includes("UPDATE payments SET status = 'failed'")) {
          statusUpdates.push(params[0]);
        }
        return { changes: 1 };
      },
      all: async () => [],
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "buyer-1", role: "Buyer", name: "Buyer", email: "buyer@example.com" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {
      paystackRequest: async () => {
        throw Object.assign(new Error("Paystack unavailable"), { statusCode: 502 });
      },
    },
    appBaseUrl: "https://cafeteria.example",
    syncToCsv: async () => {},
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/payments/initialize",
    body: { cart: [{ meal_id: "meal-1", quantity: 1 }] },
  });
  assert.equal(res.status, 502);
  assert.equal(statusUpdates.length, 1);
  assert.match(statusUpdates[0], /^ebd_/);
});

test("POST /api/payments/initialize returns the Paystack access code for popup checkout", async () => {
  let referenceFromPaystack;
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("FROM meals")) {
          return {
            id: "meal-1",
            name: "Jollof",
            price: 20,
            stock: 10,
            availability_status: "available",
            available_start: "00:00",
            available_end: "23:59",
            available_days: "0,1,2,3,4,5,6",
          };
        }
        return { quantity: 0 };
      },
      run: async () => ({ changes: 1 }),
      all: async () => [],
    }),
  };
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "buyer-1", role: "Buyer", name: "Buyer", email: "buyer@example.com" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {
      paystackRequest: async (_endpoint, options) => {
        referenceFromPaystack = JSON.parse(options.body).reference;
        return {
          authorization_url: "https://checkout.paystack.com/checkout-test",
          access_code: "access-code-test",
          reference: referenceFromPaystack,
        };
      },
    },
    appBaseUrl: "https://cafeteria.example",
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/payments/initialize",
    body: { cart: [{ meal_id: "meal-1", quantity: 1 }] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    access_code: "access-code-test",
    authorization_url: "https://checkout.paystack.com/checkout-test",
    reference: referenceFromPaystack,
  });
});

test("POST /api/sales records walk-in sales as completed and syncs CSV", async () => {
  let insertedCompleted = false;
  let csvSynced = false;
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("FROM meals")) {
          return { id: "meal-1", price: 15, stock: 5, availability_status: "available" };
        }
        return { quantity: 0 };
      },
      run: async () => {
        if (sql.includes("INSERT INTO sales") && sql.includes("'completed'")) {
          insertedCompleted = true;
        }
        return { changes: 1 };
      },
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "seller-1", role: "Seller", name: "Seller" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {},
    appBaseUrl: "http://localhost:3000",
    syncToCsv: async () => {
      csvSynced = true;
    },
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/sales",
    body: { meal_id: "meal-1", quantity: 1 },
  });
  assert.equal(res.status, 200);
  assert.equal(insertedCompleted, true);
  assert.equal(csvSynced, true);
});

test("POST /api/meals skips buyer notifications when notify_buyers is false", async () => {
  let queriedBuyers = false;
  const db = {
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("INSERT INTO meals")) return { id: "meal-1", item_code: 1 };
        return { seller_id: null };
      },
      all: async () => {
        if (sql.includes("FROM users")) queriedBuyers = true;
        return [];
      },
      run: async () => ({ changes: 1 }),
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "Admin", name: "Admin" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerMealsRoutes(app, {
    db,
    isStaff: pass,
    isVercel: true,
    uploadsDir: "/tmp",
    appBaseUrl: "https://cafeteria.example",
    syncToCsv: async () => {},
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/meals",
    body: {
      id: "meal-1",
      name: "Waakye",
      category: "Lunch Meals",
      price: 20,
      stock: 10,
      available_start: "11:30",
      available_end: "15:00",
      notify_buyers: false,
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.notifications, undefined);
  assert.equal(queriedBuyers, false);
});

test("Seller cannot add a meal on an overlapping weekday and can update its existing stock", async () => {
  const meals = [
    { id: "seller-waakye", name: "Waakye", seller_id: "seller-1", available_days: "1,3" },
  ];
  const inserted = [];
  const db = {
    transaction: (callback) => (...args) => callback(...args),
    prepare: (sql) => ({
      get: async (...params) => {
        if (sql.includes("SELECT seller_id, available_days FROM meals")) {
          const meal = meals.find((candidate) => candidate.id === params[0]);
          return meal ? { seller_id: meal.seller_id, available_days: meal.available_days } : undefined;
        }
        if (sql.includes("INSERT INTO meals")) {
          inserted.push(params[0]);
          return { id: params[0], item_code: 3 };
        }
        return {};
      },
      all: async (...params) => {
        if (sql.includes("SELECT id, available_days FROM meals")) {
          return meals.filter(
            (meal) =>
              meal.seller_id === params[0] &&
              meal.name.toLowerCase() === params[1] &&
              meal.id !== params[2]
          );
        }
        return [];
      },
      run: async () => ({ changes: 1 }),
    }),
  };
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "seller-1", role: "Seller", name: "Seller" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerMealsRoutes(app, {
    db,
    isStaff: pass,
    isVercel: true,
    uploadsDir: "/tmp",
    appBaseUrl: "https://cafeteria.example",
    syncToCsv: async () => {},
  });
  const meal = (id, days, stock) => ({
    id,
    name: "Waakye",
    category: "Lunch Meals",
    price: 20,
    stock,
    available_start: "11:30",
    available_end: "15:00",
    available_days: days,
    notify_buyers: false,
  });

  const duplicate = await dispatch(app, {
    method: "POST",
    url: "/api/meals",
    body: meal("duplicate-waakye", "3,4", 10),
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /Edit the existing meal to update its stock/);
  assert.deepEqual(inserted, []);

  const anotherDay = await dispatch(app, {
    method: "POST",
    url: "/api/meals",
    body: meal("tuesday-waakye", "2", 10),
  });
  assert.equal(anotherDay.status, 200);
  assert.deepEqual(inserted, ["tuesday-waakye"]);

  const edit = await dispatch(app, {
    method: "POST",
    url: "/api/meals",
    body: meal("seller-waakye", "1,3", 25),
  });
  assert.equal(edit.status, 200);
  assert.deepEqual(inserted, ["tuesday-waakye", "seller-waakye"]);
});

test("POST /api/sales refuses a Seller walk-in sale for another Seller's meal", async () => {
  let insertedSale = false;
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("FROM meals")) {
          return {
            id: "meal-1",
            price: 15,
            stock: 5,
            availability_status: "available",
            seller_id: "seller-owner",
          };
        }
        return { quantity: 0 };
      },
      run: async (sql) => {
        if (String(sql).includes("INSERT INTO sales")) insertedSale = true;
        return { changes: 1 };
      },
      all: async () => [],
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "seller-other", role: "Seller", name: "Other Seller" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {},
    appBaseUrl: "http://localhost:3000",
    syncToCsv: async () => {},
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/sales",
    body: { meal_id: "meal-1", quantity: 1 },
  });
  assert.equal(res.status, 403);
  assert.equal(insertedSale, false);
});

test("POST /api/preorders rejects stock already reserved by another pre-order", async () => {
  const db = {
    transaction: (fn) => (...args) => fn(...args),
    prepare: (sql) => ({
      get: async () => {
        if (sql.includes("FROM meals")) {
          return {
            id: "meal-1",
            seller_id: null,
            name: "Waakye",
            stock: 1,
            availability_status: "available",
            available_start: "00:00",
            available_end: "23:59",
            available_days: "0,1,2,3,4,5,6",
          };
        }
        if (sql.includes("FROM preorders")) return { quantity: 1 };
        return { quantity: 0 };
      },
      run: async () => ({ changes: 1 }),
      all: async () => [],
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "buyer-1", role: "Buyer", name: "Buyer" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerOrdersRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
    paymentInitializationRateLimit: pass,
    paymentVerificationRateLimit: pass,
    paymentsService: {},
    appBaseUrl: "http://localhost:3000",
    syncToCsv: async () => {},
  });

  const res = await dispatch(app, {
    method: "POST",
    url: "/api/preorders",
    body: { meal_id: "meal-1", quantity: 1, pickup_time: "23:58", pickup_date: "2099-12-31" },
  });
  assert.equal(res.status, 409);
});

test("GET /api/feedback is restricted to Buyer-owned feedback", async () => {
  let scopedSql = "";
  const db = {
    prepare: (sql) => ({
      get: async () => null,
      all: async (...params) => {
        scopedSql = sql;
        assert.deepEqual(params, ["buyer-1"]);
        return [{ id: "feedback-1", user_id: "buyer-1", meal_id: "meal-1" }];
      },
      run: async () => ({ changes: 1 }),
    }),
  };

  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: "buyer-1", role: "Buyer", name: "Buyer" };
    next();
  });
  const pass = (_req, _res, next) => next();
  registerCommunityRoutes(app, {
    db,
    authenticate: pass,
    isAdmin: pass,
    isStaff: pass,
    isBuyer: pass,
  });

  const res = await dispatch(app, { method: "GET", url: "/api/feedback" });
  assert.equal(res.status, 200);
  assert.match(scopedSql, /WHERE user_id = \?/);
  assert.deepEqual(res.body, [{ id: "feedback-1", user_id: "buyer-1", meal_id: "meal-1" }]);
});
