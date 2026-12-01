import React, { useMemo, useState } from "react";
import { DollarSign, Package, RefreshCw, Search, ShoppingCart, TrendingUp } from "lucide-react";
import { Avatar, Badge, Button, Card, Input, StatCard, TabButton } from "../components/UI.jsx";
import { computeSalesSummary } from "../utils/mealHelpers.js";

const STATUS_LABELS = {
  new: "New",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
  recorded: "Recorded",
};

export const ReportsView = ({ sales, meals, fetchData, now }) => {
  const [period, setPeriod] = useState("daily");
  const [transactionSearch, setTransactionSearch] = useState("");
  const [transactionStatus, setTransactionStatus] = useState("");

  const summary = useMemo(() => computeSalesSummary(sales, period, now), [sales, period, now]);
  const filteredSales = summary.filteredSales;

  const searchTerm = transactionSearch.trim().toLowerCase();
  const transactions = filteredSales
    .map((sale) => ({
      sale,
      mealName: sale.meal_name || meals.find((meal) => meal.id === sale.meal_id)?.name || "Unknown",
      status: (sale.assignment_status || sale.order_status || "recorded").toLowerCase(),
    }))
    .filter(
      ({ sale, mealName, status }) =>
        (!transactionStatus || status === transactionStatus) &&
        [mealName, sale.customer_name, sale.order_reference, sale.id].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(searchTerm)
        )
    );

  return (
    <div className="reports-view">
      <div className="reports-header">
        <div>
          <h1 className="page-title">Sales Analytics</h1>
          <p className="page-subtitle">Track your business performance (Ghana time)</p>
        </div>
        <div className="reports-actions">
          <div className="period-tabs">
            {["daily", "weekly", "monthly"].map((p) => (
              <TabButton key={p} active={period === p} onClick={() => setPeriod(p)}>
                {p.charAt(0).toUpperCase() + p.slice(1)}
              </TabButton>
            ))}
          </div>
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={fetchData}>
            Refresh
          </Button>
        </div>
      </div>

      <div className="stats-grid">
        <StatCard
          title="Total Revenue"
          value={`₵${summary.revenue.toFixed(2)}`}
          change={summary.changes.revenue.change}
          changeType={summary.changes.revenue.changeType}
          icon={DollarSign}
          variant="primary"
        />
        <StatCard
          title="Orders"
          value={summary.orderCount}
          change={summary.changes.orderCount.change}
          changeType={summary.changes.orderCount.changeType}
          icon={ShoppingCart}
          variant="blue"
        />
        <StatCard
          title="Items Sold"
          value={summary.itemsSold}
          change={summary.changes.itemsSold.change}
          changeType={summary.changes.itemsSold.changeType}
          icon={Package}
          variant="purple"
        />
        <StatCard
          title="Avg. Order Value"
          value={`₵${summary.avgOrderValue.toFixed(2)}`}
          change={summary.changes.avgOrderValue.change}
          changeType={summary.changes.avgOrderValue.changeType}
          icon={TrendingUp}
          variant="orange"
        />
      </div>

      <Card className="table-card">
        <div className="table-header">
          <h3 className="table-title">Recent Transactions</h3>
          <div className="table-actions transaction-filters">
            <Input
              placeholder="Search transactions..."
              aria-label="Search transactions"
              icon={Search}
              className="table-search"
              value={transactionSearch}
              onChange={(event) => setTransactionSearch(event.target.value)}
            />
            <select
              className="select"
              aria-label="Filter transactions by status"
              value={transactionStatus}
              onChange={(event) => setTransactionStatus(event.target.value)}
            >
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABELS).map(([status, label]) => (
                <option key={status} value={status}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date & Time</th>
                <th>Meal</th>
                <th>Customer</th>
                <th>Qty</th>
                <th>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map(({ sale, mealName, status }) => (
                <tr key={sale.id}>
                  <td>
                    <div className="table-cell-datetime">
                      <span className="table-cell-date">
                        {new Date(sale.timestamp).toLocaleDateString("en-GH", { timeZone: "Africa/Accra" })}
                      </span>
                      <span className="table-cell-time">
                        {new Date(sale.timestamp).toLocaleTimeString("en-GH", {
                          timeZone: "Africa/Accra",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div className="table-cell-meal">
                      <span className="table-cell-meal-name">{mealName}</span>
                    </div>
                  </td>
                  <td>
                    <div className="table-cell-customer">
                      <Avatar name={sale.customer_name} size="sm" />
                      <span>{sale.customer_name}</span>
                    </div>
                  </td>
                  <td>
                    <Badge variant="default" size="sm">
                      {sale.quantity}
                    </Badge>
                  </td>
                  <td className="table-cell-amount">₵{Number(sale.total_price).toFixed(2)}</td>
                  <td>
                    <Badge variant={status === "completed" ? "success" : "default"} dot>
                      {STATUS_LABELS[status] || status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {transactions.length === 0 && (
            <div className="table-empty">
              <p>{filteredSales.length ? "No transactions match your filters." : "No transactions found for this period."}</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
