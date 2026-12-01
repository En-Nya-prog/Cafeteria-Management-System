import assert from "node:assert/strict";
import test from "node:test";
import { SyncService } from "../src/services/SyncServiceRuntime.js";

const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
};

test("syncOutbox does not duplicate transient failures and drops permanent 4xx errors", async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;

  storage.setItem(
    "sync_outbox",
    JSON.stringify([
      { action: "processSale", data: { meal_id: "m1", quantity: 1 }, retries: 0 },
      { action: "submitFeedback", data: { meal_id: "m2", rating: 5, comment: "Great" }, retries: 0 },
      { action: "deleteMeal", data: { id: "m3", role: "Seller" }, retries: 0 },
    ])
  );

  globalThis.fetch = async (url) => {
    if (url === "/api/sales") {
      throw new TypeError("Failed to fetch");
    }
    if (url === "/api/feedback") {
      return { ok: false, status: 400, json: async () => ({ message: "Invalid feedback" }) };
    }
    return { ok: true, json: async () => ({ success: true }) };
  };

  try {
    await SyncService.syncOutbox();
    const remaining = JSON.parse(storage.getItem("sync_outbox"));
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].action, "processSale");
    assert.equal(remaining[0].retries, 1);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
  }
});

test("syncOutbox drops transient items once retry limit is reached", async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;

  storage.setItem(
    "sync_outbox",
    JSON.stringify([{ action: "processSale", data: { meal_id: "m1", quantity: 1 }, retries: 9 }])
  );

  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    json: async () => ({ message: "Service unavailable" }),
  });

  try {
    await SyncService.syncOutbox();
    assert.deepEqual(JSON.parse(storage.getItem("sync_outbox")), []);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
  }
});

test("getPreOrders and getFeedback throw API errors instead of disguising failures as empty arrays", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ message: "Authentication required" }),
  });

  try {
    await assert.rejects(() => SyncService.getPreOrders(), /Authentication required/);
    await assert.rejects(() => SyncService.getFeedback(), /Authentication required/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("updatePreOrderStatus encodes pre-order id in request path", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl;
  globalThis.fetch = async (url) => {
    requestedUrl = url;
    return { ok: true, json: async () => ({ success: true }) };
  };

  try {
    await SyncService.updatePreOrderStatus("order/123?x=1", "Ready");
    assert.equal(requestedUrl, "/api/preorders/order%2F123%3Fx%3D1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("addMeal refuses to queue FormData containing an image File when offline", async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;

  const formData = new FormData();
  formData.append("name", "Jollof");
  formData.append("image", new Blob(["abc"], { type: "image/png" }), "jollof.png");

  globalThis.fetch = async () => {
    throw new TypeError("Offline");
  };

  try {
    await assert.rejects(
      SyncService.addMeal(formData, "Admin"),
      /Image uploads require an internet connection/
    );
    assert.equal(storage.getItem("sync_outbox"), null);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
  }
});
