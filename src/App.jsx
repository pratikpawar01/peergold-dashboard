import Dashboard from "./dashboard/Dashboard";
import React from "react";
import { useState } from "react";
import {
  ArrowRight, Eye, EyeOff, Mail, LockKeyhole, UserRoundPlus,
  ShieldCheck, Zap, UsersRound, Sparkles
} from "lucide-react";

export default function App() {
  const [mode, setMode] = useState("signup");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [form, setForm] = useState({
    email: "", password: "", confirmPassword: "", referral: "", terms: false
  });
  const [message, setMessage] = useState("");
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  const isSignup = mode === "signup";
  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setMessage("");
  };

  function switchMode(next) {
    setMode(next);
    setMessage("");
  }

  function handleSubmit(event) {
    event.preventDefault();
    setMessage("");

    if (isSignup) {
      if (form.password.length < 8) {
        setMessage("Use a password with at least 8 characters.");
        return;
      }
      if (form.password !== form.confirmPassword) {
        setMessage("Your passwords do not match.");
        return;
      }
      if (!form.terms) {
        setMessage("Please accept the Terms & Conditions to continue.");
        return;
      }
      setIsLoggedIn(true);
    } else {
      if (!form.email || !form.password) {
        setMessage("Enter your email address and password.");
        return;
      }
      setIsLoggedIn(true);
    }
  }
  if (isLoggedIn) {
    return <Dashboard />;
  }
  return (
    <main className="page-shell">
      <section className="intro-panel">
        <div className="brand">
          <div className="brand-mark"><Sparkles size={25} /></div>
          <span>YourBrand</span>
        </div>
        <div className="intro-copy">
          <p className="eyebrow">A better way to get started</p>
          <h1>{isSignup ? <>Join our <em>platform.</em></> : <>Welcome <em>back.</em></>}</h1>
          <p className="intro-description">
            {isSignup
              ? "Create your account and discover a simpler, more connected experience."
              : "Sign in to continue where you left off and access your account."}
          </p>
        </div>
        <div className="benefits">
          <div className="benefit"><span><Zap size={19} /></span><div><b>Quick and simple</b><small>A smooth start in just a few steps</small></div></div>
          <div className="benefit"><span><UsersRound size={19} /></span><div><b>Invite your community</b><small>Use a referral code when joining</small></div></div>
          <div className="benefit"><span><ShieldCheck size={19} /></span><div><b>Security-minded</b><small>Private account access</small></div></div>
        </div>
        <div className="decor decor-one" /><div className="decor decor-two" />
        <p className="panel-foot">A fresh start begins here.</p>
      </section>

      <section className="form-panel">
        <div className="form-card">
          <div className="mode-switch" role="tablist" aria-label="Authentication mode">
            <button className={isSignup ? "mode active" : "mode"} onClick={() => switchMode("signup")} role="tab" aria-selected={isSignup}>
              <UserRoundPlus size={18} /> Sign Up
            </button>
            <button className={!isSignup ? "mode active" : "mode"} onClick={() => switchMode("signin")} role="tab" aria-selected={!isSignup}>
              <LockKeyhole size={17} /> Sign In
            </button>
          </div>

          <div className="form-heading">
            <p className="eyebrow">{isSignup ? "CREATE YOUR ACCOUNT" : "GOOD TO SEE YOU AGAIN"}</p>
            <h2>{isSignup ? "Get started" : "Sign in"}</h2>
            <p>{isSignup ? "Enter your details below to create your account." : "Enter your account details to continue."}</p>
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <label className="field-label" htmlFor="email">Email address</label>
            <div className="input-wrap">
              <Mail size={18} />
              <input id="email" type="email" placeholder="you@example.com" autoComplete="email"
                value={form.email} onChange={(e) => update("email", e.target.value)} required />
            </div>

            <label className="field-label" htmlFor="password">Password</label>
            <div className="input-wrap">
              <LockKeyhole size={18} />
              <input id="password" type={showPassword ? "text" : "password"} placeholder="Enter your password"
                autoComplete={isSignup ? "new-password" : "current-password"}
                value={form.password} onChange={(e) => update("password", e.target.value)} required />
              <button className="visibility" type="button" aria-label="Toggle password visibility" onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {isSignup && <>
              <label className="field-label" htmlFor="confirmPassword">Confirm password</label>
              <div className="input-wrap">
                <LockKeyhole size={18} />
                <input id="confirmPassword" type={showConfirm ? "text" : "password"} placeholder="Enter your password again"
                  autoComplete="new-password" value={form.confirmPassword}
                  onChange={(e) => update("confirmPassword", e.target.value)} required />
                <button className="visibility" type="button" aria-label="Toggle confirm password visibility" onClick={() => setShowConfirm(!showConfirm)}>
                  {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>

              <label className="field-label" htmlFor="referral">Referral code <span className="optional">OPTIONAL</span></label>
              <div className="input-wrap">
                <UserRoundPlus size={18} />
                <input id="referral" type="text" placeholder="Enter referral code (if you have one)"
                  value={form.referral} onChange={(e) => update("referral", e.target.value)} />
              </div>

              <label className="terms">
                <input type="checkbox" checked={form.terms} onChange={(e) => update("terms", e.target.checked)} />
                <span className="custom-check" />
                <span>I agree to the <a href="#terms" onClick={(e) => { e.preventDefault(); setMessage("Add your Terms & Conditions page link here."); }}>Terms &amp; Conditions</a></span>
              </label>
            </>}

            {!isSignup && <div className="forgot-row"><a href="#forgot" onClick={(e) => { e.preventDefault(); setMessage("Connect a password-reset flow to enable this link."); }}>Forgot password?</a></div>}

            {message && <div className="form-message" role="status">{message}</div>}
            <button className="submit-button" type="submit">
              {isSignup ? "Create account" : "Sign in"} <ArrowRight size={18} />
            </button>
          </form>

          <div className="bottom-switch">
            <span>{isSignup ? "Already have an account?" : "Don't have an account?"}</span>
            <button onClick={() => switchMode(isSignup ? "signin" : "signup")}>{isSignup ? "Sign in" : "Create account"}</button>
          </div>
          <div className="secure-note"><ShieldCheck size={14} /> Your information is handled securely</div>
        </div>
        <p className="copyright">© 2026 YourBrand. All rights reserved.</p>
      </section>
    </main>
  );
}