import React, { useCallback, useEffect, useRef, useState } from "react";
const Dashboard = React.lazy(() => import("./dashboard/Dashboard"));
const AdminPanel = React.lazy(() => import("./admin/AdminPanel"));
import EmailOtpVerification from "./auth/EmailOtpVerification";
import { LegalDocumentModal } from "./legal/LegalDocument";
import PeerOrbitIcon from "./components/PeerOrbitIcon";
import PeerOrbitWordmark from "./components/PeerOrbitWordmark";
import SiteGateScreen from "./components/SiteGateScreen";
import { API, readMemberSession, saveMemberSession, clearMemberSession } from "./lib/api";
import "./App.royal-neon.css";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Mail,
  LockKeyhole,
  UserRoundPlus,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  X,
  KeyRound,
} from "lucide-react";

async function readAuthResponse(response) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("The API returned a non-JSON response. Check the API deployment and route configuration.");
  }
  try {
    return await response.json();
  } catch {
    throw new Error("The server returned invalid JSON. Please refresh and try again.");
  }
}

let fallbackCaptchaSessionKey = "";
function createFallbackUuid() {
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : ((r & 0x3) | 0x8)).toString(16);
  });
}

function getCaptchaSessionKey() {
  const storageKey = "peergold_captcha_session";
  try {
    let value = window.sessionStorage.getItem(storageKey);
    if (!value || !/^[a-f0-9-]{36}$/i.test(value)) {
      value = window.crypto?.randomUUID?.() || createFallbackUuid();
      window.sessionStorage.setItem(storageKey, value);
    }
    return value;
  } catch {
    if (!fallbackCaptchaSessionKey) {
      fallbackCaptchaSessionKey = window.crypto?.randomUUID?.() || createFallbackUuid();
    }
    return fallbackCaptchaSessionKey;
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
    referral: new URLSearchParams(window.location.search).get("ref") || "",
    terms: false,
  });
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("error");
  const [session, setSession] = useState(() => readMemberSession());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [captcha, setCaptcha] = useState({ challengeId:"", image:"", answer:"", proof:"", status:"loading", message:"" });
  const captchaInputRef = useRef(null);
  const captchaLoadSeqRef = useRef(0);
  const [otpChallenge, setOtpChallenge] = useState(() => {
    try {
      const raw = sessionStorage.getItem("pg-pending-otp-challenge");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.id && parsed?.email && Number(parsed?.expiresAt) > Date.now()) return parsed;
      sessionStorage.removeItem("pg-pending-otp-challenge");
    } catch { /* ignore */ }
    return null;
  });
  const [otpCode, setOtpCode] = useState("");
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(600);
  const [referralStatus, setReferralStatus] = useState({ state: "", name: "", message: "" });
  const referralLookupRef = useRef(0);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [legalDocType, setLegalDocType] = useState(null);
  const [showAuthScreen, setShowAuthScreen] = useState(() => {
    try {
      const raw = sessionStorage.getItem("pg-pending-otp-challenge");
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.id && Number(parsed?.expiresAt) > Date.now());
    } catch {
      return false;
    }
  });
  const [forgotStep, setForgotStep] = useState("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotChallengeId, setForgotChallengeId] = useState("");
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotResetToken, setForgotResetToken] = useState("");
  const [forgotPassword, setForgotPassword] = useState("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotMessage, setForgotMessage] = useState("");
  const [forgotMessageType, setForgotMessageType] = useState("error");
  const isLoggedIn = Boolean(session?.token && session?.user);
  const [sitePersonalisation, setSitePersonalisation] = useState(null);
  const [showGateLogin, setShowGateLogin] = useState(false);

  const loadSitePersonalisation = useCallback(() => {
    const token = session?.token;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    fetch(`${API}/system-personalisation`, { headers, cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success && data.personalisation) {
          setSitePersonalisation(data.personalisation);
        }
      })
      .catch(() => { /* Keep last known state during transient network errors. */ });
  }, [session?.token]);

  useEffect(() => {
    if (window.location.pathname.startsWith("/admin")) return undefined;
    loadSitePersonalisation();
    const onFocus = () => loadSitePersonalisation();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadSitePersonalisation]);

  const handleWalletVerified = useCallback((nextSession) => { saveMemberSession(nextSession); setSession(nextSession); }, []);

  // Keep cached localStorage user profile in sync AND detect expired/replaced
  // sessions immediately on page load or whenever the user returns to this tab.
  useEffect(() => {
    const token = session?.token;
    if (!token) return undefined;
    let cancelled = false;

    const verifySession = () => {
      fetch(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (cancelled) return;
          if (res.status === 401) {
            const reasonMsg =
              data?.message ||
              (data?.code === "SESSION_REPLACED"
                ? "Your account was signed in on another device. You have been logged out."
                : "Your session has expired. Please sign in again.");
            window.dispatchEvent(new CustomEvent("pg-member-session-ended", {
              detail: { code: data?.code || "SESSION_EXPIRED", message: reasonMsg }
            }));
            return;
          }
          if (!res.ok || !data?.success || !data.user) return;
          setSession((current) => {
            if (!current || current.token !== token) return current;
            const prev = current.user || {};
            const next = { ...prev, ...data.user };
            if (
              prev.userId === next.userId &&
              prev.referralCode === next.referralCode &&
              prev.sponsorCode === next.sponsorCode &&
              prev.fullName === next.fullName &&
              prev.verifiedWalletAddress === next.verifiedWalletAddress
            ) {
              return current;
            }
            const updated = { ...current, user: next };
            saveMemberSession(updated);
            return updated;
          });
        })
        .catch(() => {});
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") verifySession();
    };
    const onSessionEnded = (event) => {
      if (cancelled) return;
      clearMemberSession();
      try {
        sessionStorage.removeItem("peergold-connected-wallet");
        localStorage.removeItem("wagmi.recentConnectorId");
      } catch { /* storage may be unavailable */ }
      setSession(null);
      switchMode("signin");
      showFeedback(
        event?.detail?.message || "Your session has expired. Please sign in again.",
        "error"
      );
    };

    verifySession();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pg-member-session-ended", onSessionEnded);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pg-member-session-ended", onSessionEnded);
    };
  }, [session?.token]);

  const isSignup = mode === "signup";

  useEffect(() => {
    if (!otpChallenge) return undefined;

    setOtpSecondsLeft(600);
    const timer = window.setInterval(() => {
      setOtpSecondsLeft((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [otpChallenge?.id]);

  const loadCaptcha = useCallback(async () => {
    const seq = ++captchaLoadSeqRef.current;
    setCaptcha({ challengeId:"", image:"", answer:"", proof:"", status:"loading", message:"Loading verification..." });
    const fetchOnce = async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(`${API}/auth/captcha/new`, {
          cache:"no-store",
          headers:{"x-captcha-session":getCaptchaSessionKey()},
          signal: controller.signal
        });
        const data = await readAuthResponse(response);
        if (!response.ok || !data.success || !data.image) {
          throw new Error(data.message || "Unable to load verification code.");
        }
        return data;
      } finally {
        window.clearTimeout(timer);
      }
    };
    try {
      let data;
      try {
        data = await fetchOnce();
      } catch {
        // Silent single retry handles transient cold-start or mobile network blips.
        if (seq !== captchaLoadSeqRef.current) return;
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        if (seq !== captchaLoadSeqRef.current) return;
        data = await fetchOnce();
      }
      if (seq !== captchaLoadSeqRef.current) return;
      setCaptcha({ challengeId:data.challengeId, image:data.image, answer:"", proof:"", status:"ready", message:"" });
    } catch(error) {
      if (seq !== captchaLoadSeqRef.current) return;
      const friendly = error?.name === "AbortError"
        ? "Could not load verification code. Tap to retry."
        : (error?.message || "Verification code unavailable. Tap to retry.");
      setCaptcha({ challengeId:"", image:"", answer:"", proof:"", status:"error", message: friendly });
    }
  }, []);

  useEffect(() => { loadCaptcha(); }, [loadCaptcha, mode]);

  const handleCaptchaInput = async (value) => {
    const answer = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,5);
    setCaptcha(current => ({ ...current, answer, proof:"", status: answer.length===5 ? "checking" : "ready", message:"" }));
    if (answer.length !== 5 || !captcha.challengeId) return;
    try {
      const response = await fetch(`${API}/auth/captcha/verify`, {
        method:"POST", headers:{"Content-Type":"application/json","x-captcha-session":getCaptchaSessionKey()},
        body:JSON.stringify({ challengeId:captcha.challengeId, answer })
      });
      const data = await readAuthResponse(response);
      if (response.ok && data.success && data.proof) {
        setCaptcha(current => ({ ...current, proof:data.proof, status:"verified", message:"Verification complete" }));
      } else if (data.challenge) {
        setCaptcha({ challengeId:data.challenge.challengeId, image:data.challenge.image, answer:"", proof:"", status:"ready", message:data.message || "New CAPTCHA generated. Try again." });
        requestAnimationFrame(() => captchaInputRef.current?.focus());
      } else {
        await loadCaptcha();
      }
    } catch(error) {
      setCaptcha(current => ({ ...current, status:"error", proof:"", message:error.message || "Verification failed. Refresh the CAPTCHA." }));
    }
  };

  useEffect(() => {
    const code = String(form.referral || "").trim().toUpperCase();
    const lookupId = ++referralLookupRef.current;
    if (!isSignup || !code) {
      setReferralStatus({ state: "", name: "", message: "" });
      return undefined;
    }
    setReferralStatus({ state: "checking", name: "", message: "Checking referral code..." });
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${API}/auth/referral/${encodeURIComponent(code)}`);
        const data = await readAuthResponse(response);
        if (lookupId !== referralLookupRef.current) return;
        if (!response.ok || !data.success || !data.referral?.fullName) {
          setReferralStatus({ state: "error", name: "", message: data.message || "Referral code not found or inactive." });
          return;
        }
        setReferralStatus({ state: "valid", name: data.referral.fullName, message: "Verified referral" });
      } catch {
        if (lookupId === referralLookupRef.current) {
          setReferralStatus({ state: "error", name: "", message: "Could not verify referral code. Try again." });
        }
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form.referral, isSignup]);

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
    setCaptcha(current => ({ ...current, proof:"", answer:"", status:"loading" }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage("");

    const identifier = form.email.trim();
    const email = identifier.toLowerCase();
    const password = form.password;
    if (!identifier || !password) return showFeedback(isSignup ? "Enter your email and password." : "Enter your email or User ID and password.");
    if (captcha.status !== "verified" || !captcha.proof) return showFeedback("Complete the CAPTCHA verification first.");

    if (isSignup) {
      if (form.fullName.trim().length < 2) return showFeedback("Enter your full name.");
      if (password !== form.confirmPassword) return showFeedback("The passwords do not match.");
      if (password.length < 8) return showFeedback("Password must contain at least 8 characters.");
      if (!form.terms) return showFeedback("Please accept the Terms & Conditions to continue.");
      if (form.referral.trim() && referralStatus.state !== "valid") {
        return showFeedback(referralStatus.state === "checking" ? "Please wait while we verify the referral code." : "Enter a valid active referral code.");
      }
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(`${API}/auth/${isSignup ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-captcha-session":getCaptchaSessionKey() },
        body: JSON.stringify(isSignup
          ? { fullName: form.fullName.trim(), email, password, referralCode: form.referral.trim(), captchaProof:captcha.proof }
          : { identifier, password, captchaProof:captcha.proof }),
      });
      const data = await readAuthResponse(response);
      await loadCaptcha();
      if (isSignup && response.ok && data.success && data.pendingVerification && data.challengeId) {
        const nextChallenge = {
          id: data.challengeId,
          email,
          message: data.message,
          expiresAt: Date.now() + Number(data.expiresIn || 600) * 1000
        };
        try { sessionStorage.setItem("pg-pending-otp-challenge", JSON.stringify(nextChallenge)); } catch { /* ignore */ }
        setOtpChallenge(nextChallenge);
        setShowAuthScreen(true);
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
      showFeedback(error?.message || "Cannot connect to PEERORBIT backend. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleVerifyRegistration(code) {
    if (!otpChallenge || !/^\d{6}$/.test(String(code || "").trim())) {
      showFeedback("Enter the six-digit verification code.");
      return { success: false, message: "Enter the six-digit verification code." };
    }

    try {
      const verificationStartedAt = Date.now();
      const response = await fetch(`${API}/auth/verify-registration`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: otpChallenge.id, code: String(code).trim() }),
      });
      const data = await readAuthResponse(response);
      const remainingDelay = Math.max(0, 2300 - (Date.now() - verificationStartedAt));
      if (remainingDelay) await new Promise((resolve) => window.setTimeout(resolve, remainingDelay));
      if (!response.ok || !data.success || !data.token || !data.user) {
        const errorMessage = data.message || `Verification failed (${response.status}).`;
        showFeedback(errorMessage);
        return { success: false, message: errorMessage };
      }
      return { success: true, session: { token: data.token, user: data.user } };
    } catch (error) {
      const errorMessage = error?.message || "Could not verify the code. Please try again.";
      showFeedback(errorMessage);
      return { success: false, message: errorMessage };
    }
  }

  function completeRegistrationVerification(nextSession) {
    saveMemberSession(nextSession);
    setSession(nextSession);
    try { sessionStorage.removeItem("pg-pending-otp-challenge"); } catch { /* ignore */ }
    setOtpChallenge(null);
    setOtpCode("");
    showFeedback("Email verified. Your account is active.", "success");
  }

  function openForgotPassword() {
    setForgotOpen(true);
    setForgotStep("email");
    setForgotEmail(form.email.trim().toLowerCase());
    setForgotChallengeId("");
    setForgotOtp("");
    setForgotResetToken("");
    setForgotPassword("");
    setForgotConfirmPassword("");
    setForgotMessage("");
    setForgotMessageType("error");
  }

  function closeForgotPassword() {
    if (forgotBusy) return;
    setForgotOpen(false);
    setForgotMessage("");
  }

  async function handleForgotRequest(event) {
    event.preventDefault();
    setForgotMessage("");
    setForgotBusy(true);
    try {
      const response = await fetch(`${API}/auth/password-reset/request`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim().toLowerCase() }),
      });
      const data = await readAuthResponse(response);
      if (!response.ok || !data.success) throw new Error(data.message || `Request failed (${response.status}).`);
      if (data.challengeId) setForgotChallengeId(data.challengeId);
      setForgotStep("otp");
      setForgotMessage(data.message || "If an active account exists, a verification code has been sent.");
      setForgotMessageType("success");
    } catch (error) {
      setForgotMessage(error.message || "Could not request a password reset.");
      setForgotMessageType("error");
    } finally { setForgotBusy(false); }
  }

  async function handleForgotVerify(event) {
    event.preventDefault();
    if (!forgotChallengeId) {
      setForgotMessage("No reset code was issued for this email. Request a new code.");
      setForgotMessageType("error");
      return;
    }
    if (!/^\d{6}$/.test(forgotOtp.trim())) {
      setForgotMessage("Enter the six-digit verification code.");
      setForgotMessageType("error");
      return;
    }
    setForgotBusy(true);
    setForgotMessage("Verifying your code...");
    setForgotMessageType("success");
    const startedAt = Date.now();
    try {
      const response = await fetch(`${API}/auth/password-reset/verify`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: forgotChallengeId, code: forgotOtp.trim() }),
      });
      const data = await readAuthResponse(response);
      const remaining = Math.max(0, 2300 - (Date.now() - startedAt));
      if (remaining) await new Promise((resolve) => window.setTimeout(resolve, remaining));
      if (!response.ok || !data.success || !data.resetToken) throw new Error(data.message || `Verification failed (${response.status}).`);
      setForgotResetToken(data.resetToken);
      setForgotStep("password");
      setForgotMessage("Email verified. Create your new password.");
      setForgotMessageType("success");
    } catch (error) {
      const remaining = Math.max(0, 2300 - (Date.now() - startedAt));
      if (remaining) await new Promise((resolve) => window.setTimeout(resolve, remaining));
      setForgotMessage(error.message || "Could not verify the code.");
      setForgotMessageType("error");
    } finally { setForgotBusy(false); }
  }

  async function handleForgotComplete(event) {
    event.preventDefault();
    if (forgotPassword.length < 8 || forgotPassword.length > 72) {
      setForgotMessage("Password must be between 8 and 72 characters.");
      setForgotMessageType("error");
      return;
    }
    if (forgotPassword !== forgotConfirmPassword) {
      setForgotMessage("The passwords do not match.");
      setForgotMessageType("error");
      return;
    }
    setForgotBusy(true);
    setForgotMessage("");
    try {
      const response = await fetch(`${API}/auth/password-reset/complete`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: forgotChallengeId, resetToken: forgotResetToken, password: forgotPassword }),
      });
      const data = await readAuthResponse(response);
      if (!response.ok || !data.success) throw new Error(data.message || `Password reset failed (${response.status}).`);
      setForgotStep("success");
      setForgotMessage(data.message || "Password changed successfully.");
      setForgotMessageType("success");
    } catch (error) {
      setForgotMessage(error.message || "Could not change your password.");
      setForgotMessageType("error");
    } finally { setForgotBusy(false); }
  }

  function handleLogout() {
    const currentToken = session?.token;
    if (currentToken) {
      fetch(`${API}/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${currentToken}` }
      }).catch(() => {});
    }
    clearMemberSession();
    try {
      sessionStorage.removeItem("peergold-connected-wallet");
      localStorage.removeItem("wagmi.recentConnectorId");
    } catch { /* storage may be unavailable */ }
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
    setShowAuthScreen(true);
  }

  // Admin route (ALWAYS unlocked regardless of Site Gate / Maintenance mode)
  if (window.location.pathname.startsWith("/admin")) {
    return <React.Suspense fallback={<div style={{ padding: 24, textAlign: "center" }}>Loading admin panel…</div>}><AdminPanel /></React.Suspense>;
  }

  const gateMode = String(sitePersonalisation?.siteMode?.mode || "LIVE").toUpperCase();
  const isGateBlocking = (gateMode === "OPENING_SOON" || gateMode === "MAINTENANCE") && !sitePersonalisation?.siteMode?.bypassed;
  if (isGateBlocking && !showGateLogin && !otpChallenge) {
    return (
      <SiteGateScreen
        siteMode={sitePersonalisation.siteMode}
        onRefresh={loadSitePersonalisation}
        onOpenTesterLogin={() => {
          setMode("signin");
          setShowAuthScreen(true);
          setShowGateLogin(true);
        }}
      />
    );
  }

  if (isLoggedIn && !isGateBlocking) {
    // Wallet linking is optional at sign-in. Transaction APIs enforce the
    // permanently linked wallet separately; dashboard reads remain available.
    return (
      <React.Suspense fallback={<div style={{ minHeight: "100vh", background: "#070b1a" }} />}>
        <Dashboard user={session.user} onLogout={handleLogout} systemPersonalisation={sitePersonalisation} />
      </React.Suspense>
    );
  }

  if (!showAuthScreen) {
    return (
      <React.Suspense fallback={<div style={{ minHeight: "100vh", background: "#070b1a" }} />}>
        <Dashboard
          user={{ fullName: "Guest Preview", userId: "PREVIEW", email: "" }}
          isGuestPreview
          systemPersonalisation={sitePersonalisation}
          onOpenAuth={(authMode) => {
            setMode(authMode || "signup");
            setShowAuthScreen(true);
          }}
        />
      </React.Suspense>
    );
  }

  return (
    <main
      className={`pg-auth-shell page-shell${otpChallenge ? " otp-active" : ""}`}
      data-stage="dark"
      data-power="crisp"
      data-focus="all"
      data-rim="off"
      data-sweep="off"
      data-aura="on"
      data-halo="on"
      data-bevel="on"
    >
      <section className="form-panel">
        <div className="form-card bl-section" data-halo="imperial-dual">
          <div className="bl-inner form-inner">
            <div className="bevel-line" aria-hidden="true" />
            <div className="sweep-bar" aria-hidden="true" />

            {!otpChallenge && (
              <>
                <div className="auth-brand">
                  <PeerOrbitIcon size={44} />
                  <div className="brand-text-wrap">
                    <PeerOrbitWordmark height={30} />
                  </div>
                </div>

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
                  <h2>{isSignup ? "Get started" : "Sign in"}</h2>
                  <p>
                    {isSignup
                      ? "Create an account using your details."
                      : "Sign in using your email or User ID and password."}
                  </p>
                </div>
              </>
            )}

            {otpChallenge ? (
              <EmailOtpVerification
                email={otpChallenge.email}
                challengeId={otpChallenge.id}
                onVerify={handleVerifyRegistration}
                onVerified={completeRegistrationVerification}
                onBack={() => {
                  try { sessionStorage.removeItem("pg-pending-otp-challenge"); } catch { /* ignore */ }
                  setOtpChallenge(null);
                  setOtpCode("");
                  setMessage("");
                }}
              />
            ) : (
              <form onSubmit={handleSubmit} noValidate>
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

                <label className="field-label" htmlFor="email">{isSignup ? "Email address" : "Email or User ID"}</label>
                <div className="input-wrap">
                  <Mail size={18} />
                  <input
                    id="email"
                    type="text"
                    placeholder={isSignup ? "name@example.com" : "Enter email or User ID"}
                    autoComplete={isSignup ? "email" : "username"}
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

                {!isSignup && (
                  <div className="forgot-row"><button type="button" onClick={openForgotPassword}>Forgot password?</button></div>
                )}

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
                    <div className={`input-wrap referral-input${referralStatus.state === "valid" ? " referral-valid" : referralStatus.state === "error" ? " referral-invalid" : ""}`}>
                      <UserRoundPlus size={18} />
                      <input
                        id="referral"
                        type="text"
                        placeholder="Enter sponsor referral code"
                        value={form.referral}
                        autoComplete="off"
                        onChange={(e) => update("referral", e.target.value.toUpperCase())}
                      />
                      {referralStatus.state === "valid" && <CheckCircle2 className="referral-tick" size={19} aria-label="Verified referral" />}
                      {referralStatus.state === "checking" && <span className="referral-checking" aria-label="Checking referral" />}
                    </div>
                    {referralStatus.state === "valid" && (
                      <div className="referral-owner"><CheckCircle2 size={15} /> Referred by <strong>{referralStatus.name}</strong></div>
                    )}
                    {referralStatus.state === "error" && <div className="referral-error">{referralStatus.message}</div>}

                    <label className="terms">
                      <input
                        type="checkbox"
                        checked={form.terms}
                        onChange={(e) => update("terms", e.target.checked)}
                      />
                      <span className="custom-check" />
                      <span>
                        I agree to the{" "}
                        <a href="#terms" onClick={(e) => { e.preventDefault(); setLegalDocType("terms"); }}>
                          Terms &amp; Conditions
                        </a>
                        {" "}and{" "}
                        <a href="#privacy" onClick={(e) => { e.preventDefault(); setLegalDocType("privacy"); }}>
                          Privacy Policy
                        </a>
                      </span>
                    </label>
                  </>
                )}

                <div className="pg-captcha-compact">
                  <label className="field-label" htmlFor="captchaAnswer">
                    <span><ShieldCheck size={13} aria-hidden="true"/> Security verification</span>
                    <button type="button" onClick={loadCaptcha} aria-label="Refresh CAPTCHA" title="Refresh CAPTCHA">Refresh ↻</button>
                  </label>
                  <div className="pg-captcha-row">
                    {captcha.image ? (
                      <img className="pg-captcha-image" src={captcha.image} alt="Five character verification code"/>
                    ) : captcha.status === "error" ? (
                      <button type="button" className="pg-captcha-image pg-captcha-placeholder is-error" onClick={loadCaptcha} aria-label="Retry loading verification code">
                        Tap to retry ↻
                      </button>
                    ) : (
                      <div className="pg-captcha-image pg-captcha-placeholder">Loading…</div>
                    )}
                    <div className="pg-captcha-entry">
                      <div className={`input-wrap pg-captcha-input-wrap${captcha.status === "verified" ? " captcha-verified" : ""}`}>
                        <input id="captchaAnswer" ref={captchaInputRef} type="text" inputMode="text" autoComplete="off" maxLength={5}
                          placeholder="Enter code" value={captcha.answer}
                          onChange={(e)=>handleCaptchaInput(e.target.value)}
                          aria-label="Enter CAPTCHA code" disabled={captcha.status==="loading" || captcha.status==="checking" || captcha.status==="verified"}/>
                        {captcha.status === "verified" && <CheckCircle2 size={17} aria-label="Verified"/>}
                      </div>
                      <small className={captcha.status === "verified" ? "is-verified" : ""} aria-live="polite">{captcha.status==="verified" ? "Verified" : captcha.status==="checking" ? "Checking…" : captcha.message || "Auto-verifies after 5 characters"}</small>
                    </div>
                  </div>
                </div>

                {message && (
                  <div className="form-message" role="status" data-message-type={messageType}>
                    {message}
                  </div>
                )}

                <button
                  className="submit-button"
                  type="submit"
                  disabled={isSubmitting || captcha.status !== "verified" || !captcha.proof}
                >
                  {isSubmitting ? "Please wait..." : isSignup ? "Create account" : "Sign in"}
                  <ArrowRight size={18} />
                </button>
              </form>
            )}

            {!otpChallenge && (
              <div className="bottom-switch">
                <span>{isSignup ? "Already have an account?" : "New to PEERORBIT?"}</span>
                <button type="button" onClick={() => switchMode(isSignup ? "signin" : "signup")}>
                  {isSignup ? "Sign in" : "Create account"}
                </button>
              </div>
            )}

            {!otpChallenge && (
              <div className="secure-note">
                <ShieldCheck size={14} /> Secure API connection · Payments are not enabled
              </div>
            )}
          </div>
        </div>
        {!otpChallenge && <p className="copyright">© 2026 PEERORBIT. All rights reserved.</p>}
      </section>
      {forgotOpen && (
        <div className="pg-forgot-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeForgotPassword(); }}>
          <section className="pg-forgot-modal" role="dialog" aria-modal="true" aria-labelledby="forgot-title">
            <button type="button" className="pg-forgot-close" onClick={closeForgotPassword} disabled={forgotBusy} aria-label="Close"><X size={19} /></button>
            <div className="pg-forgot-icon"><KeyRound size={22} /></div>
            <p className="eyebrow">ACCOUNT RECOVERY</p>
            <h2 id="forgot-title">{forgotStep === "email" ? "Forgot password?" : forgotStep === "otp" ? "Verify your email" : forgotStep === "password" ? "Create new password" : "Password updated"}</h2>
            <p className="pg-forgot-description">
              {forgotStep === "email" ? "Enter your registered email address to receive a reset code." : forgotStep === "otp" ? `Enter the 6-digit code sent to ${forgotEmail}.` : forgotStep === "password" ? "Choose a strong password you have not used before." : "Your password has been changed successfully. You can now sign in."}
            </p>
            {forgotStep === "email" && (
              <form onSubmit={handleForgotRequest}>
                <label className="field-label" htmlFor="forgotEmail">Email address</label>
                <div className="input-wrap"><Mail size={18} /><input id="forgotEmail" type="email" autoComplete="email" required value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} placeholder={isSignup ? "name@example.com" : "Enter email or User ID"} /></div>
                <button className="submit-button" type="submit" disabled={forgotBusy}>{forgotBusy ? "Sending code..." : "Send verification code"}<ArrowRight size={18} /></button>
              </form>
            )}
            {forgotStep === "otp" && (
              <form onSubmit={handleForgotVerify}>
                <label className="field-label" htmlFor="forgotOtp">6-digit verification code</label>
                <div className="input-wrap"><KeyRound size={18} /><input id="forgotOtp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={forgotOtp} onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Enter code" /></div>
                <button className="submit-button" type="submit" disabled={forgotBusy || forgotOtp.length !== 6}>{forgotBusy ? "Verifying code..." : "Verify code"}<ArrowRight size={18} /></button>
                <button className="pg-forgot-back" type="button" onClick={() => { setForgotStep("email"); setForgotMessage(""); }} disabled={forgotBusy}>Use a different email</button>
              </form>
            )}
            {forgotStep === "password" && (
              <form onSubmit={handleForgotComplete}>
                <label className="field-label" htmlFor="forgotNewPassword">New password</label>
                <div className="input-wrap"><LockKeyhole size={18} /><input id="forgotNewPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={forgotPassword} onChange={(e) => setForgotPassword(e.target.value)} placeholder="At least 8 characters" /></div>
                <label className="field-label" htmlFor="forgotConfirmPassword">Confirm new password</label>
                <div className="input-wrap"><LockKeyhole size={18} /><input id="forgotConfirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={forgotConfirmPassword} onChange={(e) => setForgotConfirmPassword(e.target.value)} placeholder="Enter password again" /></div>
                <button className="submit-button" type="submit" disabled={forgotBusy}>{forgotBusy ? "Updating password..." : "Change password"}<ArrowRight size={18} /></button>
              </form>
            )}
            {forgotStep === "success" && <button className="submit-button" type="button" onClick={() => { closeForgotPassword(); switchMode("signin"); setForm((current) => ({ ...current, email: forgotEmail, password: "" })); }}>Back to Sign In<ArrowRight size={18} /></button>}
            {forgotMessage && <div className="form-message" role="status" data-message-type={forgotMessageType}>{forgotMessage}</div>}
          </section>
        </div>
      )}
      <LegalDocumentModal type={legalDocType} onClose={() => setLegalDocType(null)} onSwitch={(next) => setLegalDocType(next)} />
    </main>
  );
}
