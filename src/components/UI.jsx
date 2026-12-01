import React, { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Bell } from "lucide-react";
import { motion } from "motion/react";
import { Role } from "../types.js";
import { getLowStockThreshold, getMealStock } from "../utils/mealHelpers.js";

export const Button = ({
  children,
  onClick,
  variant = "primary",
  size = "md",
  className = "",
  disabled = false,
  type = "button",
  icon: Icon,
}) => {
  const sizeClasses = {
    xs: "btn-xs",
    sm: "btn-sm",
    md: "btn-md",
    lg: "btn-lg",
    xl: "btn-xl",
  };

  return (
    <button
      type={type}
      onClick={onClick}
      className={`btn btn-${variant} ${sizeClasses[size]} ${className}`}
      disabled={disabled}
    >
      {Icon && <Icon size={size === "xs" ? 14 : size === "sm" ? 16 : 18} />}
      {children}
    </button>
  );
};

export const Card = ({ children, className = "", hover = false, padding = true, ...props }) => (
  <div className={`card ${hover ? "card-hover" : ""} ${padding ? "card-padding" : ""} ${className}`} {...props}>
    {children}
  </div>
);

export const Badge = ({ children, variant = "default", size = "sm", dot = false, className = "" }) => (
  <span className={`badge badge-${variant} badge-${size} ${className}`}>
    {dot && <span className="badge-dot" />}
    {children}
  </span>
);

export const Avatar = ({ name, src, size = "md", status }) => {
  const initials =
    name
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase() || "?";
  const sizeClasses = { sm: "avatar-sm", md: "avatar-md", lg: "avatar-lg", xl: "avatar-xl" };

  return (
    <div className={`avatar ${sizeClasses[size]}`}>
      {src ? <img src={src} alt={name} className="avatar-image" /> : <span className="avatar-initials">{initials}</span>}
      {status && <span className={`avatar-status avatar-status-${status}`} />}
    </div>
  );
};

export const Input = ({ label, icon: Icon, error, className = "", ...props }) => (
  <div className={`input-group ${className}`}>
    {label && <label className="input-label">{label}</label>}
    <div className="input-wrapper">
      {Icon && <Icon className="input-icon" size={18} />}
      <input className={`input ${Icon ? "input-with-icon" : ""} ${error ? "input-error" : ""}`} {...props} />
    </div>
    {error && <span className="input-error-text">{error}</span>}
  </div>
);

export const Select = ({ label, options, className = "", ...props }) => (
  <div className={`input-group ${className}`}>
    {label && <label className="input-label">{label}</label>}
    <select className="select" {...props}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  </div>
);

export const Textarea = ({ label, className = "", ...props }) => (
  <div className={`input-group ${className}`}>
    {label && <label className="input-label">{label}</label>}
    <textarea className="textarea" {...props} />
  </div>
);

export const IconButton = ({
  icon: Icon,
  onClick,
  variant = "ghost",
  size = "md",
  className = "",
  badge,
  type = "button",
  ...props
}) => (
  <button
    type={type}
    className={`icon-btn icon-btn-${variant} icon-btn-${size} ${className}`}
    onClick={onClick}
    {...props}
  >
    <Icon size={size === "sm" ? 16 : size === "lg" ? 24 : 20} />
    {badge && <span className="icon-btn-badge">{badge}</span>}
  </button>
);

export const Skeleton = ({ variant = "text", width, height }) => (
  <div className={`skeleton skeleton-${variant}`} style={{ width, height }} />
);

export const EmptyState = ({ icon: Icon, title, description, action }) => (
  <div className="empty-state">
    <div className="empty-state-icon">
      <Icon size={48} />
    </div>
    <h3 className="empty-state-title">{title}</h3>
    <p className="empty-state-description">{description}</p>
    {action}
  </div>
);

export const StatCard = ({ title, value, change, changeType, icon: Icon, variant = "default" }) => (
  <Card className={`stat-card stat-card-${variant}`} hover>
    <div className="stat-card-header">
      <span className="stat-card-title">{title}</span>
      <div className={`stat-card-icon stat-card-icon-${variant}`}>
        <Icon size={20} />
      </div>
    </div>
    <div className="stat-card-value">{value}</div>
    {change && (
      <div className={`stat-card-change stat-card-change-${changeType}`}>
        {changeType === "up" ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
        <span>{change}</span>
        <span className="stat-card-change-label">vs previous period</span>
      </div>
    )}
  </Card>
);

export const TabButton = ({ active, children, onClick, count }) => (
  <button type="button" className={`tab-btn ${active ? "tab-btn-active" : ""}`} onClick={onClick}>
    {children}
    {count !== undefined && <span className="tab-btn-count">{count}</span>}
  </button>
);

export const Divider = ({ label }) => (
  <div className="divider">{label && <span className="divider-label">{label}</span>}</div>
);

export const LowStockAlert = ({ user, meals, onViewAll }) => {
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (user?.role !== Role.ADMIN && user?.role !== Role.SELLER) {
      setItems([]);
      return;
    }

    const fallbackItems = Array.isArray(meals)
      ? meals.filter((meal) => getMealStock(meal) <= getLowStockThreshold(meal))
      : [];

    setItems(fallbackItems);
  }, [meals, user?.role]);

  if (!items.length) return null;

  return (
    <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="alert alert-warning">
      <div className="alert-icon">
        <Bell size={20} />
      </div>
      <div className="alert-content">
        <h4 className="alert-title">Low Stock Alert</h4>
        <p className="alert-description">
          {items.length} item{items.length > 1 ? "s" : ""} running low on stock
        </p>
        <div className="alert-items">
          {items.slice(0, 3).map((item) => (
            <Badge key={item.id} variant="warning" size="sm">
              {item.name}: {getMealStock(item)} left
            </Badge>
          ))}
          {items.length > 3 && (
            <Badge variant="default" size="sm">
              +{items.length - 3} more
            </Badge>
          )}
        </div>
      </div>
      {onViewAll && (
        <Button variant="ghost" size="sm" onClick={onViewAll}>
          View All
        </Button>
      )}
    </motion.div>
  );
};
