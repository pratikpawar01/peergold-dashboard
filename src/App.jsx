import React, { useEffect, useState } from "react";
import Dashboard from "./dashboard/Dashboard";
import AdminPanel from "./admin/AdminPanel";
import { API, readMemberSession, saveMemberSession, clearMemberSession } from "./lib/api";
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


export default function App() {
  const [mode, setMode] = useState("signup");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    password: "",
    confirmPassword: "",
    referral: new URLSearchParams(window.location.search).get("ref") || "",
    terms: false,
  });
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("error");
  const [session, setSession] = useState(() => readMemberSession());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [otpChallenge, setOtpChallenge] = useState(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(600);
  const isLoggedIn = Boolean(session?.token && session?.user);

  const isSignup = mode === "signup";

  useEffect(() => {
    if (!otpChallenge) return undefined;

    setOtpSecondsLeft(600);
    const timer = window.setInterval(() => {
      setOtpSecondsLeft((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [otpChallenge?.id]);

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

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage("");

    const email = form.email.trim().toLowerCase();
    const password = form.password;
    if (!email || !password) return showFeedback("Enter your email and password.");

    if (isSignup) {
      if (form.fullName.trim().length < 2) return showFeedback("Enter your full name.");
      if (password !== form.confirmPassword) return showFeedback("The passwords do not match.");
      if (password.length < 8) return showFeedback("Password must contain at least 8 characters.");
      if (!form.terms) return showFeedback("Please accept the Terms & Conditions to continue.");
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(`${API}/auth/${isSignup ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSignup
          ? { fullName: form.fullName.trim(), email, password, referralCode: form.referral.trim() }
          : { email, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (isSignup && response.ok && data.success && data.pendingVerification && data.challengeId) {
        setOtpChallenge({ id: data.challengeId, email, message: data.message });
        setOtpSecondsLeft(600);
        setOtpCode("");
        showFeedback(data.message || "Verification code sent. Check your email.", "success");
        return;
      }
      if (!response.ok || !data.success || !data.token || !data.user) {
        showFeedback(data.message || `Unable to ${isSignup ? "create account" : "sign in"} (${response.status}).`);
        return;
      }
      const nextSession = { token: data.token, user: data.user };
      saveMemberSession(nextSession);
      setSession(nextSession);
      showFeedback(data.message || (isSignup ? "Account created successfully." : "Sign in successful."), "success");
    } catch (error) {
      showFeedback(error?.message || "Cannot connect to PEERGOLD backend. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  
async function handleVerifyRegistration(event) {
  event.preventDefault();

  if (!otpChallenge || !/^\d{6}$/.test(otpCode.trim())) {
    return showFeedback("Enter the six-digit verification code.");
  }

  setIsSubmitting(true);

  try {
    const response = await fetch(`${API}/auth/verify-registration`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        challengeId: otpChallenge.id,
        code: otpCode.trim(),
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.success || !data.token || !data.user) {
      showFeedback(
        data.message || `Verification failed (${response.status}).`
      );
      return;
    }

    const nextSession = {
      token: data.token,
      user: data.user,
    };

    saveMemberSession(nextSession);
    setSession(nextSession);
    setOtpChallenge(null);
    setOtpCode("");

    showFeedback("Email verified. Your account is active.", "success");

  } catch (error) {
    showFeedback(
      error?.message || "Could not verify the code. Please try again."
    );
  } finally {
    setIsSubmitting(false);
  }
}

  function handleLogout() {
    clearMemberSession();
    setSession(null);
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
  return <Dashboard user={session.user} onLogout={handleLogout} />;
}

  return (
    <main className={`page-shell${otpChallenge ? " otp-active" : ""}`}>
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
              ? "Create your PEERGOLD member account."
              : "Sign in with the email and password registered to your account."}
          </p>
        </div>

        <div className="benefits">
          <div className="benefit">
            <span><Zap size={19} /></span>
            <div><b>Quick and simple</b><small>Register your member account</small></div>
          </div>
          <div className="benefit">
            <span><UsersRound size={19} /></span>
            <div><b>Explore your community</b><small>Access your member dashboard</small></div>
          </div>
          <div className="benefit">
            <span><ShieldCheck size={19} /></span>
            <div><b>Connected member account</b><small>Account details are stored securely</small></div>
          </div>
        </div>

        <div className="decor decor-one" />
        <div className="decor decor-two" />
        <p className="panel-foot">A fresh start begins here.</p>
      </section>

      <section className="form-panel">
        <div className="form-card">
          {!otpChallenge && (
            <>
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
                <p className="eyebrow">{isSignup ? "MEMBER REGISTRATION" : "MEMBER ACCESS"}</p>
                <h2>{isSignup ? "Get started" : "Sign in"}</h2>
                <p>
                  {isSignup
                    ? "Create an account using your details. We will send a verification code to your email before activating your account."
                    : "Use your registered email and password to sign in."}
                </p>
              </div>
            </>
          )}

          {otpChallenge ? (
            <div className="otp-modal-content">
              <div className="otp-emblem"><ShieldCheck size={25} /></div>
              <p className="otp-kicker">PEERGOLD ACCOUNT SECURITY</p>
              <h2 className="otp-title">Verify your email</h2>
              <p className="otp-description">
                We sent a six-digit security code to <strong>{otpChallenge.email}</strong>.
                Enter it below to activate your member account.
              </p>
              <div className="otp-countdown" aria-live="polite">
                <span className="otp-countdown-label">CODE EXPIRES IN</span>
                <strong>{String(Math.floor(otpSecondsLeft / 60)).padStart(2, "0")}:{String(otpSecondsLeft % 60).padStart(2, "0")}</strong>
              </div>
              <form onSubmit={handleVerifyRegistration} noValidate>
                <label className="field-label" htmlFor="registrationOtp">Six-digit verification code</label>
                <div className="input-wrap otp-input-wrap">
                  <ShieldCheck size={18}/>
                  <input
                    id="registrationOtp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="• • • • • •"
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    disabled={otpSecondsLeft === 0}
                  />
                </div>
                {otpSecondsLeft === 0 && (
                  <p className="otp-expired">This code has expired. Return to registration to request a new code.</p>
                )}
                {message && <div className="form-message" role="status" data-message-type={messageType}>{message}</div>}
                <button className="submit-button" type="submit" disabled={isSubmitting || otpSecondsLeft === 0}>
                  {isSubmitting ? "Verifying..." : "Verify email & activate account"}<ArrowRight size={18}/>
                </button>
                <button className="bottom-switch otp-back" type="button" onClick={()=>{setOtpChallenge(null);setOtpCode("");setMessage("");}}>
                  Back to registration
                </button>
              </form>
              <p className="otp-secure-note"><LockKeyhole size={13}/> Never share your code. PEERGOLD will never ask for it.</p>
            </div>
          ) : <form onSubmit={handleSubmit} noValidate>
            {isSignup && (
              <>
                <label className="field-label" htmlFor="fullName">Full name</label>
                <div className="input-wrap">
                  <UserRoundPlus size={18} />
                  <input
                    id="fullName"
                    type="text"
                    placeholder="Enter your full name"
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
                placeholder="name@example.com"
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
                placeholder="At least 8 characters"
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
                    placeholder="Enter sponsor referral code"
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

            <button className="submit-button" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Please wait..." : isSignup ? "Create account" : "Sign in"}
              <ArrowRight size={18} />
            </button>
          </form>}

          {!otpChallenge && <div className="bottom-switch">
            <span>{isSignup ? "Already have an account?" : "New to PEERGOLD?"}</span>
            <button type="button" onClick={() => switchMode(isSignup ? "signin" : "signup")}>
              {isSignup ? "Sign in" : "Create account"}
            </button>
          </div>}

          {!otpChallenge && <div className="secure-note">
            <ShieldCheck size={14} /> Secure API connection · Payments are not enabled
          </div>}
        </div>
        {!otpChallenge && <p className="copyright">© 2026 PEERGOLD. All rights reserved.</p>}
      </section>
    </main>
  );
}
