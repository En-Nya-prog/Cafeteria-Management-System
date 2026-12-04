import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ghanaDate, ghanaTime, isMealScheduled, nextMealDate } from "../lib/mealAvailability.js";
import { Role } from "./types.js";
import { SyncService } from "./services/SyncServiceRuntime.js";
import { useAppMessages } from "./AppMessages.jsx";
import { Avatar, Badge, Button, IconButton, Input } from "./components/UI.jsx";
import { AuthView } from "./views/AuthView.jsx";
import { BrowseView } from "./views/BrowseView.jsx";
import { CartView } from "./views/CartView.jsx";
import { PreOrderView } from "./views/PreOrderView.jsx";
import { BuyerOrdersView, OrdersView, SellerPreOrdersView } from "./views/OrdersViews.jsx";
import { DashboardView } from "./views/DashboardView.jsx";
import { ReportsView } from "./views/ReportsView.jsx";
import { InventoryView } from "./views/InventoryView.jsx";
import { SellersView } from "./views/SellersView.jsx";
import { NotificationsView } from "./views/NotificationsView.jsx";
import { FeedbackView } from "./views/FeedbackView.jsx";
import { AuditLogView } from "./views/AuditLogView.jsx";
import "./App.css";

const loadSavedCart = (userId) => {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`cart_${userId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

let paystackInlineScript;
const loadPaystackPopup = () => {
  if (typeof window.PaystackPop === "function") return Promise.resolve(window.PaystackPop);
  if (!paystackInlineScript) {
    paystackInlineScript = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://js.paystack.co/v2/inline.js";
      script.async = true;
      script.onload = () => {
        if (typeof window.PaystackPop === "function") {
          resolve(window.PaystackPop);
          return;
        }
        script.remove();
        paystackInlineScript = null;
        reject(new Error("Paystack checkout could not be loaded. Please try again."));
      };
      script.onerror = () => {
        script.remove();
        paystackInlineScript = null;
        reject(new Error("Paystack checkout could not be loaded. Check your connection and try again."));
      };
      document.head.appendChild(script);
    });
  }
  return paystackInlineScript;
};

export default function App() {
  const { notify, dismissNotice } = useAppMessages();
  const logoutDialog = useRef(null);
  const pickupDialog = useRef(null);
  const paymentReturnHandled = useRef(false);

  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [meals, setMeals] = useState([]);
  const [mealsLoading, setMealsLoading] = useState(true);
  const [sales, setSales] = useState([]);
  const [salesError, setSalesError] = useState("");
  const [preorders, setPreorders] = useState([]);
  const [preordersError, setPreordersError] = useState("");
  const [feedbacks, setFeedbacks] = useState([]);
  const [feedbackError, setFeedbackError] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationsError, setNotificationsError] = useState("");
  const [cart, setCart] = useState([]);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.matchMedia("(max-width: 640px)").matches
  );
  const [currentTime, setCurrentTime] = useState(new Date());
  const [pickupMeal, setPickupMeal] = useState(null);
  const [pickupTime, setPickupTime] = useState("");
  const [pickupDate, setPickupDate] = useState("");
  const [pickupError, setPickupError] = useState("");
  const [pendingPaymentReference, setPendingPaymentReference] = useState(null);
  const [confirmedPayment, setConfirmedPayment] = useState(null);

  const currentGhanaTime = ghanaTime(currentTime);

  useEffect(() => {
    SyncService.getSession()
      .then((sessionUser) => {
        setUser(sessionUser);
        if (sessionUser?.role === Role.BUYER) {
          setActiveTab("browse");
          setCart(loadSavedCart(sessionUser.id));
        } else if (sessionUser?.role === Role.SELLER) {
          setActiveTab("inventory");
        }
      })
      .catch((error) => {
        console.error("Unable to restore session:", error);
      });
  }, []);

  const fetchData = useCallback(async () => {
    if (!user) return;
    const isStaffUser = [Role.ADMIN, Role.SELLER].includes(user.role);
    const [mResult, sResult, pResult, fResult, nResult] = await Promise.allSettled([
      SyncService.getMeals(),
      user.role === Role.ADMIN
        ? SyncService.getSales()
        : user.role === Role.SELLER
          ? SyncService.getOrders()
          : Promise.resolve([]),
      SyncService.getPreOrders(),
      SyncService.getFeedback(),
      SyncService.getNotifications(),
    ]);
    const m = mResult.status === "fulfilled" ? mResult.value : [];
    const s = sResult.status === "fulfilled" ? sResult.value : { error: "The orders service could not be reached." };
    const p = pResult.status === "fulfilled" ? pResult.value : [];
    const f = fResult.status === "fulfilled" ? fResult.value : [];
    const n = nResult.status === "fulfilled" ? nResult.value : [];
    setMeals(Array.isArray(m) ? m : []);
    setMealsLoading(false);
    if (isStaffUser) {
      setSales(Array.isArray(s) ? s : []);
      setSalesError(Array.isArray(s) ? "" : s?.error || "The orders service returned an invalid response.");
    } else {
      setSales([]);
      setSalesError("");
    }
    setPreorders(Array.isArray(p) ? p : []);
    setPreordersError(pResult.status === "rejected" ? pResult.reason?.message || "Unable to load pre-orders." : "");
    setFeedbacks(Array.isArray(f) ? f : []);
    setFeedbackError(fResult.status === "rejected" ? fResult.reason?.message || "Unable to load feedback." : "");
    setNotificationsError(
      nResult.status === "rejected" ? nResult.reason?.message || "Unable to load notifications." : ""
    );
    setNotifications((prev) => {
      const serverNotifications = Array.isArray(n) ? n : [];
      const userKey = user.id ? `read_notifications_${user.id}` : "read_notifications";
      let localReadMap = {};
      try {
        localReadMap = JSON.parse(localStorage.getItem(userKey) || "{}");
      } catch {}

      return serverNotifications.map((item) => {
        const readAt =
          item.read_at || localReadMap[item.id] || prev?.find((pItem) => pItem.id === item.id)?.read_at;
        return readAt ? { ...item, read_at: readAt } : item;
      });
    });
  }, [user]);

  const confirmPayment = useCallback(
    async (reference) => {
      if (!user?.id) {
        setIsProcessingPayment(false);
        return "error";
      }
      const storageKey = `pending_payment_${user.id}`;
      try {
        localStorage.setItem(storageKey, reference);
        setPendingPaymentReference(reference);
        const { status } = await SyncService.verifyPayment(reference);
        if (status === "paid") {
          localStorage.removeItem(storageKey);
          setPendingPaymentReference(null);
          setCart([]);
          setConfirmedPayment({ reference, userId: user.id });
          await fetchData();
        } else if (status === "needs_review") {
          notify("Payment was received, but the order needs staff review. Please contact the cafeteria.");
        } else if (status === "pending") {
          notify("Payment is still processing. Check your orders again shortly.");
        } else if (status === "expired") {
          localStorage.removeItem(storageKey);
          setPendingPaymentReference(null);
          notify("The order reservation expired before payment was confirmed. Please contact the cafeteria.");
        } else {
          localStorage.removeItem(storageKey);
          setPendingPaymentReference(null);
          notify("Payment was not completed. No order was recorded.");
        }
        return status;
      } catch (error) {
        notify(
          `${error.message || "Unable to confirm payment."} Your reference has been saved. Choose Check again before trying another payment.`,
          "error"
        );
        return "error";
      } finally {
        setIsProcessingPayment(false);
      }
    },
    [user, fetchData, notify]
  );

  useEffect(() => {
    if (!user) return undefined;
    fetchData();
    const interval = setInterval(() => {
      setCurrentTime(new Date());
      SyncService.syncOutbox();
      fetchData();
    }, 5000);
    return () => clearInterval(interval);
  }, [user, fetchData]);

  useEffect(() => {
    if (user?.role !== Role.BUYER || !user?.id) return;
    try {
      localStorage.setItem(`cart_${user.id}`, JSON.stringify(cart));
    } catch {}
  }, [cart, user?.id, user?.role]);

  useEffect(() => {
    if (user?.role !== Role.BUYER || !user?.id) return;
    const savedReference = localStorage.getItem(`pending_payment_${user.id}`);
    if (savedReference) setPendingPaymentReference(savedReference);
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (!user || paymentReturnHandled.current) return;

    const params = new URLSearchParams(window.location.search);
    const storageKey = `pending_payment_${user.id}`;
    const reference = params.get("reference") || params.get("trxref") || localStorage.getItem(storageKey);
    const paymentStatus = params.get("payment");
    if (!reference && paymentStatus !== "cancelled") return;

    paymentReturnHandled.current = true;
    const clearPaymentReturn = () => window.history.replaceState({}, "", window.location.pathname);
    if (!reference) {
      clearPaymentReturn();
      notify("Checkout was cancelled. No payment was confirmed.");
      return;
    }
    void confirmPayment(reference).then((status) => {
      if (["paid", "expired", "failed"].includes(status)) clearPaymentReturn();
    });
  }, [user, confirmPayment, notify]);

  useEffect(() => {
    if (["sellers", "audit-log", "reports"].includes(activeTab) && user?.role !== Role.ADMIN) {
      setActiveTab("dashboard");
    } else if (["inventory", "orders"].includes(activeTab) && ![Role.ADMIN, Role.SELLER].includes(user?.role)) {
      setActiveTab("dashboard");
    }
  }, [activeTab, user]);

  const handleLogin = async (email, password, mfaCode, enrollment) => {
    const result = await SyncService.login({ email, password, mfaCode, enrollment });
    if (result.mfaRequired) return result;
    const userData = result.user;
    setUser(userData);
    if (userData.role === Role.BUYER) {
      setCart(loadSavedCart(userData.id));
    }
    setActiveTab(
      userData.role === Role.BUYER
        ? "browse"
        : userData.role === Role.SELLER
          ? "inventory"
          : "dashboard"
    );
  };

  const handleGoogleLink = async (email, password) => {
    const { authorizationUrl } = await SyncService.startGoogleLink({ email, password });
    window.location.assign(authorizationUrl);
  };

  const handleRegister = async ({ name, email, password }) => {
    const userData = await SyncService.register({ name, email, password });
    setUser(userData);
    setCart(loadSavedCart(userData.id));
    setActiveTab(userData.role === Role.BUYER ? "browse" : "dashboard");
  };

  const handleLogout = async () => {
    if (logoutPending) return;
    setLogoutPending(true);
    setLogoutError("");
    try {
      await SyncService.logout();
      logoutDialog.current.close();
      setUser(null);
      setCart([]);
      setSales([]);
      setPreorders([]);
      setNotifications([]);
      dismissNotice();
      setConfirmedPayment(null);
    } catch (error) {
      setLogoutError(error.message || "Unable to log out. Please try again.");
    } finally {
      setLogoutPending(false);
    }
  };

  const addToCart = (meal, chosenPickupTime = null, chosenPickupDate = null) => {
    setCart((prev) => {
      const existing = prev.find(
        (item) =>
          item.meal.id === meal.id &&
          item.pickupTime === chosenPickupTime &&
          item.pickupDate === chosenPickupDate
      );
      if (existing) {
        return prev.map((item) =>
          item === existing ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { meal, quantity: 1, pickupTime: chosenPickupTime, pickupDate: chosenPickupDate }];
    });
    notify("Added to cart successfully", "success", 3000);
  };

  const updateCartQuantity = (line, delta) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (
            item.meal.id === line.meal.id &&
            item.pickupTime === line.pickupTime &&
            item.pickupDate === line.pickupDate
          ) {
            return { ...item, quantity: item.quantity + delta };
          }
          return item;
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const removeFromCart = (line) => {
    setCart((prev) =>
      prev.filter(
        (item) =>
          item.meal.id !== line.meal.id ||
          item.pickupTime !== line.pickupTime ||
          item.pickupDate !== line.pickupDate
      )
    );
  };

  const clearCart = () => {
    setCart([]);
    notify("Cart cleared.", "info", 2500);
  };

  const handlePreOrder = (meal) => {
    setPickupMeal(meal);
    setPickupTime(meal.available_start);
    setPickupDate(nextMealDate(meal, meal.available_start, new Date()) || "");
    setPickupError("");
    pickupDialog.current.showModal();
  };

  const confirmPickup = (event) => {
    event.preventDefault();
    const now = new Date();
    if (
      !pickupMeal ||
      !isMealScheduled(pickupMeal, pickupDate, pickupTime) ||
      `${pickupDate}T${pickupTime}` < `${ghanaDate(now)}T${ghanaTime(now)}`
    ) {
      setPickupError("Choose a future pickup date and time within this meal’s schedule.");
      return;
    }
    addToCart(pickupMeal, pickupTime, pickupDate);
    pickupDialog.current.close();
    setActiveTab("cart");
  };

  const handleCheckout = async () => {
    if (cart.length === 0) return false;

    setIsProcessingPayment(true);
    try {
      const PaystackPop = await loadPaystackPopup();
      const checkout = await SyncService.initializePayment({ cart });
      if (
        typeof checkout.access_code !== "string" ||
        !checkout.access_code.trim() ||
        typeof checkout.reference !== "string" ||
        !checkout.reference.trim()
      ) {
        throw new Error("Payment provider returned invalid checkout details.");
      }
      const storageKey = `pending_payment_${user.id}`;
      localStorage.setItem(storageKey, checkout.reference);
      setPendingPaymentReference(checkout.reference);
      new PaystackPop().resumeTransaction(checkout.access_code, {
        onSuccess: () => {
          void confirmPayment(checkout.reference);
        },
        onCancel: () => {
          void confirmPayment(checkout.reference);
        },
        onError: (error) => {
          setIsProcessingPayment(false);
          notify(error?.message || "Paystack checkout could not be completed.", "error");
        },
      });
      return false;
    } catch (error) {
      setIsProcessingPayment(false);
      notify(error.message || "Payment failed.", "error");
      return false;
    }
  };

  if (!user) {
    return <AuthView handleLogin={handleLogin} handleRegister={handleRegister} handleGoogleLink={handleGoogleLink} />;
  }

  const unreadNotificationCount = [Role.BUYER, Role.SELLER].includes(user?.role)
    ? notifications.filter((n) => !n.read_at).length
    : 0;

  const menuItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, roles: [Role.ADMIN, Role.SELLER] },
    { id: "reports", label: "Analytics", icon: TrendingUp, roles: [Role.ADMIN] },
    { id: "browse", label: "Menu", icon: Utensils, roles: [Role.BUYER] },
    { id: "my-orders", label: "My Orders", icon: ShoppingCart, roles: [Role.BUYER] },
    { id: "preorders", label: "Pre-Orders", icon: Clock, roles: [Role.BUYER] },
    {
      id: "inventory",
      label: user.role === Role.SELLER ? "Shared Inventory & My Meals" : "Inventory",
      icon: Package,
      roles: [Role.ADMIN, Role.SELLER],
    },
    { id: "orders", label: "Orders", icon: ShoppingCart, roles: [Role.ADMIN, Role.SELLER] },
    { id: "seller-preorders", label: "Pre-Orders", icon: Clock, roles: [Role.SELLER] },
    { id: "sellers", label: "Sellers", icon: Users, roles: [Role.ADMIN] },
    { id: "audit-log", label: "Audit Log", icon: Eye, roles: [Role.ADMIN] },
    { id: "cart", label: "Cart", icon: ShoppingCart, roles: [Role.BUYER], count: cart.length },
    {
      id: "notifications",
      label: "Notifications",
      icon: Bell,
      roles: [Role.ADMIN, Role.SELLER, Role.BUYER],
      count: unreadNotificationCount,
    },
    { id: "feedback", label: "Feedback", icon: MessageSquare, roles: [Role.ADMIN, Role.SELLER, Role.BUYER] },
  ];

  return (
    <div className="app-layout">
      <aside className={`sidebar ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <div className="sidebar-header">
          <div className="sidebar-logo">
            <div className="sidebar-logo-icon">
              <Utensils size={24} />
            </div>
            {!sidebarCollapsed && (
              <div className="sidebar-logo-text">
                <span className="sidebar-logo-title">
                  E<sup>3</sup>
                </span>
                <span className="sidebar-logo-subtitle">Inventory</span>
              </div>
            )}
          </div>
          <IconButton
            icon={sidebarCollapsed ? ChevronRight : ChevronLeft}
            variant="ghost"
            size="sm"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="sidebar-toggle"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="app-navigation"
          />
        </div>

        <nav id="app-navigation" className="sidebar-nav">
          <div className="sidebar-nav-section">
            {!sidebarCollapsed && <span className="sidebar-nav-label">Menu</span>}
            {menuItems
              .filter((item) => item.roles.includes(user.role))
              .map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`sidebar-nav-item ${activeTab === item.id ? "sidebar-nav-item-active" : ""}`}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  <item.icon size={20} />
                  {!sidebarCollapsed && <span>{item.label}</span>}
                  {item.count > 0 && <span className="sidebar-nav-badge">{item.count}</span>}
                </button>
              ))}
          </div>
        </nav>

        <div className="sidebar-footer">
          {!sidebarCollapsed && (
            <div className="sidebar-user">
              <Avatar name={user.name} size="md" status="online" />
              <div className="sidebar-user-info">
                <span className="sidebar-user-name">{user.name}</span>
                <Badge variant="default" size="xs">
                  {user.role}
                </Badge>
              </div>
            </div>
          )}
          <button
            type="button"
            className="sidebar-logout"
            aria-haspopup="dialog"
            onClick={() => {
              setLogoutError("");
              logoutDialog.current.showModal();
            }}
            title="Logout"
          >
            <LogOut size={20} />
            {!sidebarCollapsed && <span>Logout</span>}
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="main-header">
          <div className="header-left">
            <IconButton
              icon={Menu}
              variant="ghost"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="header-menu-btn"
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              aria-controls="app-navigation"
            />
            <div className="header-breadcrumb">
              <span className="header-breadcrumb-item">Home</span>
              <ChevronRight size={14} />
              <span className="header-breadcrumb-current">
                {activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
              </span>
            </div>
          </div>

          <div className="header-right">
            <div className="header-time">
              <span className="header-time-value">{currentGhanaTime} GMT</span>
              <span className="header-time-date">
                {currentTime.toLocaleDateString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  timeZone: "Africa/Accra",
                })}
              </span>
            </div>

            <IconButton
              icon={Bell}
              variant="ghost"
              badge={unreadNotificationCount || undefined}
              onClick={() => setActiveTab("notifications")}
            />

            <div className="header-user">
              <Avatar name={user.name} size="sm" status="online" />
            </div>
          </div>
        </header>

        <div className="main-body">
          {user.role === Role.BUYER && confirmedPayment?.userId === user.id && (
            <div className="payment-pending-notice payment-confirmed-notice">
              <div className="payment-pending-copy" role="status">
                <strong>
                  <CheckCircle size={18} aria-hidden="true" /> Payment confirmed
                </strong>
                <span>Your order has been recorded. Reference: {confirmedPayment.reference}</span>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setActiveTab("my-orders")}>
                  View my orders
                </Button>
                <IconButton
                  icon={X}
                  size="sm"
                  aria-label="Dismiss payment confirmation"
                  onClick={() => setConfirmedPayment(null)}
                />
              </div>
            </div>
          )}
          {user.role === Role.BUYER && pendingPaymentReference && (
            <div className="payment-pending-notice" role="status">
              <div className="payment-pending-copy">
                <strong>Payment confirmation pending</strong>
                <span>Reference: {pendingPaymentReference} · Don’t pay again while we verify it.</span>
              </div>
              <Button variant="outline" size="sm" icon={RefreshCw} onClick={() => window.location.reload()}>
                Check again
              </Button>
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="main-content-wrapper"
            >
              {activeTab === "dashboard" && (
                <DashboardView
                  sales={sales}
                  meals={meals}
                  preorders={preorders}
                  user={user}
                  fetchData={fetchData}
                  setActiveTab={setActiveTab}
                  now={currentTime}
                />
              )}
              {activeTab === "reports" && user.role === Role.ADMIN && (
                <ReportsView sales={sales} meals={meals} fetchData={fetchData} now={currentTime} />
              )}
              {activeTab === "inventory" && [Role.ADMIN, Role.SELLER].includes(user.role) && (
                <InventoryView user={user} fetchData={fetchData} />
              )}
              {activeTab === "orders" && [Role.ADMIN, Role.SELLER].includes(user.role) && (
                <OrdersView
                  sales={sales}
                  meals={meals}
                  user={user}
                  fetchData={fetchData}
                  salesError={salesError}
                />
              )}
              {activeTab === "seller-preorders" && user.role === Role.SELLER && (
                <SellerPreOrdersView
                  preorders={preorders}
                  meals={meals}
                  fetchData={fetchData}
                  preordersError={preordersError}
                />
              )}
              {activeTab === "sellers" && user.role === Role.ADMIN && <SellersView />}
              {activeTab === "audit-log" && user.role === Role.ADMIN && <AuditLogView />}
              {activeTab === "browse" && (
                <BrowseView
                  meals={meals}
                  mealsLoading={mealsLoading}
                  cart={cart}
                  addToCart={addToCart}
                  handlePreOrder={handlePreOrder}
                  now={currentTime}
                />
              )}
              {activeTab === "my-orders" && user.role === Role.BUYER && <BuyerOrdersView />}
              {activeTab === "preorders" && (
                <PreOrderView
                  meals={meals}
                  handlePreOrder={handlePreOrder}
                  setActiveTab={setActiveTab}
                  now={currentTime}
                />
              )}
              {activeTab === "cart" && (
                <CartView
                  cart={cart}
                  setActiveTab={setActiveTab}
                  updateCartQuantity={updateCartQuantity}
                  removeFromCart={removeFromCart}
                  clearCart={clearCart}
                  handleCheckout={handleCheckout}
                  isProcessingPayment={isProcessingPayment}
                />
              )}
              {activeTab === "notifications" && (
                <NotificationsView
                  notifications={notifications}
                  setNotifications={setNotifications}
                  fetchData={fetchData}
                  user={user}
                  notificationsError={notificationsError}
                />
              )}
              {activeTab === "feedback" && (
                <FeedbackView
                  feedbacks={feedbacks}
                  meals={meals}
                  user={user}
                  fetchData={fetchData}
                  feedbackError={feedbackError}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <dialog
        ref={logoutDialog}
        className="logout-dialog"
        aria-labelledby="logout-heading"
        aria-describedby="logout-message"
        onCancel={(event) => {
          if (logoutPending) event.preventDefault();
        }}
      >
        <div className="login-form">
          <h2 id="logout-heading">Log out?</h2>
          <p id="logout-message">Are you sure you want to log out?</p>
          {logoutError && <p role="alert">{logoutError}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-outline btn-md"
              autoFocus
              disabled={logoutPending}
              onClick={() => logoutDialog.current.close()}
            >
              Cancel
            </button>
            <Button disabled={logoutPending} onClick={handleLogout}>
              {logoutPending ? "Logging out…" : "Log out"}
            </Button>
          </div>
        </div>
      </dialog>

      <dialog ref={pickupDialog} className="pickup-dialog" aria-labelledby="pickup-heading">
        <form onSubmit={confirmPickup} className="login-form">
          <h2 id="pickup-heading">Choose a pickup time</h2>
          {pickupMeal && (
            <p>
              {pickupMeal.name} · {pickupMeal.available_start}–{pickupMeal.available_end} Ghana time
            </p>
          )}
          <Input
            label="Pickup date"
            name="pickup-date"
            type="date"
            value={pickupDate}
            min={ghanaDate(currentTime)}
            onChange={(event) => setPickupDate(event.target.value)}
            required
          />
          <Input
            label="Pickup time"
            name="pickup-time"
            type="time"
            value={pickupTime}
            onChange={(event) => setPickupTime(event.target.value)}
          />
          {pickupError && <p role="alert">{pickupError}</p>}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => pickupDialog.current.close()}>
              Cancel
            </Button>
            <Button type="submit">Add to cart</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
