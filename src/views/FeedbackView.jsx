import React, { useState } from "react";
import { MessageSquare, Star } from "lucide-react";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { useAppMessages } from "../AppMessages.jsx";
import { Avatar, Badge, Button, Card, EmptyState, Select, Textarea } from "../components/UI.jsx";

export const FeedbackView = ({ feedbacks, meals, user, fetchData, feedbackError }) => {
  const { notify } = useAppMessages();
  const [comment, setComment] = useState("");
  const [rating, setRating] = useState(5);
  const [mealId, setMealId] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!comment || !mealId) return;

    const feedback = {
      id:
        typeof crypto?.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      customer_name: user.name,
      meal_id: mealId,
      comment,
      rating,
      timestamp: new Date().toISOString(),
    };

    try {
      await SyncService.submitFeedback(feedback);
      setComment("");
      setMealId("");
      setRating(5);
      fetchData();
      notify("Thank you for your feedback!", "success");
    } catch (error) {
      notify(error.message || "Unable to submit feedback.", "error");
    }
  };

  return (
    <div className="feedback-view">
      <div className="feedback-header">
        <div>
          <h1 className="page-title">Customer Feedback</h1>
          <p className="page-subtitle">Share your experience and read what others say</p>
        </div>
      </div>

      <div className="feedback-layout">
        <div className="feedback-form-section">
          <Card className="feedback-form-card">
            <h3 className="feedback-form-title">
              <MessageSquare size={20} />
              Share Your Feedback
            </h3>
            <form onSubmit={handleSubmit} className="feedback-form">
              <Select
                label="Select Meal"
                options={[
                  { value: "", label: "Choose a meal..." },
                  ...meals.map((m) => ({ value: m.id, label: m.name })),
                ]}
                value={mealId}
                onChange={(e) => setMealId(e.target.value)}
                required
              />

              <div className="rating-input">
                <label className="input-label">Your Rating</label>
                <div className="rating-stars">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      className={`rating-star ${rating >= star ? "rating-star-active" : ""}`}
                    >
                      <Star size={24} fill={rating >= star ? "currentColor" : "none"} />
                    </button>
                  ))}
                </div>
              </div>

              <Textarea
                label="Your Comment"
                placeholder="Tell us about your experience..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={4}
                required
              />

              <Button type="submit" size="lg" icon={MessageSquare}>
                Submit Feedback
              </Button>
            </form>
          </Card>
        </div>

        <div className="feedback-list-section">
          <h3 className="feedback-list-title">Recent Reviews</h3>
          <div className="feedback-list">
            {feedbacks.map((f) => (
              <Card key={f.id} className="feedback-item" hover>
                <div className="feedback-item-header">
                  <div className="feedback-author">
                    <Avatar name={f.customer_name} size="md" />
                    <div className="feedback-author-info">
                      <span className="feedback-author-name">{f.customer_name}</span>
                      <span className="feedback-date">{new Date(f.timestamp).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <div className="feedback-rating">
                    {[...Array(5)].map((_, i) => (
                      <Star
                        key={i}
                        size={14}
                        fill={i < f.rating ? "#facc15" : "none"}
                        color={i < f.rating ? "#facc15" : "#e5e7eb"}
                      />
                    ))}
                  </div>
                </div>
                <Badge variant="info" size="sm" className="feedback-meal-badge">
                  {meals.find((m) => m.id === f.meal_id)?.name || "Unknown"}
                </Badge>
                <p className="feedback-comment">"{f.comment}"</p>
              </Card>
            ))}

            {feedbacks.length === 0 && (
              <EmptyState
                icon={MessageSquare}
                title={feedbackError ? "Feedback could not be loaded" : "No feedback yet"}
                description={feedbackError || "Be the first to share your experience!"}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
