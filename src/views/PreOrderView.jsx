import React from "react";
import { CheckCircle, Clock } from "lucide-react";
import { ghanaDate, ghanaTime, mealAvailability, nextMealDate } from "../../lib/mealAvailability.js";
import loginIllustration from "../login-illustration.png";
import { Badge, Button, Card, EmptyState } from "../components/UI.jsx";
import { handleMealImageError } from "../utils/mealHelpers.js";

export const PreOrderView = ({ meals, handlePreOrder, setActiveTab, now }) => {
  const preOrderMeals = meals.filter(
    (meal) =>
      mealAvailability(meal, ghanaTime(now), ghanaDate(now)) === "closed" &&
      nextMealDate(meal, meal.available_start, now)
  );

  return (
    <div className="preorder-view">
      <div className="preorder-header">
        <div>
          <h1 className="page-title">Pre-Order Menu</h1>
          <p className="page-subtitle">Order ahead for meals that are coming soon</p>
        </div>
        <div className="preorder-stats">
          <Badge variant="info" size="lg">
            <Clock size={14} />
            {preOrderMeals.length} items available for pre-order
          </Badge>
        </div>
      </div>

      <div className="meal-grid">
        {preOrderMeals.map((meal) => (
          <Card key={meal.id} className="meal-card" hover padding={false}>
            <div className="meal-card-image-wrapper">
              <img
                src={meal.image_url || loginIllustration}
                alt={meal.name}
                className="meal-card-image"
                onError={handleMealImageError}
              />
              <div className="meal-card-overlay">
                <Badge variant="light" size="xs" className="meal-card-category">
                  {meal.category}
                </Badge>
                <div className="meal-card-time-badge">
                  <Clock size={12} />
                  <span>
                    {meal.available_start} - {meal.available_end}
                  </span>
                </div>
              </div>
            </div>

            <div className="meal-card-content">
              <h3 className="meal-card-title">{meal.name}</h3>
              <p className="meal-card-description">{meal.description}</p>

              <div className="meal-card-footer">
                <div className="meal-card-price">
                  <span className="meal-card-currency">₵</span>
                  <span className="meal-card-amount">{Number(meal.price).toFixed(2)}</span>
                </div>
                <Button onClick={() => handlePreOrder(meal)} size="sm" icon={Clock}>
                  Pre-Order
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {preOrderMeals.length === 0 && (
        <EmptyState
          icon={CheckCircle}
          title="All meals are available!"
          description="Every item on our menu is currently available for immediate purchase"
          action={
            <Button variant="primary" onClick={() => setActiveTab("browse")}>
              Browse Menu
            </Button>
          }
        />
      )}
    </div>
  );
};
