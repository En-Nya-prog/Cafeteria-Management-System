import assert from "node:assert/strict";
import test from "node:test";
import { computeSalesSummary } from "../lib/salesAnalytics.js";

test("computeSalesSummary calculates Ghana-time daily totals and period-over-period change", () => {
  const now = new Date("2026-12-01T14:00:00Z");
  const sales = [
    { id: "1", total_price: 60, quantity: 3, timestamp: "2026-12-01T08:00:00Z" },
    { id: "2", total_price: 90, quantity: 3, timestamp: "2026-12-01T12:00:00Z" },
    { id: "3", total_price: 100, quantity: 4, timestamp: "2026-11-30T15:00:00Z" },
    { id: "4", total_price: 50, quantity: 2, timestamp: "2026-11-20T15:00:00Z" },
  ];

  const daily = computeSalesSummary(sales, "daily", now);
  assert.equal(daily.filteredSales.length, 2);
  assert.equal(daily.revenue, 150);
  assert.equal(daily.itemsSold, 6);
  assert.equal(daily.orderCount, 2);
  assert.equal(daily.avgOrderValue, 75);
  assert.deepEqual(daily.changes.revenue, { change: "+50.0%", changeType: "up" });
  assert.deepEqual(daily.changes.orderCount, { change: "+100.0%", changeType: "up" });
  assert.deepEqual(daily.changes.avgOrderValue, { change: "-25.0%", changeType: "down" });

  const weekly = computeSalesSummary(sales, "weekly", now);
  assert.equal(weekly.filteredSales.length, 3);
  assert.equal(weekly.revenue, 250);
  assert.deepEqual(weekly.changes.revenue, { change: "+400.0%", changeType: "up" });
});

test("computeSalesSummary handles empty sales without NaN or fake percentages", () => {
  const summary = computeSalesSummary([], "daily", new Date("2026-12-01T14:00:00Z"));
  assert.equal(summary.revenue, 0);
  assert.equal(summary.orderCount, 0);
  assert.equal(summary.avgOrderValue, 0);
  assert.deepEqual(summary.changes.revenue, { change: null, changeType: null });
});
