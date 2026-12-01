import React, { useState } from "react";
import { CheckCircle, Clock, Plus, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { WEEKDAYS, ghanaDate, ghanaTime, mealAvailability, minutesUntil, nextMealDate } from "../../lib/mealAvailability.js";
import loginIllustration from "../login-illustration.png";
import { Badge, Button, Card, EmptyState, Skeleton } from "../components/UI.jsx";
import { CATEGORY_ICONS, handleMealImageError } from "../utils/mealHelpers.js";

export const BrowseView = ({ meals, mealsLoading, cart, addToCart, handlePreOrder, now }) => {
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [availableOnly, setAvailableOnly] = useState(false);
  const currentTime = ghanaTime(now);
  const currentDate = ghanaDate(now);
  const isMealAvailable = (meal) => mealAvailability(meal, currentTime, currentDate) === "available";

  const filteredMeals = meals.filter((m) => {
    const matchesSearch = m.name.toLowerCase().includes(search.toLowerCase());
    const matchesCat = selectedCategory === "All" || m.category === selectedCategory;
    return matchesSearch && matchesCat && (!availableOnly || isMealAvailable(m));
  });

  const categories = ["All", "Breakfast Meals", "Lunch Meals", "Snacks", "Beverages", "Desserts"];

  return (
    <div className="browse-view">
      <div className="browse-header">
        <div className="browse-header-content">
          <div>
            <h1 className="page-title">Discover Delicious Meals</h1>
            <p className="page-subtitle">Fresh, tasty, and ready to order</p>
          </div>
          <div className="browse-header-stats">
            <div className="browse-stat">
              <span className="browse-stat-value">{meals.length}</span>
              <span className="browse-stat-label">Total Items</span>
            </div>
            <div className="browse-stat">
              <span className="browse-stat-value">{meals.filter((m) => isMealAvailable(m)).length}</span>
              <span className="browse-stat-label">Available Now</span>
            </div>
          </div>
        </div>
      </div>

      <div className="browse-toolbar">
        <div className="search-container">
          <Search className="search-icon" size={20} />
          <input
            type="text"
            placeholder="Search for meals..."
            className="search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="search-clear" onClick={() => setSearch("")} aria-label="Clear search">
              <X size={16} />
            </button>
          )}
        </div>

        <div className="filter-bar">
          <div className="category-pills">
            <button
              type="button"
              aria-pressed={availableOnly}
              onClick={() => setAvailableOnly(!availableOnly)}
              className={`category-pill ${availableOnly ? "category-pill-active" : ""}`}
            >
              Available now
            </button>
            {categories.map((cat) => (
              <button
                type="button"
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`category-pill ${selectedCategory === cat ? "category-pill-active" : ""}`}
              >
                {cat !== "All" && CATEGORY_ICONS[cat] && (
                  <span className="category-pill-icon">{React.createElement(CATEGORY_ICONS[cat], { size: 14 })}</span>
                )}
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {mealsLoading ? (
        <div className="meal-grid">
          {[...Array(6)].map((_, index) => (
            <Card key={index} padding={false}>
              <Skeleton variant="image" height="180px" />
              <div style={{ padding: "1rem" }}>
                <Skeleton variant="text" width="70%" />
                <Skeleton variant="text" width="45%" />
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="meal-grid">
          <AnimatePresence mode="popLayout">
            {filteredMeals.map((meal, index) => {
              const availability = mealAvailability(meal, currentTime, currentDate);
              const available = availability === "available";
              const minutesLeft = minutesUntil(currentTime, meal.available_end);
              const nextDate = availability === "closed" ? nextMealDate(meal, meal.available_start, now) : null;
              const nextDay = nextDate && WEEKDAYS[new Date(`${nextDate}T00:00:00Z`).getUTCDay()];
              const unavailableLabel = {
                "sold-out": "Sold out",
                closed: nextDay
                  ? `Opens ${nextDate === currentDate ? "today" : nextDay} at ${meal.available_start}`
                  : "Ordering hours unavailable",
                unavailable: "Unavailable",
              }[availability];
              const isInCart = cart.some((item) => item.meal.id === meal.id);
              const cartItem = cart.find((item) => item.meal.id === meal.id);

              return (
                <motion.div
                  key={meal.id}
                  layout
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.2, delay: index * 0.02 }}
                >
                  <Card
                    className={`meal-card ${isInCart ? "meal-card-selected" : ""} ${!available ? "meal-card-unavailable" : ""}`}
                    hover
                    padding={false}
                  >
                    <div className="meal-card-image-wrapper" onClick={() => available && addToCart(meal)}>
                      <img
                        src={meal.image_url || loginIllustration}
                        alt={meal.name}
                        className="meal-card-image"
                        onError={handleMealImageError}
                      />

                      <div className="meal-card-overlay">
                        {isInCart && (
                          <div className="meal-card-cart-badge">
                            <CheckCircle size={16} />
                            <span>{cartItem?.quantity || 1}</span>
                          </div>
                        )}

                        <Badge variant="light" size="xs" className="meal-card-category">
                          {meal.category}
                        </Badge>

                        {available && minutesLeft !== null && (
                          <div className="meal-card-countdown">
                            <Clock size={12} />
                            <span>
                              {minutesLeft === 0
                                ? "Closes this minute"
                                : `${Math.floor(minutesLeft / 60)}h ${minutesLeft % 60}m left`}
                            </span>
                          </div>
                        )}

                        {!available && (
                          <div className="meal-card-unavailable-overlay">
                            <Badge variant="dark" size="md">
                              {unavailableLabel}
                            </Badge>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="meal-card-content">
                      <div className="meal-card-header">
                        <h3 className="meal-card-title">{meal.name}</h3>
                      </div>

                      <p className="meal-card-description">{meal.description}</p>

                      <div className="meal-card-footer">
                        <div className="meal-card-price">
                          <span className="meal-card-currency">₵</span>
                          <span className="meal-card-amount">{Number(meal.price).toFixed(2)}</span>
                        </div>

                        {available ? (
                          <Button
                            onClick={() => addToCart(meal)}
                            size="sm"
                            icon={Plus}
                            disabled={meal.stock <= 0}
                          >
                            Add
                          </Button>
                        ) : nextDate ? (
                          <Button onClick={() => handlePreOrder(meal)} variant="outline" size="sm" icon={Clock}>
                            Pre-order
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {!mealsLoading && filteredMeals.length === 0 && (
        <EmptyState
          icon={Search}
          title="No meals found"
          description="Try adjusting your search or filter to find what you're looking for"
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                setSelectedCategory("All");
                setAvailableOnly(false);
              }}
            >
              Clear Filters
            </Button>
          }
        />
      )}
    </div>
  );
};
