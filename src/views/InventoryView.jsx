import React, { useEffect, useState } from "react";
import { CheckCircle, Edit3, Package, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DAILY_MEAL_DAYS, WEEKDAYS } from "../../lib/mealAvailability.js";
import { Role } from "../types.js";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { useAppMessages } from "../AppMessages.jsx";
import loginIllustration from "../login-illustration.png";
import { Badge, Button, Card, EmptyState, IconButton, Input, Select, Skeleton, Textarea } from "../components/UI.jsx";
import { getLowStockThreshold, getMealPrice, getMealStock, handleMealImageError } from "../utils/mealHelpers.js";

const INITIAL_MEAL_FORM = {
  name: "",
  category: "Breakfast Meals",
  price: "",
  stock: "",
  description: "",
  image_url: "",
  available_start: "08:00",
  available_end: "10:30",
  available_days: DAILY_MEAL_DAYS,
  availability_status: "available",
};

export const InventoryView = ({ user, fetchData }) => {
  const { notify, confirmAction } = useAppMessages();
  const [inventory, setInventory] = useState([]);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [editingMeal, setEditingMeal] = useState(null);
  const [submittingMeal, setSubmittingMeal] = useState(false);
  const [deletingMealId, setDeletingMealId] = useState(null);
  const [formData, setFormData] = useState(INITIAL_MEAL_FORM);
  const [notifyBuyers, setNotifyBuyers] = useState(true);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);

  const resetMealForm = () => {
    setIsAdding(false);
    setEditingMeal(null);
    setFormData(INITIAL_MEAL_FORM);
    setNotifyBuyers(true);
    setImageFile(null);
    setImagePreview(null);
  };

  const openAddMealForm = () => {
    setEditingMeal(null);
    setFormData(INITIAL_MEAL_FORM);
    setNotifyBuyers(true);
    setImageFile(null);
    setImagePreview(null);
    setIsAdding(true);
  };

  const loadInventory = async () => {
    if (![Role.ADMIN, Role.SELLER].includes(user?.role)) {
      setInventory([]);
      setLoadingInventory(false);
      return;
    }
    setLoadingInventory(true);
    try {
      const data = await SyncService.getInventory(user?.role);
      setInventory(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error(error);
      setInventory([]);
    } finally {
      setLoadingInventory(false);
    }
  };

  useEffect(() => {
    loadInventory();
  }, [user?.role]);

  useEffect(() => {
    if (editingMeal) {
      setFormData({
        name: editingMeal.name,
        category: editingMeal.category,
        price: editingMeal.price.toString(),
        stock: editingMeal.stock.toString(),
        description: editingMeal.description || "",
        image_url: editingMeal.image_url || "",
        available_start: editingMeal.available_start || "08:00",
        available_end: editingMeal.available_end || "10:30",
        available_days: editingMeal.available_days || DAILY_MEAL_DAYS,
        availability_status: editingMeal.availability_status || "available",
      });
      setNotifyBuyers(false);
      setImagePreview(editingMeal.image_url || null);
      setIsAdding(true);
    }
  }, [editingMeal]);

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setImageFile(file);
      const reader = new FileReader();
      reader.onloadend = () => setImagePreview(reader.result);
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingMeal) return;

    try {
      setSubmittingMeal(true);
      const mealData = new FormData();
      const newId =
        typeof crypto?.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      mealData.append("id", editingMeal ? editingMeal.id : newId);
      Object.entries(formData).forEach(([key, value]) => mealData.append(key, value));
      mealData.append("notify_buyers", String(notifyBuyers));
      if (!mealData.has("available_days")) mealData.append("available_days", DAILY_MEAL_DAYS);
      if (!mealData.get("available_days")) throw new Error("Choose at least one available day.");
      if (imageFile) mealData.append("image", imageFile);

      const result = editingMeal
        ? await SyncService.updateMeal(mealData, user?.role)
        : await SyncService.addMeal(mealData, user?.role);

      resetMealForm();
      await fetchData();
      await loadInventory();
      const notificationSummary = result?.notifications
        ? ` ${result.notifications.inApp} buyers notified in-app; email ${result.notifications.email.sent} sent/${result.notifications.email.failed} failed; SMS ${result.notifications.sms.sent} sent/${result.notifications.sms.failed} failed.`
        : result?.notificationError
          ? ` ${result.notificationError}`
          : "";
      notify(`Meal saved successfully!${notificationSummary}`, "success");
    } catch (error) {
      console.error("Error saving meal:", error);
      notify(error.message || "Failed to save meal.", "error");
    } finally {
      setSubmittingMeal(false);
    }
  };

  const handleDeleteMeal = async (meal) => {
    if (!meal?.id || deletingMealId) return;
    const confirmed = await confirmAction({
      title: "Delete meal?",
      message: `Delete "${meal.name}" from the menu?`,
      label: "Delete meal",
    });
    if (!confirmed) return;

    try {
      setDeletingMealId(meal.id);
      await SyncService.deleteMeal(meal.id, user?.role);
      if (editingMeal?.id === meal.id) resetMealForm();
      await fetchData();
      await loadInventory();
      notify("Meal deleted.", "success");
    } catch (error) {
      console.error("Error deleting meal:", error);
      notify(error.message || "Failed to delete meal.", "error");
    } finally {
      setDeletingMealId(null);
    }
  };

  if (![Role.ADMIN, Role.SELLER].includes(user?.role)) return null;
  const isAdmin = user.role === Role.ADMIN;

  return (
    <div className="inventory-view">
      <div className="inventory-header">
        <div>
          <h1 className="page-title">{isAdmin ? "Inventory Management" : "My Foods"}</h1>
          <p className="page-subtitle">
            {isAdmin ? "Manage all menu items and stock levels" : "Add and manage the foods you offer"}
          </p>
        </div>
        <Button onClick={openAddMealForm} icon={Plus} size="lg">
          Add New Item
        </Button>
      </div>

      {loadingInventory ? (
        <div className="loading-grid">
          {[...Array(8)].map((_, i) => (
            <Card key={i} padding={false}>
              <Skeleton variant="image" height="180px" />
              <div style={{ padding: "1rem" }}>
                <Skeleton variant="text" width="70%" />
                <Skeleton variant="text" width="40%" />
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="inventory-grid">
          {inventory.map((meal) => (
            <Card key={meal.id} className="inventory-card" hover padding={false}>
              <div className="inventory-card-image-wrapper">
                <img
                  src={meal.image_url || loginIllustration}
                  alt={meal.name}
                  className="inventory-card-image"
                  onError={handleMealImageError}
                />
                <div className="inventory-card-overlay">
                  <Badge variant="light" size="xs">
                    {meal.category}
                  </Badge>
                  <Badge variant="light" size="xs">
                    {meal.seller_id ? (meal.seller_id === user?.id ? "My meal" : "Seller meal") : "Administrator meal"}
                  </Badge>
                </div>
              </div>
              <div className="inventory-card-content">
                <div className="inventory-card-header">
                  <h4 className="inventory-card-title">{meal.name}</h4>
                  <span className="inventory-card-price">₵{getMealPrice(meal).toFixed(2)}</span>
                </div>
                {meal.item_code != null && (
                  <Badge variant="light" size="xs">
                    ITEM-{String(meal.item_code).padStart(4, "0")}
                  </Badge>
                )}
                <p className="inventory-card-description">{meal.description || "No description"}</p>
                <div className="inventory-card-footer">
                  <div className="inventory-stock">
                    <Package size={14} />
                    <span className={getMealStock(meal) <= getLowStockThreshold(meal) ? "text-danger" : ""}>
                      {getMealStock(meal)} in stock
                    </span>
                  </div>
                  <div className="inventory-actions">
                    {isAdmin ? (
                      <IconButton
                        icon={Edit3}
                        variant="outline"
                        size="sm"
                        title={`Edit ${meal.name}`}
                        onClick={() => setEditingMeal(meal)}
                      />
                    ) : meal.seller_id === user?.id ? (
                      <Button variant="outline" size="xs" icon={Edit3} onClick={() => setEditingMeal(meal)}>
                        Edit
                      </Button>
                    ) : null}
                    {(isAdmin || meal.seller_id === user?.id) && (
                      <IconButton
                        icon={Trash2}
                        variant="outline"
                        size="sm"
                        className="text-danger"
                        onClick={() => handleDeleteMeal(meal)}
                        disabled={deletingMealId === meal.id}
                      />
                    )}
                  </div>
                </div>
              </div>
            </Card>
          ))}

          {inventory.length === 0 && (
            <div className="inventory-empty">
              <EmptyState
                icon={Package}
                title="No items in inventory"
                description="Start by adding your first menu item"
                action={
                  <Button onClick={openAddMealForm} icon={Plus}>
                    Add Item
                  </Button>
                }
              />
            </div>
          )}
        </div>
      )}

      <AnimatePresence>
        {isAdding && (
          <motion.div
            className="modal-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={resetMealForm}
          >
            <motion.div
              className="modal"
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">{editingMeal ? "Edit Item" : "Add New Item"}</h2>
                  <p className="modal-subtitle">Fill in the details below</p>
                </div>
                <IconButton icon={X} variant="ghost" onClick={resetMealForm} />
              </div>

              <form onSubmit={handleSubmit} className="modal-body">
                <div className="form-grid">
                  <Input
                    label="Item Name"
                    placeholder="e.g. Jollof Rice"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    required
                  />
                  <Select
                    label="Category"
                    options={[
                      { value: "Breakfast Meals", label: "Breakfast Meals" },
                      { value: "Lunch Meals", label: "Lunch Meals" },
                      { value: "Snacks", label: "Snacks" },
                      { value: "Beverages", label: "Beverages" },
                      { value: "Desserts", label: "Desserts" },
                    ]}
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  />
                  <Input
                    label="Price (₵)"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                    required
                  />
                  <Input
                    label="Stock Quantity"
                    type="number"
                    placeholder="0"
                    value={formData.stock}
                    onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                    required
                  />
                </div>

                <label className="input-label" htmlFor="meal-availability">
                  Meal availability
                </label>
                <select
                  id="meal-availability"
                  className="form-input"
                  value={formData.availability_status}
                  onChange={(e) => setFormData({ ...formData, availability_status: e.target.value })}
                >
                  <option value="available">Available</option>
                  <option value="unavailable">Temporarily unavailable</option>
                  <option value="sold_out">Sold out</option>
                </select>

                <Textarea
                  label="Description"
                  placeholder="Describe the item..."
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                />

                <div className="form-grid">
                  <Input
                    label="Available From"
                    type="time"
                    value={formData.available_start}
                    onChange={(e) => setFormData({ ...formData, available_start: e.target.value })}
                  />
                  <Input
                    label="Available Until"
                    type="time"
                    value={formData.available_end}
                    onChange={(e) => setFormData({ ...formData, available_end: e.target.value })}
                  />
                </div>

                <fieldset className="meal-weekdays">
                  <legend className="input-label">Available on (Ghana time)</legend>
                  <button
                    type="button"
                    className="category-pill"
                    onClick={() =>
                      setFormData((previous) => ({
                        ...previous,
                        available_days:
                          (previous.available_days ?? DAILY_MEAL_DAYS) === DAILY_MEAL_DAYS ? "" : DAILY_MEAL_DAYS,
                      }))
                    }
                  >
                    {(formData.available_days ?? DAILY_MEAL_DAYS) === DAILY_MEAL_DAYS
                      ? "Clear days"
                      : "Select all days"}
                  </button>
                  <div className="meal-weekday-options">
                    {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                      <label key={day}>
                        <input
                          type="checkbox"
                          checked={(formData.available_days ?? DAILY_MEAL_DAYS).split(",").includes(String(day))}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setFormData((previous) => {
                              const days = (previous.available_days ?? DAILY_MEAL_DAYS).split(",").filter(Boolean);
                              const selection = checked
                                ? [...days, String(day)]
                                : days.filter((value) => value !== String(day));
                              return { ...previous, available_days: selection.sort().join(",") };
                            });
                          }}
                        />
                        {WEEKDAYS[day]}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="image-upload-section">
                  <label className="input-label">Item Image</label>
                  <div className="image-upload-options">
                    <Input
                      placeholder="Enter image URL"
                      value={formData.image_url}
                      onChange={(e) => {
                        setFormData({ ...formData, image_url: e.target.value });
                        setImagePreview(e.target.value);
                        setImageFile(null);
                      }}
                    />
                    <span className="image-upload-divider">or</span>
                    <label className="file-upload-btn">
                      <Upload size={18} />
                      Upload Image
                      <input type="file" accept="image/*" onChange={handleImageChange} hidden />
                    </label>
                  </div>
                  {imagePreview && (
                    <div className="image-preview">
                      <img src={imagePreview} alt="Preview" />
                      <IconButton
                        icon={X}
                        variant="dark"
                        size="sm"
                        className="image-preview-remove"
                        onClick={() => {
                          setImagePreview(null);
                          setImageFile(null);
                          setFormData({ ...formData, image_url: "" });
                        }}
                      />
                    </div>
                  )}
                </div>

                <label className="input-label" style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <input
                    type="checkbox"
                    checked={notifyBuyers}
                    onChange={(event) => setNotifyBuyers(event.target.checked)}
                  />
                  Notify buyers about this {editingMeal ? "meal update" : "new meal"}
                </label>

                <div className="modal-footer">
                  <Button type="button" variant="outline" onClick={resetMealForm}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submittingMeal} icon={submittingMeal ? RefreshCw : CheckCircle}>
                    {submittingMeal ? "Saving..." : editingMeal ? "Update Item" : "Add Item"}
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
