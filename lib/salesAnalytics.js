import { ghanaDate } from "./mealAvailability.js";

const shiftGhanaDays = (dateString, deltaDays) => {
  const ms = Date.parse(`${dateString}T00:00:00Z`) + deltaDays * 86400000;
  return ghanaDate(new Date(ms));
};

const summarizeWindow = (items) => {
  const revenue = items.reduce((sum, sale) => sum + Number(sale.total_price || 0), 0);
  const itemsSold = items.reduce((sum, sale) => sum + Number(sale.quantity || 0), 0);
  const orderCount = items.length;
  const avgOrderValue = orderCount > 0 ? revenue / orderCount : 0;
  return { revenue, itemsSold, orderCount, avgOrderValue };
};

const formatChange = (current, previous) => {
  if (previous <= 0) {
    return current > 0 ? { change: "+100%", changeType: "up" } : { change: null, changeType: null };
  }
  const pct = ((current - previous) / previous) * 100;
  if (!Number.isFinite(pct)) return { change: null, changeType: null };
  const rounded = Math.abs(pct).toFixed(1);
  return pct >= 0
    ? { change: `+${rounded}%`, changeType: "up" }
    : { change: `-${rounded}%`, changeType: "down" };
};

/**
 * Filter sales by period in Ghana time (Africa/Accra) and compute
 * period-over-period comparisons against the immediately preceding window.
 */
export function computeSalesSummary(sales, period = "daily", now = new Date()) {
  const today = ghanaDate(now);
  const daysBack = period === "daily" ? 0 : period === "weekly" ? 6 : 29;
  const windowLength = daysBack + 1;
  const currentStart = shiftGhanaDays(today, -daysBack);
  const previousEnd = shiftGhanaDays(currentStart, -1);
  const previousStart = shiftGhanaDays(previousEnd, -(windowLength - 1));

  const currentSales = [];
  const previousSales = [];

  for (const sale of Array.isArray(sales) ? sales : []) {
    const parsed = new Date(sale.timestamp);
    if (!Number.isFinite(parsed.getTime())) continue;
    const saleDay = ghanaDate(parsed);
    if (saleDay >= currentStart && saleDay <= today) {
      currentSales.push(sale);
    } else if (saleDay >= previousStart && saleDay <= previousEnd) {
      previousSales.push(sale);
    }
  }

  const current = summarizeWindow(currentSales);
  const previous = summarizeWindow(previousSales);

  return {
    filteredSales: currentSales,
    ...current,
    changes: {
      revenue: formatChange(current.revenue, previous.revenue),
      orderCount: formatChange(current.orderCount, previous.orderCount),
      itemsSold: formatChange(current.itemsSold, previous.itemsSold),
      avgOrderValue: formatChange(current.avgOrderValue, previous.avgOrderValue),
    },
  };
}
