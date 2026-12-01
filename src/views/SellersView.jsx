import React, { useEffect, useState } from "react";
import { CheckCircle, Edit3, RefreshCw, Search, Trash2, Users } from "lucide-react";
import { SyncService } from "../services/SyncServiceRuntime.js";
import { useAppMessages } from "../AppMessages.jsx";
import { Button, Card, Input } from "../components/UI.jsx";

export const SellersView = () => {
  const { confirmAction } = useAppMessages();
  const [formData, setFormData] = useState({ name: "", email: "", password: "" });
  const [sellers, setSellers] = useState([]);
  const [search, setSearch] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editingSeller, setEditingSeller] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "", password: "" });
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [deletingSellerId, setDeletingSellerId] = useState(null);

  const loadSellers = async () => {
    setIsLoading(true);
    setError("");
    try {
      const data = await SyncService.getSellers();
      setSellers(data);
    } catch (err) {
      setError(err.message || "Unable to load registered sellers.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSellers();
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setMessage("");
    setError("");

    try {
      const seller = await SyncService.createSeller(formData);
      setFormData({ name: "", email: "", password: "" });
      setMessage(`Seller account created for ${seller.name} (${seller.email}). Share the temporary password securely.`);
      await loadSellers();
    } catch (err) {
      setError(err.message || "Unable to create seller account.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const beginEdit = (seller) => {
    setEditingSeller(seller);
    setEditForm({ name: seller.name || "", email: seller.email || "", phone: seller.phone || "", password: "" });
    setMessage("");
    setError("");
  };

  const handleEditSubmit = async (event) => {
    event.preventDefault();
    if (!editingSeller || isSavingEdit) return;
    setIsSavingEdit(true);
    setMessage("");
    setError("");
    try {
      const updatedSeller = await SyncService.updateSeller(editingSeller.id, editForm);
      setEditingSeller(null);
      setMessage(`Seller account updated for ${updatedSeller.name}.`);
      await loadSellers();
    } catch (err) {
      setError(err.message || "Unable to update seller account.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDelete = async (seller) => {
    if (!seller?.id || deletingSellerId) return;
    const confirmed = await confirmAction({
      title: "Delete seller account?",
      message: `Delete the account for ${seller.name}? Their meals will remain in shared inventory.`,
      label: "Delete seller",
    });
    if (!confirmed) return;
    setDeletingSellerId(seller.id);
    setMessage("");
    setError("");
    try {
      await SyncService.deleteSeller(seller.id);
      if (editingSeller?.id === seller.id) setEditingSeller(null);
      setMessage(`Seller account for ${seller.name} was deleted.`);
      await loadSellers();
    } catch (err) {
      setError(err.message || "Unable to delete seller account.");
    } finally {
      setDeletingSellerId(null);
    }
  };

  const filteredSellers = sellers.filter((seller) => {
    const query = search.toLowerCase();
    return (
      seller.name?.toLowerCase().includes(query) ||
      seller.email?.toLowerCase().includes(query) ||
      seller.phone?.toLowerCase().includes(query)
    );
  });

  return (
    <div className="seller-management-view">
      <div className="inventory-header">
        <div>
          <h1 className="page-title">Seller Accounts</h1>
          <p className="page-subtitle">Create and manage cafeteria seller accounts</p>
        </div>
      </div>

      <Card className="feedback-form-card seller-form-card">
        <form onSubmit={handleSubmit} className="feedback-form">
          <h3>Create New Seller</h3>

          <div className="form-grid">
            <Input
              label="Seller Name"
              name="name"
              autoComplete="name"
              maxLength={120}
              value={formData.name}
              onChange={(event) => setFormData({ ...formData, name: event.target.value })}
              required
            />

            <Input
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              value={formData.email}
              onChange={(event) => setFormData({ ...formData, email: event.target.value })}
              required
            />

            <Input
              label="Temporary Password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              value={formData.password}
              onChange={(event) => setFormData({ ...formData, password: event.target.value })}
              required
            />
          </div>

          <p className="page-subtitle">Use at least 10 characters. Share the temporary password with the seller privately.</p>

          {message && (
            <p role="status" aria-live="polite">
              {message}
            </p>
          )}

          {error && (
            <p role="alert" style={{ color: "red" }}>
              {error}
            </p>
          )}

          <Button type="submit" disabled={isSubmitting} icon={Users}>
            {isSubmitting ? "Creating account..." : "Create Seller Account"}
          </Button>
        </form>
      </Card>

      {editingSeller && (
        <Card className="feedback-form-card seller-form-card">
          <form onSubmit={handleEditSubmit} className="feedback-form">
            <h3>Edit Seller: {editingSeller.name}</h3>
            <div className="form-grid">
              <Input
                label="Seller Name"
                value={editForm.name}
                maxLength={120}
                onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                required
              />
              <Input
                label="Email"
                type="email"
                value={editForm.email}
                maxLength={254}
                onChange={(event) => setEditForm({ ...editForm, email: event.target.value })}
                required
              />
              <Input
                label="Phone Number"
                type="tel"
                value={editForm.phone}
                maxLength={40}
                onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })}
              />
              <Input
                label="Reset Password (optional)"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                value={editForm.password}
                onChange={(event) => setEditForm({ ...editForm, password: event.target.value })}
              />
            </div>
            <div className="form-actions">
              <Button type="submit" disabled={isSavingEdit} icon={CheckCircle}>
                {isSavingEdit ? "Saving..." : "Save Changes"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditingSeller(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="table-card">
        <div className="table-header">
          <div>
            <h3 className="table-title">Registered Sellers</h3>
            <p className="page-subtitle">
              {sellers.length} seller account{sellers.length !== 1 ? "s" : ""} registered
            </p>
          </div>

          <Button variant="outline" size="sm" icon={RefreshCw} onClick={loadSellers} disabled={isLoading}>
            Refresh
          </Button>
        </div>

        <div className="search-container">
          <Search className="search-icon" size={20} />
          <input
            type="text"
            placeholder="Search sellers by name, email or phone..."
            className="search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        {error && (
          <p role="alert" style={{ color: "red", padding: "12px" }}>
            {error}
          </p>
        )}

        {isLoading ? (
          <div className="table-empty">Loading registered sellers...</div>
        ) : filteredSellers.length === 0 ? (
          <div className="table-empty">
            {sellers.length === 0 ? "No seller accounts have been registered yet." : "No sellers match your search."}
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Seller Name</th>
                  <th>Email Address</th>
                  <th>Phone Number</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredSellers.map((seller) => (
                  <tr key={seller.id}>
                    <td>{seller.name}</td>
                    <td>{seller.email}</td>
                    <td>{seller.phone || "Not provided"}</td>
                    <td>
                      <div className="table-actions">
                        <Button variant="outline" size="xs" icon={Edit3} onClick={() => beginEdit(seller)}>
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          icon={Trash2}
                          className="text-danger"
                          disabled={deletingSellerId === seller.id}
                          onClick={() => handleDelete(seller)}
                        >
                          {deletingSellerId === seller.id ? "Deleting..." : "Delete"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
