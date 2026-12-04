import React, { useEffect, useState } from "react";
import { Sparkles, Utensils } from "lucide-react";
import { SyncService } from "../services/SyncServiceRuntime.js";
import loginIllustration from "../login-illustration.png";
import googleLogo from "../google-logo.png";
import { Button, Input } from "../components/UI.jsx";

export const AuthView = ({ handleLogin, handleRegister, handleGoogleLink }) => {
  const [mode, setMode] = useState("login");
  const [passwordRegistration, setPasswordRegistration] = useState(false);
  const [mfa, setMfa] = useState(null);
  const [mfaCode, setMfaCode] = useState("");
  const [canLinkGoogle, setCanLinkGoogle] = useState(
    () => ["existing", "link_email_mismatch"].includes(new URLSearchParams(window.location.search).get("google_signin"))
  );
  const [formData, setFormData] = useState({ name: "", email: "", password: "", confirmPassword: "" });
  const [error, setError] = useState(() => {
    const result = new URLSearchParams(window.location.search).get("google_signin");
    if (result === "unavailable") return "Google sign-in is not configured yet.";
    if (result === "existing") return "An account already uses this email. Enter its password, then link it to Google.";
    if (result === "link_email_mismatch") return "Choose the same Google account that uses this cafeteria account's email.";
    if (result === "google_already_linked") return "That Google account is already linked to another cafeteria account. Contact the administrator.";
    if (result === "failed") return "Google sign-in did not complete. Please try again.";
    return "";
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("google_signin")) {
      url.searchParams.delete("google_signin");
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);

  useEffect(() => {
    let active = true;
    SyncService.authOptions()
      .then((options) => {
        if (active) setPasswordRegistration(options.passwordRegistration);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const changeMode = (next) => {
    setMode(next);
    setMfa(null);
    setMfaCode("");
    setCanLinkGoogle(false);
    setError("");
    setFormData((previous) => ({ ...previous, password: "", confirmPassword: "" }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setCanLinkGoogle(false);
    setIsSubmitting(true);

    try {
      if (mode === "register") {
        if (!formData.name || !formData.email || !formData.password) {
          throw new Error("Please fill in your name, email, and password.");
        }
        if (formData.password.length < 10) {
          throw new Error("Password must be at least 10 characters long.");
        }
        if (formData.password !== formData.confirmPassword) {
          throw new Error("Passwords do not match.");
        }

        await handleRegister({
          name: formData.name,
          email: formData.email,
          password: formData.password,
        });
      } else {
        if (!formData.email || !formData.password) {
          throw new Error("Email and password are required.");
        }

        const challenge = await handleLogin(formData.email, formData.password, mfaCode, mfa?.enrollment);
        if (challenge?.mfaRequired) setMfa(challenge);
      }
    } catch (err) {
      setError(err?.message || "Authentication failed.");
      if (err?.code === "GOOGLE_LINK_REQUIRED") setCanLinkGoogle(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const onLinkGoogle = async () => {
    setError("");
    setIsSubmitting(true);
    try {
      if (!formData.email || !formData.password) {
        throw new Error("Enter the existing account email and password first.");
      }
      await handleGoogleLink(formData.email, formData.password);
    } catch (err) {
      setError(err?.message || "Unable to link this account with Google.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-card">
          <div className="login-header">
            <div className="login-logo">
              <Utensils size={32} />
            </div>
            <h1 className="login-title">
              E<sup>3</sup> Inventory
            </h1>
            <p className="login-subtitle">Palm Cafeteria Management System</p>
          </div>

          <div className="login-body">
            {mode === "register" && (
              <p className="login-instruction">New accounts are created as Student / Faculty accounts.</p>
            )}

            {passwordRegistration && !mfa && (
              <div className="auth-toggle-row">
                <button
                  type="button"
                  className={`auth-toggle ${mode === "login" ? "auth-toggle-active" : ""}`}
                  onClick={() => changeMode("login")}
                >
                  Login
                </button>
                <button
                  type="button"
                  className={`auth-toggle ${mode === "register" ? "auth-toggle-active" : ""}`}
                  onClick={() => changeMode("register")}
                >
                  Register
                </button>
              </div>
            )}

            <form onSubmit={onSubmit} className="login-form">
              {mode === "register" && (
                <Input
                  label="Full name"
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="Jane Doe"
                />
              )}

              {!mfa && (
                <Input
                  label="Email"
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  placeholder="name@domain.com"
                />
              )}

              {!mfa && (
                <Input
                  label="Password"
                  type="password"
                  name="password"
                  value={formData.password}
                  onChange={handleChange}
                  placeholder="Enter password"
                />
              )}

              {mfa && (
                <>
                  <h2>Verify your staff sign-in</h2>
                  {mfa.setupKey && (
                    <p>
                      Add a time-based account in your authenticator app using this setup key{" "}
                      <code>{mfa.setupKey}</code>.
                    </p>
                  )}
                  <Input
                    label="Authenticator code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    value={mfaCode}
                    onChange={(event) => setMfaCode(event.target.value)}
                  />
                </>
              )}

              {mode === "register" && (
                <Input
                  label="Confirm password"
                  type="password"
                  name="confirmPassword"
                  value={formData.confirmPassword}
                  onChange={handleChange}
                  placeholder="Confirm password"
                />
              )}

              {error && <div className="login-error">{error}</div>}

              <Button type="submit" size="lg" className="login-submit" disabled={isSubmitting}>
                {isSubmitting ? "Please wait…" : mfa ? "Verify code" : mode === "login" ? "Sign in" : "Create account"}
              </Button>
            </form>
            {mfa && (
              <Button variant="ghost" onClick={() => changeMode("login")}>
                Back to sign in
              </Button>
            )}
            {mode === "login" && !mfa && (
              <>
                <a className="google-signin-link" href="/api/auth/google">
                  <img src={googleLogo} alt="" width={20} height={20} />
                  Sign in with Google
                </a>
                {canLinkGoogle && (
                  <>
                    <p className="login-link-instruction">
                      To connect an existing Buyer account, enter its current password above, then continue with the
                      same Google email.
                    </p>
                    <button
                      type="button"
                      className="google-signin-link"
                      onClick={onLinkGoogle}
                      disabled={isSubmitting}
                    >
                      {isSubmitting ? "Please wait…" : "Link existing account with Google"}
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          <div className="login-footer">
            <p>Need help? Contact your Palm cafeteria administrator.</p>
          </div>
        </div>

        <div className="login-illustration">
          <img
            className="login-illustration-image"
            src={loginIllustration}
            alt="Freshly prepared cafeteria meal"
          />
          <div className="login-illustration-content">
            <Sparkles size={48} />
            <h2>Fresh & Delicious</h2>
            <p>Order your favorite meals from the Palm cafeteria with ease</p>
          </div>
        </div>
      </div>
    </div>
  );
};
