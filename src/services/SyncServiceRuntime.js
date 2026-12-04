const API_BASE = "/api";
const MAX_OUTBOX_RETRIES = 10;

const getStorage = () => {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
};

const readStorageJson = (key, fallback) => {
  const storage = getStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeStorageJson = (key, value) => {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
};

const buildMealRequest = (meal) => {
  if (meal instanceof FormData) {
    return {
      method: "POST",
      body: meal,
    };
  }

  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(meal),
  };
};

const readError = async (res, fallback) => {
  const data = await res.json().catch(() => ({}));
  const error = new Error(data.message || fallback);
  error.status = res.status;
  if (typeof data.code === "string") error.code = data.code;
  return error;
};

const serializeMealForOutbox = (meal) => {
  if (!(meal instanceof FormData)) {
    return meal;
  }

  const serializedMeal = {};
  for (const [key, value] of meal.entries()) {
    if (typeof value !== "string") {
      return null;
    }
    serializedMeal[key] = value;
  }

  return serializedMeal;
};

const isRetryableOutboxError = (error) => {
  if (error instanceof TypeError) return true;
  return Number.isInteger(error?.status) && error.status >= 500;
};

export const SyncService = {
  async getMeals() {
    try {
      const res = await fetch(`${API_BASE}/meals`);
      if (!res.ok) {
        throw new Error("Failed to fetch meals");
      }

      const data = await res.json();
      const meals = Array.isArray(data) ? data : [];
      writeStorageJson("cached_meals", meals);
      return meals;
    } catch {
      return readStorageJson("cached_meals", []);
    }
  },

  async register({ name, email, password }) {
    const res = await fetch(`${API_BASE}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password, role: "Buyer" }),
    });

    if (!res.ok) {
      throw await readError(res, "Unable to create account");
    }

    const data = await res.json();
    return data.user;
  },

  async createSeller({ name, email, password }) {
    const res = await fetch(`${API_BASE}/sellers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    });

    if (!res.ok) {
      throw await readError(res, "Unable to create seller account.");
    }

    const data = await res.json();
    return data.user;
  },

  async getSellers() {
    const res = await fetch(`${API_BASE}/sellers`);

    if (!res.ok) {
      throw await readError(res, "Unable to load registered sellers.");
    }

    const data = await res.json();
    return Array.isArray(data.sellers) ? data.sellers : [];
  },

  async updateSeller(id, seller) {
    const res = await fetch(`${API_BASE}/sellers/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(seller),
    });
    if (!res.ok) throw await readError(res, "Unable to update seller account.");
    return (await res.json()).seller;
  },

  async deleteSeller(id) {
    const res = await fetch(`${API_BASE}/sellers/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) throw await readError(res, "Unable to delete seller account.");
    return await res.json();
  },

  async authOptions() {
    const res = await fetch(`${API_BASE}/auth/options`);
    if (!res.ok) throw await readError(res, "Unable to load sign-in options");
    return res.json();
  },

  async getAuditLog(before) {
    const query = before ? `?${new URLSearchParams({ before })}` : "";
    const res = await fetch(`${API_BASE}/audit-log${query}`, { headers: { Accept: "application/json" } });
    if (!res.headers.get("content-type")?.includes("application/json")) {
      throw new Error("The server did not return audit data. Restart the app server and try again.");
    }
    if (!res.ok) throw await readError(res, "Unable to load audit history");
    return res.json();
  },

  async login({ email, password, mfaCode, enrollment }) {
    const res = await fetch(`${API_BASE}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, mfaCode, enrollment }),
    });

    if (!res.ok) {
      throw await readError(res, "Invalid email or password");
    }

    return res.json();
  },

  async startGoogleLink({ email, password }) {
    const res = await fetch(`${API_BASE}/auth/google/link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw await readError(res, "Unable to link this account with Google.");
    return res.json();
  },

  async getSession() {
    const res = await fetch(`${API_BASE}/session`);
    if (res.status === 401) return null;
    if (!res.ok) throw await readError(res, "Unable to restore session");
    const data = await res.json();
    return data.user;
  },

  async logout() {
    const res = await fetch(`${API_BASE}/logout`, { method: "POST" });
    if (!res.ok) throw await readError(res, "Unable to log out");
  },

  async getInventory(role) {
    if (role === "Seller") {
      // Sellers share one menu. Read the canonical public menu first so an
      // older API that filters inventory by seller cannot hide shared meals.
      try {
        const sharedRes = await fetch(`${API_BASE}/meals`);
        if (sharedRes.ok) {
          const sharedMeals = await sharedRes.json();
          if (Array.isArray(sharedMeals)) return sharedMeals;
        }
      } catch (error) {
        console.warn("Shared meal list is temporarily unavailable:", error);
      }
    }

    try {
      const res = await fetch(`${API_BASE}/inventory`);
      if (!res.ok) {
        throw await readError(res, "Failed to fetch inventory");
      }

      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (e) {
      try {
        const res = await fetch(`${API_BASE}/meals`);
        if (!res.ok) throw await readError(res, "Failed to fetch shared meals");
        const data = await res.json();
        return Array.isArray(data) ? data : [];
      } catch (fallbackError) {
        console.error("Unable to load shared inventory:", e, fallbackError);
        return [];
      }
    }
  },

  async getLowStock() {
    try {
      const res = await fetch(`${API_BASE}/inventory/low-stock`);
      if (!res.ok) {
        throw new Error("Failed to fetch low stock items");
      }

      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  async addMeal(meal, role, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/meals`, buildMealRequest(meal));
      if (!res.ok) {
        throw await readError(res, "Failed to save meal");
      }
      return await res.json().catch(() => ({ success: true }));
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) {
        const serializedMeal = serializeMealForOutbox(meal);
        if (!serializedMeal) {
          throw new Error("Image uploads require an internet connection.");
        }
        this.addToOutbox("addMeal", { meal: serializedMeal, role });
      }
      throw error;
    }
  },

  async updateMeal(meal, role, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/meals`, buildMealRequest(meal));
      if (!res.ok) {
        throw await readError(res, "Failed to update meal");
      }
      return await res.json().catch(() => ({ success: true }));
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) {
        const serializedMeal = serializeMealForOutbox(meal);
        if (!serializedMeal) {
          throw new Error("Image uploads require an internet connection.");
        }
        this.addToOutbox("updateMeal", { meal: serializedMeal, role });
      }
      throw error;
    }
  },

  async deleteMeal(id, role, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/meals/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw await readError(res, "Unable to delete this meal.");
      }
      return await res.json().catch(() => ({ success: true }));
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) {
        this.addToOutbox("deleteMeal", { id, role });
      }
      throw error;
    }
  },

  async getSales() {
    try {
      const res = await fetch(`${API_BASE}/sales`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.message || `Orders request failed (HTTP ${res.status}).` };
      return Array.isArray(data) ? data : { error: data.message || "Orders endpoint returned an invalid response." };
    } catch (error) {
      return { error: error?.message || "Unable to connect to the orders service." };
    }
  },

  async getOrders() {
    try {
      const res = await fetch(`${API_BASE}/orders`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.message || `Orders request failed (HTTP ${res.status}).` };
      return Array.isArray(data) ? data : { error: data.message || "Orders endpoint returned an invalid response." };
    } catch (error) {
      return { error: error?.message || "Unable to connect to the orders service." };
    }
  },

  async getMyOrders() {
    const res = await fetch(`${API_BASE}/my-orders`);
    if (!res.ok) throw await readError(res, "Unable to load your orders");
    return await res.json();
  },

  async processSale(sale, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sale),
      });
      if (!res.ok) throw await readError(res, "Unable to record sale");
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("processSale", sale);
      else throw error;
    }
  },

  async updateOrderStatus(id, status) {
    const res = await fetch(`${API_BASE}/sales/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw await readError(res, "Unable to update order status");
    return await res.json();
  },

  async initializePayment(payload) {
    const res = await fetch(`${API_BASE}/payments/initialize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      throw await readError(res, "Unable to start checkout");
    }

    return await res.json();
  },

  async verifyPayment(reference) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetch(`${API_BASE}/payments/verify/${encodeURIComponent(reference)}`, {
          method: "POST",
        });
        if (!res.ok) {
          throw await readError(res, `Unable to confirm payment (HTTP ${res.status}).`);
        }
        return await res.json();
      } catch (error) {
        lastError = error;
        const retryable = !Number.isInteger(error?.status) || [502, 503, 504].includes(error.status);
        if (!retryable || attempt === 2) break;
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
    throw lastError || new Error("Unable to confirm payment.");
  },

  async getPreOrders() {
    const res = await fetch(`${API_BASE}/preorders`);
    if (!res.ok) throw await readError(res, "Unable to load pre-orders");
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  },

  async createPreOrder(preorder, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/preorders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preorder),
      });
      if (!res.ok) throw await readError(res, "Unable to create pre-order");
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("createPreOrder", preorder);
      else throw error;
    }
  },

  async updatePreOrderStatus(id, status, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/preorders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw await readError(res, "Unable to update pre-order");
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("updatePreOrderStatus", { id, status });
      else throw error;
    }
  },

  async getFeedback() {
    const res = await fetch(`${API_BASE}/feedback`);
    if (!res.ok) throw await readError(res, "Unable to load feedback");
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  },

  async submitFeedback(feedback, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(feedback),
      });
      if (!res.ok) throw await readError(res, "Unable to submit feedback");
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("submitFeedback", feedback);
      else throw error;
    }
  },

  async getNotifications() {
    const res = await fetch(`${API_BASE}/notifications`);
    if (!res.ok) throw await readError(res, "Unable to fetch notifications");
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  },

  async markNotificationAsRead(id, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/notifications/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });

      if (!res.ok) {
        throw await readError(res, "Unable to mark notification as read");
      }
      return await res.json().catch(() => ({ success: true }));
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("markNotificationAsRead", { id });
      throw error;
    }
  },

  async markNotificationsAsRead(id) {
    const res = await fetch(`${API_BASE}/notifications/read`, {
      method: "POST",
      headers: id ? { "Content-Type": "application/json" } : undefined,
      body: id ? JSON.stringify({ id }) : undefined,
    });

    if (!res.ok) {
      throw await readError(res, "Unable to mark notifications as read");
    }
    return await res.json().catch(() => ({ success: true }));
  },

  async getNotificationPreferences() {
    const res = await fetch(`${API_BASE}/notification-preferences`);
    if (!res.ok) throw await readError(res, "Unable to load notification settings");
    return await res.json();
  },

  async saveNotificationPreferences(preferences) {
    const res = await fetch(`${API_BASE}/notification-preferences`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(preferences),
    });
    if (!res.ok) throw await readError(res, "Unable to save notification settings");
  },

  async sendNotification(notif, { skipOutbox = false } = {}) {
    try {
      const res = await fetch(`${API_BASE}/notifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(notif),
      });
      if (!res.ok) throw await readError(res, "Unable to send notification");
    } catch (error) {
      if (!skipOutbox && error instanceof TypeError) this.addToOutbox("sendNotification", notif);
      else throw error;
    }
  },

  addToOutbox(action, data) {
    const outbox = readStorageJson("sync_outbox", []);
    outbox.push({ action, data, retries: 0, timestamp: new Date().toISOString() });
    writeStorageJson("sync_outbox", outbox);
  },

  async syncOutbox() {
    const outbox = readStorageJson("sync_outbox", []);
    if (!Array.isArray(outbox) || outbox.length === 0) return;

    const remaining = [];
    const options = { skipOutbox: true };
    for (const item of outbox) {
      try {
        if (item.action === "addMeal") await this.addMeal(item.data.meal ?? item.data, item.data.role, options);
        else if (item.action === "updateMeal") await this.updateMeal(item.data.meal ?? item.data, item.data.role, options);
        else if (item.action === "deleteMeal") await this.deleteMeal(item.data.id, item.data.role, options);
        else if (item.action === "processSale") await this.processSale(item.data, options);
        else if (item.action === "createPreOrder") await this.createPreOrder(item.data, options);
        else if (item.action === "updatePreOrderStatus") await this.updatePreOrderStatus(item.data.id, item.data.status, options);
        else if (item.action === "submitFeedback") await this.submitFeedback(item.data, options);
        else if (item.action === "sendNotification") await this.sendNotification(item.data, options);
        else if (item.action === "markNotificationAsRead") await this.markNotificationAsRead(item.data.id, options);
      } catch (error) {
        const retries = (item.retries || 0) + 1;
        if (isRetryableOutboxError(error) && retries < MAX_OUTBOX_RETRIES) {
          remaining.push({ ...item, retries });
        } else {
          console.warn(`Dropping failed outbox item (${item.action}):`, error?.message || error);
        }
      }
    }
    writeStorageJson("sync_outbox", remaining);
  },

  async uploadImage(file) {
    const formData = new FormData();
    formData.append("image", file);
    const res = await fetch(`${API_BASE}/upload`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) throw new Error("Upload failed");
    const data = await res.json();
    return data.url || data.imageUrl;
  },
};
