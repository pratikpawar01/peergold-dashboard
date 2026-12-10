import React, { useState } from "react";
import Dashboard from "./dashboard/Dashboard";
import AdminPanel from "./admin/AdminPanel";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Mail,
  LockKeyhole,
  UserRoundPlus,
  ShieldCheck,
  Zap,
  UsersRound,
  Sparkles,
} from "lucide-react";

// FRONTEND SIMULATION ONLY.
// No API, backend authentication, OTP, email verification, or database is used.
const SIMULATED_SESSION_KEY = "peergold-simulated-user";

function readSimulatedSession() {
  try {
    const saved = localStorage.getItem(SIMULATED_SESSION_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [mode, setMode] = useState("signup");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    password: "",
    confirmPassword: "",
    referral: "",
    terms: false,
  });
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("error");
  const [isLoggedIn, setIsLoggedIn] = useState(() => Boolean(readSimulatedSession()));

  const isSignup = mode === "signup";

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setMessage("");
  };

  const showFeedback = (text, type = "error") => {
    setMessage(text);
    setMessageType(type);
  };

  function switchMode(nextMode) {
    setMode(nextMode);
    setMessage("");
    setShowPassword(false);
    setShowConfirm(false);
  }

  function handleSubmit(event) {
    event.preventDefault();
    setMessage("");

    const email = form.email.trim().toLowerCase();
    const password = form.password;

    // Simulation accepts test values; it does not verify a real email or password.
    if (!email || !password) {
      showFeedback("Enter any test email and password to continue.");
      return;
    }

    if (isSignup) {
      const fullName = form.fullName.trim();
      if (!fullName) {
        showFeedback("Enter a name for your simulated account.");
        return;
      }

      if (form.password !== form.confirmPassword) {
        showFeedback("The passwords do not match.");
        return;
      }

      if (!form.terms) {
        showFeedback("Please tick the agreement checkbox to continue.");
        return;
      }

      const simulatedUser = {
        fullName,
        email,
        referralCode: form.referral.trim(),
        accountMode: "SIMULATION",
      };

      localStorage.setItem(SIMULATED_SESSION_KEY, JSON.stringify(simulatedUser));
      setMessage("Simulation account created. Opening your dashboard...");
      setMessageType("success");
      setIsLoggedIn(true);
      return;
    }

    const simulatedUser = {
      fullName: email.split("@")[0] || "PEERGOLD Member",
      email,
      referralCode: "",
      accountMode: "SIMULATION",
    };

    localStorage.setItem(SIMULATED_SESSION_KEY, JSON.stringify(simulatedUser));
    setMessage("Simulation sign-in successful.");
    setMessageType("success");
    setIsLoggedIn(true);
  }

  function handleLogout() {
    localStorage.removeItem(SIMULATED_SESSION_KEY);
    setIsLoggedIn(false);
    setForm({
      fullName: "",
      email: "",
      password: "",
      confirmPassword: "",
      referral: "",
      terms: false,
    });
    setMessage("");
    switchMode("signin");
  }

  // Admin route
if (window.location.pathname.startsWith("/admin")) {
  return <AdminPanel />;
}

if (isLoggedIn) {
  return <Dashboard onLogout={handleLogout} />;
}

  return (
    <main className="page-shell">
      <section className="intro-panel">
        <div className="brand">
          <div className="brand-mark"><Sparkles size={25} /></div>
          <span>PEERGOLD</span>
        </div>

        <div className="intro-copy">
          <p className="eyebrow">A better way to get started</p>
          <h1>{isSignup ? <>Join our <em>platform.</em></> : <>Welcome <em>back.</em></>}</h1>
          <p className="intro-description">
            {isSignup
              ? "Create a simulated account and explore the PEERGOLD dashboard."
              : "Use any test credentials to enter the simulated dashboard."}
          </p>
        </div>

        <div className="benefits">
          <div className="benefit">
            <span><Zap size={19} /></span>
            <div><b>Quick and simple</b><small>Enter test details and continue</small></div>
          </div>
          <div className="benefit">
            <span><UsersRound size={19} /></span>
            <div><b>Explore your community</b><small>Test the member dashboard experience</small></div>
          </div>
          <div className="benefit">
            <span><ShieldCheck size={19} /></span>
            <div><b>Development simulator</b><small>No real account or payment is created</small></div>
          </div>
        </div>

        <div className="decor decor-one" />
        <div className="decor decor-two" />
        <p className="panel-foot">A fresh start begins here.</p>
      </section>

      <section className="form-panel">
        <div className="form-card">
          <div className="mode-switch" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              className={isSignup ? "mode active" : "mode"}
              onClick={() => switchMode("signup")}
              role="tab"
              aria-selected={isSignup}
            >
              <UserRoundPlus size={18} /> Sign Up
            </button>
            <button
              type="button"
              className={!isSignup ? "mode active" : "mode"}
              onClick={() => switchMode("signin")}
              role="tab"
              aria-selected={!isSignup}
            >
              <LockKeyhole size={17} /> Sign In
            </button>
          </div>

          <div className="form-heading">
            <p className="eyebrow">{isSignup ? "SIMULATOR REGISTRATION" : "SIMULATOR ACCESS"}</p>
            <h2>{isSignup ? "Get started" : "Sign in"}</h2>
            <p>
              {isSignup
                ? "Use any test details. No email or OTP confirmation is required."
                : "Enter any email and password to open the dashboard."}
            </p>
          </div>

          <form onSubmit={handleSubmit} noValidate>
            {isSignup && (
              <>
                <label className="field-label" htmlFor="fullName">Full name</label>
                <div className="input-wrap">
                  <UserRoundPlus size={18} />
                  <input
                    id="fullName"
                    type="text"
                    placeholder="Enter any test name"
                    autoComplete="name"
                    value={form.fullName}
                    onChange={(e) => update("fullName", e.target.value)}
                  />
                </div>
              </>
            )}

            <label className="field-label" htmlFor="email">Email address</label>
            <div className="input-wrap">
              <Mail size={18} />
              <input
                id="email"
                type="text"
                placeholder="Enter any test email"
                autoComplete="email"
                value={form.email}
                onChange={(e) => update("email", e.target.value)}
              />
            </div>

            <label className="field-label" htmlFor="password">Password</label>
            <div className="input-wrap">
              <LockKeyhole size={18} />
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter any test password"
                autoComplete={isSignup ? "new-password" : "current-password"}
                value={form.password}
                onChange={(e) => update("password", e.target.value)}
              />
              <button
                className="visibility"
                type="button"
                aria-label="Toggle password visibility"
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {isSignup && (
              <>
                <label className="field-label" htmlFor="confirmPassword">Confirm password</label>
                <div className="input-wrap">
                  <LockKeyhole size={18} />
                  <input
                    id="confirmPassword"
                    type={showConfirm ? "text" : "password"}
                    placeholder="Enter the password again"
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={(e) => update("confirmPassword", e.target.value)}
                  />
                  <button
                    className="visibility"
                    type="button"
                    aria-label="Toggle confirm password visibility"
                    onClick={() => setShowConfirm((value) => !value)}
                  >
                    {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>

                <label className="field-label" htmlFor="referral">
                  Referral code <span className="optional">OPTIONAL</span>
                </label>
                <div className="input-wrap">
                  <UserRoundPlus size={18} />
                  <input
                    id="referral"
                    type="text"
                    placeholder="Enter any test referral code"
                    value={form.referral}
                    onChange={(e) => update("referral", e.target.value)}
                  />
                </div>

                <label className="terms">
                  <input
                    type="checkbox"
                    checked={form.terms}
                    onChange={(e) => update("terms", e.target.checked)}
                  />
                  <span className="custom-check" />
                  <span>I agree to the <a href="#terms" onClick={(e) => e.preventDefault()}>Terms &amp; Conditions</a></span>
                </label>
              </>
            )}

            {message && (
              <div className="form-message" role="status" data-message-type={messageType}>
                {message}
              </div>
            )}

            <button className="submit-button" type="submit">
              {isSignup ? "Create simulation account" : "Enter dashboard"}
              <ArrowRight size={18} />
            </button>
          </form>

          <div className="bottom-switch">
            <span>{isSignup ? "Already explored the simulator?" : "New to the simulator?"}</span>
            <button type="button" onClick={() => switchMode(isSignup ? "signin" : "signup")}>
              {isSignup ? "Sign in" : "Create account"}
            </button>
          </div>

          <div className="secure-note">
            <ShieldCheck size={14} /> Development simulation only — no real authentication
          </div>
        </div>
        <p className="copyright">© 2026 PEERGOLD. All rights reserved.</p>
      </section>
    </main>
  );
}
