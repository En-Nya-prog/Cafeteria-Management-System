import React, { useEffect, useMemo, useState } from "react";
import { Bell, CheckCheck, CheckCircle, Clock, Package, RefreshCw } from "lucide-react";
import { motion } from "motion/react";
import { Role } from "../types.js";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { Badge, Button, Card, EmptyState, Input } from "../components/UI.jsx";

export const NotificationsView = ({ notifications, setNotifications, fetchData, user, notificationsError }) => {
  const [preferences, setPreferences] = useState(null);
  const [isSavingPreferences, setIsSavingPreferences] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const canReadNotifications = [Role.BUYER, Role.SELLER].includes(user?.role);

  useEffect(() => {
    if (user?.role !== Role.BUYER) return;
    SyncService.getNotificationPreferences()
      .then(setPreferences)
      .catch((error) => {
        setPreferenceMessage(error.message || "Unable to load notification settings.");
      });
  }, [user?.role]);

  const unreadCount = useMemo(() => {
    return canReadNotifications ? notifications.filter((n) => !n.read_at).length : 0;
  }, [notifications, canReadNotifications]);

  const handleNotificationClick = async (notification) => {
    if (!notification || notification.read_at || !canReadNotifications) {
      return;
    }

    const readAt = new Date().toISOString();
    const userKey = user?.id ? `read_notifications_${user.id}` : "read_notifications";

    try {
      const localReadMap = JSON.parse(localStorage.getItem(userKey) || "{}");
      localReadMap[notification.id] = readAt;
      localStorage.setItem(userKey, JSON.stringify(localReadMap));
    } catch (e) {
      console.warn("Unable to save read state to localStorage:", e);
    }

    if (setNotifications) {
      setNotifications((prev) => prev.map((n) => (n.id === notification.id ? { ...n, read_at: readAt } : n)));
    }

    try {
      await SyncService.markNotificationAsRead(notification.id);
    } catch (error) {
      console.error("Unable to mark notification as read on server:", error);
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!canReadNotifications || unreadCount === 0) return;

    const readAt = new Date().toISOString();
    const userKey = user?.id ? `read_notifications_${user.id}` : "read_notifications";

    try {
      const localReadMap = JSON.parse(localStorage.getItem(userKey) || "{}");
      notifications.forEach((n) => {
        localReadMap[n.id] = readAt;
      });
      localStorage.setItem(userKey, JSON.stringify(localReadMap));
    } catch (e) {
      console.warn("Unable to save read state to localStorage:", e);
    }

    if (setNotifications) {
      setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at || readAt })));
    }

    try {
      await SyncService.markNotificationsAsRead();
    } catch (error) {
      console.error("Unable to mark all notifications as read on server:", error);
    }
  };

  const savePreferences = async (event) => {
    event.preventDefault();
    if (!preferences || isSavingPreferences) return;
    setIsSavingPreferences(true);
    setPreferenceMessage("");
    try {
      await SyncService.saveNotificationPreferences(preferences);
      setPreferenceMessage("Notification settings saved.");
    } catch (error) {
      setPreferenceMessage(error.message || "Unable to save notification settings.");
    } finally {
      setIsSavingPreferences(false);
    }
  };

  return (
    <div className="notifications-view">
      <div className="notifications-header">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="page-subtitle">Stay updated with your orders and alerts</p>
        </div>
        <div className="notifications-header-actions" style={{ display: "flex", gap: "var(--space-2)" }}>
          {canReadNotifications && unreadCount > 0 && (
            <Button variant="outline" size="sm" icon={CheckCheck} onClick={handleMarkAllAsRead}>
              Mark all as read
            </Button>
          )}
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchData}>
            Refresh
          </Button>
        </div>
      </div>

      {user?.role === Role.BUYER && preferences && (
        <Card className="feedback-form-card notification-preferences-card">
          <h3 className="feedback-form-title">New meal alerts</h3>
          <p className="page-subtitle">
            Choose how you want to hear about newly listed foods. In-app alerts are always on.
          </p>
          <form onSubmit={savePreferences} className="feedback-form">
            <label className="input-label">
              <input
                type="checkbox"
                checked={preferences.email_opt_in}
                onChange={(event) => setPreferences({ ...preferences, email_opt_in: event.target.checked })}
              />{" "}
              Email announcements
            </label>
            <label className="input-label">
              <input
                type="checkbox"
                checked={preferences.sms_opt_in}
                onChange={(event) => setPreferences({ ...preferences, sms_opt_in: event.target.checked })}
              />{" "}
              SMS announcements
            </label>
            <Input
              label="Mobile number for SMS (international format)"
              type="tel"
              placeholder="+233241234567"
              autoComplete="tel"
              value={preferences.phone}
              onChange={(event) => setPreferences({ ...preferences, phone: event.target.value })}
              required={preferences.sms_opt_in}
            />
            <p className="page-subtitle">
              SMS messages may incur charges from your mobile provider. You can change these choices anytime.
            </p>
            {preferenceMessage && (
              <p role="status" aria-live="polite">
                {preferenceMessage}
              </p>
            )}
            <Button type="submit" disabled={isSavingPreferences}>
              {isSavingPreferences ? "Saving..." : "Save notification settings"}
            </Button>
          </form>
        </Card>
      )}
      {user?.role === Role.BUYER && !preferences && (
        <p role={preferenceMessage ? "alert" : "status"} aria-live="polite">
          {preferenceMessage || "Loading notification settings..."}
        </p>
      )}

      <div className="notifications-list">
        {notifications.map((n) => {
          const isUnread = !n.read_at && canReadNotifications;
          return (
            <motion.div key={n.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <Card
                className={`notification-item ${isUnread ? "notification-item-unread" : "notification-item-read"}`}
                hover
                onClick={() => handleNotificationClick(n)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleNotificationClick(n);
                  }
                }}
              >
                <div className={`notification-icon notification-icon-${n.type}`}>
                  {n.type === "order" ? (
                    <Clock size={20} />
                  ) : n.type === "meal" ? (
                    <Package size={20} />
                  ) : (
                    <CheckCircle size={20} />
                  )}
                </div>
                <div className="notification-content">
                  <div className="notification-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                      <h4 className="notification-title">{n.title}</h4>
                      {isUnread && (
                        <Badge variant="primary" size="xs" dot>
                          New
                        </Badge>
                      )}
                    </div>
                    <span className="notification-time">{new Date(n.timestamp).toLocaleString()}</span>
                  </div>
                  <p className="notification-message">{n.message}</p>
                </div>
              </Card>
            </motion.div>
          );
        })}

        {notifications.length === 0 && (
          <EmptyState
            icon={Bell}
            title={notificationsError ? "Notifications could not be loaded" : "No notifications"}
            description={notificationsError || "You're all caught up! Check back later for updates."}
          />
        )}
      </div>
    </div>
  );
};
