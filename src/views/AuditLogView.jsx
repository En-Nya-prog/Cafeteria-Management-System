import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { Button, Card } from "../components/UI.jsx";

export const AuditLogView = () => {
  const [events, setEvents] = useState([]);
  const [next, setNext] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const loadEvents = async (before) => {
    setLoading(true);
    setError("");
    try {
      const page = await SyncService.getAuditLog(before);
      setEvents((previous) => (before ? [...previous, ...page.events] : page.events));
      setNext(page.next);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const resources = { meals: "Meal", users: "Staff account", payments: "Payment", staff_mfa: "Staff authenticator" };
  const actions = { INSERT: "Created", UPDATE: "Updated", DELETE: "Deleted" };
  const details = (event) => {
    const { previous_price, current_price, previous_status, current_status, previous_role, current_role, password_changed } =
      event.details;
    if (event.resource === "meals")
      return [previous_price, current_price]
        .filter((value) => value != null)
        .map((value) => `GH₵${Number(value).toFixed(2)}`)
        .join(" → ");
    if (event.resource === "payments") return [previous_status, current_status].filter(Boolean).join(" → ");
    if (event.resource === "users") {
      if (password_changed) return "Password changed";
      return previous_role === current_role ? current_role : [previous_role, current_role].filter(Boolean).join(" → ");
    }
    return event.action === "INSERT" ? "Authenticator enrolled" : "Authenticator removed";
  };

  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <div>
          <h1 className="page-title">Audit Log</h1>
          <p className="page-subtitle">Review recorded changes to meals, staff accounts, and payments.</p>
        </div>
        <Button variant="outline" icon={RefreshCw} disabled={loading} onClick={() => loadEvents()}>
          Refresh
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      <Card className="table-card">
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time (Ghana)</th>
                <th>Actor</th>
                <th>Record</th>
                <th>Action</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td>{new Date(event.recorded_at).toLocaleString("en-GH", { timeZone: "Africa/Accra" })}</td>
                  <td>{event.actor_name || event.actor_id || "System"}</td>
                  <td>
                    {resources[event.resource]} <span className="audit-record-id">{event.resource_id}</span>
                  </td>
                  <td>{actions[event.action]}</td>
                  <td>{details(event) || "—"}</td>
                </tr>
              ))}
              {!events.length && (
                <tr>
                  <td colSpan="5">
                    {loading ? "Loading audit log…" : error ? "Audit log unavailable." : "No events recorded yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {next && (
          <Button className="audit-load-more" variant="outline" disabled={loading} onClick={() => loadEvents(next)}>
            {loading ? "Loading…" : "Load more"}
          </Button>
        )}
      </Card>
    </div>
  );
};
