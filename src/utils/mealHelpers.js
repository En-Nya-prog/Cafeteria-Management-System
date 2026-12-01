import { Coffee, Sparkles, Sun, Utensils } from "lucide-react";
import loginIllustration from "../login-illustration.png";
export { computeSalesSummary } from "../../lib/salesAnalytics.js";

export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

export const CATEGORY_ICONS = {
  "Breakfast Meals": Sun,
  "Lunch Meals": Utensils,
  Snacks: Coffee,
  Beverages: Coffee,
  Desserts: Sparkles,
};

export const getMealStock = (meal) => Number(meal?.stock ?? meal?.quantity ?? 0);
export const getMealPrice = (meal) => Number(meal?.price ?? 0);
export const getLowStockThreshold = (meal) => {
  const threshold = Number(meal?.lowStockThreshold ?? meal?.minimum_threshold ?? DEFAULT_LOW_STOCK_THRESHOLD);
  return Number.isFinite(threshold) ? threshold : DEFAULT_LOW_STOCK_THRESHOLD;
};

export const handleMealImageError = (event) => {
  const image = event.currentTarget;
  image.onerror = null;
  image.src = loginIllustration;
};
