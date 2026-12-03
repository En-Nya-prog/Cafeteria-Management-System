import React, { useMemo, useState } from "react";
import { ArrowUpRight, Bell, Calendar, Clock, DollarSign, Package, RefreshCw, ShoppingCart, TrendingUp, Utensils } from "lucide-react";
import { Role } from "../types.js";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { useAppMessages } from "../AppMessages.jsx";
import { Avatar, Badge, Button, Card, LowStockAlert, StatCard } from "../components/UI.jsx";
import { computeSalesSummary } from "../utils/mealHelpers.js";

export const DashboardView = ({ sales, meals, preorders, user, fetchData, setActiveTab, now }) => {
  const { notify } = useAppMessages();
  const [updatingPreorderId, setUpdatingPreorderId] = useState(null);
  const dailySummary = useMemo(() => computeSalesSummary(sales, "daily", now), [sales, now]);
  const todaySales = dailySummary.filteredSales;
  const pendingPreorders = preorders.filter((p) => p.status === "Pending");
  const orderStatus = (sale) => sale.assignment_status || sale.order_status || "new";

  const topMeals = useMemo(() => {
    const counts = {};
    todaySales.forEach((s) => {
      counts[s.meal_id] = (counts[s.meal_id] || 0) + s.quantity;
    });
    return Object.entries(counts)
      .map(([id, count]) => ({ meal: meals.find((m) => m.id === id), count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [todaySales, meals]);

  const handlePreorderUpdate = async (preorderId, status) => {
    if (updatingPreorderId) return;
    setUpdatingPreorderId(preorderId);
    try {
      await SyncService.updatePreOrderStatus(preorderId, status);
      await fetchData();
    } catch (error) {
      notify(error.message || "Unable to update pre-order.", "error");
    } finally {
      setUpdatingPreorderId(null);
    }
  };

  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Welcome back! Here's what's happening today.</p>
        </div>
        <div className="dashboard-header-actions">
          <Button variant="outline" size="sm" icon={Calendar}>
            {now.toLocaleDateString("en-GH", {
              timeZone: "Africa/Accra",
              weekday: "long",
              year: "numeric",
              month: "long",
              day: "numeric",
            })}
          </Button>
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchData}>
            Refresh
          </Button>
        </div>
      </div>

      <LowStockAlert user={user} meals={meals} onViewAll={() => setActiveTab("inventory")} />

      <div className="stats-grid">
        {user?.role === Role.SELLER ? (
          <>
            <StatCard
              title="Available Meals"
              value={
                meals.filter(
                  (meal) => Number(meal.stock) > 0 && (!meal.availability_status || meal.availability_status === "available")
                ).length
              }
              icon={Package}
              variant="primary"
            />
            <StatCard
              title="New Orders"
              value={sales.filter((sale) => orderStatus(sale) === "new").length}
              icon={ShoppingCart}
              variant="blue"
            />
            <StatCard title="Pending Pre-Orders" value={pendingPreorders.length} icon={Clock} variant="orange" />
            <StatCard
              title="Preparing / Ready"
              value={sales.filter((sale) => ["preparing", "ready"].includes(orderStatus(sale))).length}
              icon={Utensils}
              variant="purple"
            />
          </>
        ) : (
          <>
            <StatCard
              title="Today's Revenue"
              value={`₵${dailySummary.revenue.toFixed(2)}`}
              change={dailySummary.changes.revenue.change}
              changeType={dailySummary.changes.revenue.changeType}
              icon={DollarSign}
              variant="primary"
            />
            <StatCard
              title="Total Orders"
              value={dailySummary.orderCount}
              change={dailySummary.changes.orderCount.change}
              changeType={dailySummary.changes.orderCount.changeType}
              icon={ShoppingCart}
              variant="blue"
            />
            <StatCard title="Pending Pre-orders" value={pendingPreorders.length} icon={Clock} variant="orange" />
            <StatCard title="Active Menu Items" value={meals.length} icon={Package} variant="purple" />
          </>
        )}
      </div>

      <div className="dashboard-grid">
        {user?.role === Role.ADMIN && (
          <Card className="dashboard-card">
            <div className="dashboard-card-header">
              <h3 className="dashboard-card-title">
                <TrendingUp size={18} />
                Top Selling Today
              </h3>
              <Button variant="ghost" size="xs" onClick={() => setActiveTab("reports")}>
                View All
              </Button>
            </div>
            <div className="top-meals-list">
              {topMeals.map((item, i) => (
                <div key={item.meal?.id || i} className="top-meal-item">
                  <div className="top-meal-rank">{i + 1}</div>
                  <div className="top-meal-info">
                    <span className="top-meal-name">{item.meal?.name || "Unknown"}</span>
                    <span className="top-meal-orders">{item.count} orders</span>
                  </div>
                  <div className="top-meal-trend">
                    <ArrowUpRight size={14} />
                  </div>
                </div>
              ))}
              {topMeals.length === 0 && <p className="empty-list-message">No sales data yet today</p>}
            </div>
          </Card>
        )}

        <Card className="dashboard-card">
          <div className="dashboard-card-header">
            <h3 className="dashboard-card-title">
              <Clock size={18} />
              Recent Pre-orders
            </h3>
            <Badge variant="warning" size="sm">
              {pendingPreorders.length} pending
            </Badge>
          </div>
          <div className="preorders-list">
            {preorders
              .filter((p) => !["Collected", "Completed"].includes(p.status))
              .slice(0, 5)
              .map((p, i) => (
                <div key={p.id || i} className="preorder-item">
                  <div className="preorder-item-main">
                    <Avatar name={p.customer_name} size="sm" />
                    <div className="preorder-item-info">
                      <span className="preorder-customer">{p.customer_name}</span>
                      <span className="preorder-meal">
                        {meals.find((m) => m.id === p.meal_id)?.name} (x{p.quantity})
                      </span>
                    </div>
                  </div>
                  <div className="preorder-item-meta">
                    <span className="preorder-time">{[p.pickup_date, p.pickup_time].filter(Boolean).join(" ")}</span>
                    <Badge variant={p.status === "Pending" ? "warning" : "success"} size="sm">
                      {p.status}
                    </Badge>
                  </div>
                </div>
              ))}
            {preorders.length === 0 && <p className="empty-list-message">No pre-orders found</p>}
          </div>
        </Card>
      </div>

      {(user?.role === Role.SELLER || user?.role === Role.ADMIN) && (
        <Card className="preorders-table-card">
          <div className="table-header">
            <h3 className="table-title">
              <Bell size={18} />
              Pre-orders Management
            </h3>
          </div>
          <div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Meal</th>
                  <th>Qty</th>
                  <th>Pickup Time</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preorders.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="table-cell-customer">
                        <Avatar name={p.customer_name} size="sm" />
                        <span>{p.customer_name}</span>
                      </div>
                    </td>
                    <td>{p.meal_name || meals.find((m) => m.id === p.meal_id)?.name}</td>
                    <td>
                      <Badge variant="default" size="sm">
                        {p.quantity}
                      </Badge>
                    </td>
                    <td className="text-primary font-medium">
                      {[p.pickup_date, p.pickup_time].filter(Boolean).join(" ")}
                    </td>
                    <td>
                      <Badge variant={p.status === "Pending" ? "warning" : "success"} dot>
                        {p.status}
                      </Badge>
                    </td>
                    <td>
                      <div className="table-actions">
                        {p.status === "Pending" && (
                          <Button
                            disabled={updatingPreorderId === p.id}
                            onClick={() => handlePreorderUpdate(p.id, "Ready")}
                            variant="outline"
                            size="xs"
                          >
                            Mark Ready
                          </Button>
                        )}
                        {p.status === "Ready" && (
                          <Button
                            disabled={updatingPreorderId === p.id}
                            onClick={() => handlePreorderUpdate(p.id, "Collected")}
                            size="xs"
                          >
                            Mark Collected
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
