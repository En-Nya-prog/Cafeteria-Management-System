import React from "react";
import { ArrowUpRight, CheckCircle, Clock, CreditCard, Minus, Plus, RefreshCw, ShoppingCart, Smartphone, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import loginIllustration from "../login-illustration.png";
import { Badge, Button, Card, Divider, EmptyState, IconButton } from "../components/UI.jsx";
import { handleMealImageError } from "../utils/mealHelpers.js";

export const CartView = ({
  cart,
  setActiveTab,
  updateCartQuantity,
  removeFromCart,
  clearCart,
  handleCheckout,
  isProcessingPayment,
}) => {
  const total = cart.reduce((sum, item) => sum + Number(item.meal.price) * item.quantity, 0);

  return (
    <div className="cart-view">
      <div className="cart-header">
        <h1 className="page-title">Your Cart</h1>
        <Badge variant="default" size="lg">
          {cart.length} item{cart.length !== 1 ? "s" : ""}
        </Badge>
      </div>

      {cart.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title="Your cart is empty"
          description="Looks like you haven't added any items yet"
          action={
            <Button onClick={() => setActiveTab("browse")} icon={ArrowUpRight}>
              Browse Menu
            </Button>
          }
        />
      ) : (
        <div className="cart-layout">
          <div className="cart-items-section">
            <Card padding={false}>
              <div className="cart-items-header">
                <h3>Order Items</h3>
                <Button variant="ghost" size="sm" className="text-danger" onClick={clearCart}>
                  Clear All
                </Button>
              </div>
              <div className="cart-items-list">
                {cart.map((item) => (
                  <motion.div
                    key={`${item.meal.id}-${item.pickupDate || ""}-${item.pickupTime || "now"}`}
                    className="cart-item"
                    layout
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                  >
                    <img
                      src={item.meal.image_url || loginIllustration}
                      alt={item.meal.name}
                      className="cart-item-image"
                      onError={handleMealImageError}
                    />
                    <div className="cart-item-details">
                      <h4 className="cart-item-name">{item.meal.name}</h4>
                      <p className="cart-item-meta">
                        ₵{Number(item.meal.price).toFixed(2)} × {item.quantity}
                      </p>
                      {item.pickupTime && (
                        <Badge variant="info" size="xs">
                          <Clock size={10} /> Pickup: {[item.pickupDate, item.pickupTime].filter(Boolean).join(" ")}
                        </Badge>
                      )}
                    </div>
                    <div className="cart-item-actions">
                      <div className="flex items-center gap-2">
                        <IconButton
                          icon={Minus}
                          variant="outline"
                          size="sm"
                          aria-label={`Decrease ${item.meal.name} quantity`}
                          onClick={() => updateCartQuantity(item, -1)}
                        />
                        <span>{item.quantity}</span>
                        <IconButton
                          icon={Plus}
                          variant="outline"
                          size="sm"
                          aria-label={`Increase ${item.meal.name} quantity`}
                          disabled={item.quantity >= Number(item.meal.stock || Infinity)}
                          onClick={() => updateCartQuantity(item, 1)}
                        />
                      </div>
                      <span className="cart-item-total">₵{(Number(item.meal.price) * item.quantity).toFixed(2)}</span>
                      <IconButton
                        icon={Trash2}
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${item.meal.name} from cart`}
                        onClick={() => removeFromCart(item)}
                        className="text-danger"
                      />
                    </div>
                  </motion.div>
                ))}
              </div>
            </Card>
          </div>

          <div className="cart-summary-section">
            <Card className="cart-summary">
              <h3 className="cart-summary-title">Order Summary</h3>

              <div className="cart-summary-rows">
                <div className="cart-summary-row">
                  <span>Subtotal</span>
                  <span>₵{total.toFixed(2)}</span>
                </div>
                <div className="cart-summary-row">
                  <span>Delivery</span>
                  <span className="text-success">Free</span>
                </div>
                <Divider />
                <div className="cart-summary-row cart-summary-total">
                  <span>Total</span>
                  <span>₵{total.toFixed(2)}</span>
                </div>
              </div>

              <Divider label="Payment Method" />

              <div className="payment-method">
                <div className="payment-method-option payment-method-active">
                  <Smartphone size={20} />
                  <div>
                    <span className="payment-method-name">Secure checkout with Paystack</span>
                    <span className="payment-method-desc">Choose Mobile Money or card in the secure checkout popup</span>
                  </div>
                </div>
              </div>

              <Button
                onClick={handleCheckout}
                size="lg"
                className="cart-checkout-btn"
                disabled={isProcessingPayment}
                icon={isProcessingPayment ? RefreshCw : CreditCard}
              >
                {isProcessingPayment ? "Processing..." : `Pay ₵${total.toFixed(2)}`}
              </Button>

              <p className="cart-security-note">
                <CheckCircle size={14} />
                Your payment is secure and encrypted
              </p>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
