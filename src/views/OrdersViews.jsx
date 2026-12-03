import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Role } from "../types.js";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { useAppMessages } from "../AppMessages.jsx";
import { Badge, Button, Card } from "../components/UI.jsx";

const ORDER_STATUS_LABELS = {
  new: "New Order",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready for Pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const OrdersView = ({ sales, meals, user, fetchData, salesError }) => {
  const { notify } = useAppMessages();
  const [saving, setSaving] = useState(null);
  const statusLabel = (value) => ORDER_STATUS_LABELS[value] || value || "New Order";
  const advance = async (sale, status) => {
    setSaving(sale.id);
    try {
      await SyncService.updateOrderStatus(sale.id, status);
      await fetchData();
    } catch (error) {
      notify(error.message || "Unable to update order.", "error");
    } finally {
      setSaving(null);
    }
  };
  const actions = (sale) => {
    const status = sale.assignment_status || sale.order_status || "new";
    if (status === "new")
      return (
        <Button size="xs" disabled={saving === sale.id} onClick={() => advance(sale, "accepted")}>
          Accept
        </Button>
      );
    if (status === "accepted")
      return (
        <Button size="xs" disabled={saving === sale.id} onClick={() => advance(sale, "preparing")}>
          Start Preparing
        </Button>
      );
    if (status === "preparing")
      return (
        <Button size="xs" disabled={saving === sale.id} onClick={() => advance(sale, "ready")}>
          Ready for Pickup
        </Button>
      );
    if (status === "ready")
      return (
        <Button size="xs" disabled={saving === sale.id} onClick={() => advance(sale, "completed")}>
          Complete
        </Button>
      );
    return null;
  };
  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <div>
          <h1 className="page-title">Orders</h1>
          <p className="page-subtitle">Orders for your meals and the shared cafeteria menu</p>
        </div>
        <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchData}>
          Refresh
        </Button>
      </div>
      <Card className="preorders-table-card">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Order reference</th>
                <th>Meal</th>
                <th>Buyer</th>
                <th>Qty</th>
                {user?.role === Role.ADMIN && <th>Amount</th>}
                <th>Payment</th>
                <th>Status</th>
                <th>Pickup (Ghana time)</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.id}>
                  <td>{sale.order_reference || sale.id.slice(0, 8)}</td>
                  <td>{sale.meal_name || meals.find((m) => m.id === sale.meal_id)?.name || "Meal"}</td>
                  <td>{sale.customer_name || "Buyer"}</td>
                  <td>{sale.quantity}</td>
                  {user?.role === Role.ADMIN && <td>₵{Number(sale.total_price || 0).toFixed(2)}</td>}
                  <td>
                    <Badge variant={sale.payment_status === "paid" ? "success" : "warning"}>
                      {sale.payment_status || "Recorded"}
                    </Badge>
                  </td>
                  <td>
                    <Badge variant={sale.assignment_status === "ready" ? "success" : "default"}>
                      {statusLabel(sale.assignment_status || sale.order_status)}
                    </Badge>
                  </td>
                  <td>{[sale.pickup_date, sale.pickup_time].filter(Boolean).join(" ") || "When ready"}</td>
                  <td>{actions(sale)}</td>
                </tr>
              ))}
              {sales.length === 0 && (
                <tr>
                  <td colSpan={user?.role === Role.ADMIN ? 9 : 8}>
                    {salesError ? `Orders could not be loaded: ${salesError}` : "No orders yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

export const BuyerOrdersView = () => {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try {
      setOrders(await SyncService.getMyOrders());
    } catch (error) {
      console.error("Unable to load buyer orders:", error);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);
  const label = (value) => ORDER_STATUS_LABELS[value] || "New Order";
  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <div>
          <h1 className="page-title">My Orders</h1>
          <p className="page-subtitle">Track your recent orders and pickup readiness</p>
        </div>
        <Button variant="outline" size="sm" icon={RefreshCw} onClick={refresh}>
          Refresh
        </Button>
      </div>
      <Card className="preorders-table-card">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Meal</th>
                <th>Qty</th>
                <th>Amount</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Pickup (Ghana time)</th>
                <th>Ordered</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>{order.order_reference || order.id.slice(0, 8)}</td>
                  <td>{order.meal_name}</td>
                  <td>{order.quantity}</td>
                  <td>₵{Number(order.total_price || 0).toFixed(2)}</td>
                  <td>{order.payment_status || "Recorded"}</td>
                  <td>
                    <Badge variant={order.assignment_status === "ready" ? "success" : "default"}>
                      {label(order.assignment_status || order.order_status)}
                    </Badge>
                  </td>
                  <td>{[order.pickup_date, order.pickup_time].filter(Boolean).join(" ") || "When ready"}</td>
                  <td>{new Date(order.timestamp).toLocaleString("en-GH", { timeZone: "Africa/Accra" })}</td>
                </tr>
              ))}
              {!loading && orders.length === 0 && (
                <tr>
                  <td colSpan="8">You have no orders yet.</td>
                </tr>
              )}
              {loading && (
                <tr>
                  <td colSpan="8">Loading orders…</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

export const SellerPreOrdersView = ({ preorders, meals, fetchData, preordersError }) => {
  const { notify } = useAppMessages();
  const [saving, setSaving] = useState(null);
  const change = async (item, status) => {
    setSaving(item.id);
    try {
      await SyncService.updatePreOrderStatus(item.id, status);
      await fetchData();
    } catch (error) {
      notify(error.message || "Unable to update pre-order.", "error");
    } finally {
      setSaving(null);
    }
  };
  const actionFor = (item) => {
    const next = { Pending: "Accepted", Accepted: "Preparing", Preparing: "Ready", Ready: "Completed" }[item.status];
    const label = {
      Pending: "Accept",
      Accepted: "Start Preparing",
      Preparing: "Ready for Pickup",
      Ready: "Complete",
    }[item.status];
    return next ? (
      <Button size="xs" disabled={saving === item.id} onClick={() => change(item, next)}>
        {label}
      </Button>
    ) : null;
  };
  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <div>
          <h1 className="page-title">Pre-Orders</h1>
          <p className="page-subtitle">Future pickup requests for shared and seller meals</p>
        </div>
        <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchData}>
          Refresh
        </Button>
      </div>
      <Card className="preorders-table-card">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Meal</th>
                <th>Buyer</th>
                <th>Qty</th>
                <th>Pickup time</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {preorders.map((item) => (
                <tr key={item.id}>
                  <td>{item.id.slice(0, 8)}</td>
                  <td>{item.meal_name || meals.find((m) => m.id === item.meal_id)?.name || "Meal"}</td>
                  <td>{item.customer_name}</td>
                  <td>{item.quantity}</td>
                  <td>{[item.pickup_date, item.pickup_time].filter(Boolean).join(" ")}</td>
                  <td>{item.payment_status || "Unpaid"}</td>
                  <td>
                    <Badge>{item.status}</Badge>
                  </td>
                  <td>{actionFor(item)}</td>
                </tr>
              ))}
              {preorders.length === 0 && (
                <tr>
                  <td colSpan="8">
                    {preordersError ? `Pre-orders could not be loaded: ${preordersError}` : "No pre-orders yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
