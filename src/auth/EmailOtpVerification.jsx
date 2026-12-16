import React, { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, VolumeX, MailCheck, KeyRound, AlertCircle, LockOpen, ArrowLeft } from "lucide-react";
import { API } from "../lib/api";
import "./EmailOtpVerification.css";

const SLOT_X = [34, 78, 122, 166, 210, 254];
const BLADE_TOP_Y = 144;
const BLADE_BOTTOM_Y = 180;
const SHEAR_Y = 142;
const PASTE_CASCADE_DELAY_MS = 60;

function digitToDepth(d) {
  if (d === "" || d === null || d === undefined) return 0;
  return 4 + (parseInt(d, 10) / 9) * 16;
}

function buildKeyBladePath(depths, topY = BLADE_TOP_Y, bottomY = BLADE_BOTTOM_Y) {
  let d = `M 12 ${topY + 6} L 18 ${topY}`;
  for (let i = 0; i < 6; i++) {
    const cx = SLOT_X[i];
    const depth = depths[i];
    const halfW = 11.5;
    d += ` L ${cx - halfW} ${topY}`;
    if (depth > 0.2) {
      d += ` L ${cx - 2.5} ${topY + depth} L ${cx + 2.5} ${topY + depth}`;
    } else {
      d += ` L ${cx} ${topY}`;
    }
    d += ` L ${cx + halfW} ${topY}`;
  }
  d += ` L 276 ${topY} L 276 ${bottomY} L 18 ${bottomY} L 12 ${bottomY - 6} Z`;
  return d;
}

function buildSpringPath(x, topY, bottomY) {
  const coils = 5;
  const step = (bottomY - topY) / coils;
  let d = `M ${x} ${topY}`;
  for (let i = 0; i < coils; i++) {
    const y1 = topY + i * step + step * 0.25;
    const y2 = topY + i * step + step * 0.75;
    d += ` L ${x - 6} ${y1} L ${x + 6} ${y2}`;
  }
  d += ` L ${x} ${bottomY}`;
  return d;
}

function buildKeyPinPath(cx, topY, bottomY) {
  return `M ${cx - 6.5} ${topY} H ${cx + 6.5} V ${bottomY - 5} L ${cx} ${bottomY} L ${cx - 6.5} ${bottomY - 5} Z`;
}

function formatTimer(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function EmailOtpVerification({
  email,
  challengeId,
  onVerify,
  onVerified,
  onBack,
}) {
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [inputStatus, setInputStatus] = useState(""); // "" | "error" | "expired"
  const [stageMode, setStageMode] = useState("cutting"); // "cutting" | "padlock" | "verified"
  const [lockOutcome, setLockOutcome] = useState("neutral"); // "neutral" | "error" | "expired" | "unlocked"
  const [scanIndex, setScanIndex] = useState(-1);
  const [pinStates, setPinStates] = useState(() =>
    Array.from({ length: 6 }, () => ({ splitY: 137, dropped: false }))
  );
  const [titleText, setTitleText] = useState("Verify your email");
  const [helper, setHelper] = useState({
    type: "",
    text: "Every digit cuts your key · Paste supported",
  });
  const [btnState, setBtnState] = useState("idle"); // "idle" | "ready" | "verifying" | "error" | "expired" | "success"
  const [btnLabel, setBtnLabel] = useState("Verify email & activate account");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(600);

  // Refs for 60fps animation & async lifecycle safety
  const digitsRef = useRef(["", "", "", "", "", ""]);
  const currentDepthsRef = useRef([0, 0, 0, 0, 0, 0]);
  const targetDepthsRef = useRef([0, 0, 0, 0, 0, 0]);
  const isBusyRef = useRef(false);
  const isVerifiedRef = useRef(false);
  const soundEnabledRef = useRef(true);
  const audioCtxRef = useRef(null);
  const particlesRef = useRef([]);
  const flashAlphaRef = useRef(0);
  const timersRef = useRef([]);

  const inputRefs = useRef([]);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const keyBladePathRef = useRef(null);
  const laserRefs = useRef([]);

  soundEnabledRef.current = soundEnabled;

  const schedule = useCallback((fn, delay) => {
    const id = window.setTimeout(fn, delay);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearScheduled = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  // Countdown timer synced to challengeId
  useEffect(() => {
    setSecondsLeft(600);
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [challengeId]);

  // Web Audio API synthesizer
  const ensureAudio = useCallback(() => {
    if (!soundEnabledRef.current) return null;
    try {
      if (!audioCtxRef.current) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume();
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playLaserCut = useCallback(
    (digit) => {
      const ac = ensureAudio();
      if (!ac) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "triangle";
      const baseFreq = 920 + digit * 90;
      osc.frequency.setValueAtTime(baseFreq * 1.4, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.62, now + 0.08);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    },
    [ensureAudio]
  );

  const playBackspace = useCallback(() => {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(490, now + 0.055);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }, [ensureAudio]);

  const playPinClick = useCallback(
    (isMatch, idx) => {
      const ac = ensureAudio();
      if (!ac) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "triangle";
      const freq = isMatch ? 660 + idx * 55 : 280;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + 0.055);
      gain.gain.setValueAtTime(0.085, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    },
    [ensureAudio]
  );

  const playErrorClunk = useCallback(() => {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.22);
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }, [ensureAudio]);

  const playSuccessPop = useCallback(() => {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const popOsc = ac.createOscillator();
    const popGain = ac.createGain();
    popOsc.type = "sine";
    popOsc.frequency.setValueAtTime(320, now);
    popOsc.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
    popGain.gain.setValueAtTime(0.13, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    popOsc.connect(popGain);
    popGain.connect(ac.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.12);

    [523.25, 659.25, 783.99, 1174.66].forEach((freq, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(freq, now + 0.06 + i * 0.03);
      g.gain.setValueAtTime(0.0001, now + 0.06 + i * 0.03);
      g.gain.linearRampToValueAtTime(0.05, now + 0.11 + i * 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      o.connect(g);
      g.connect(ac.destination);
      o.start(now + 0.06 + i * 0.03);
      o.stop(now + 0.9);
    });
  }, [ensureAudio]);

  // Canvas sparks & shatter spawners
  const spawnSparks = useCallback((slotIdx) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const scaleX = rect.width / 346;
    const scaleY = rect.height / 238;
    const originX = 40 + SLOT_X[slotIdx] * scaleX;
    const originY = 40 + (BLADE_TOP_Y + targetDepthsRef.current[slotIdx] * 0.45) * scaleY;

    for (let i = 0; i < 16; i++) {
      const angle = -Math.PI * (0.15 + Math.random() * 0.7);
      const speed = 1.8 + Math.random() * 4.2;
      particlesRef.current.push({
        type: "spark",
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        life: 1,
        decay: 0.032 + Math.random() * 0.035,
        size: 1.5 + Math.random() * 2.2,
        color: Math.random() > 0.35 ? "#F4D36A" : "#FFF5D7",
      });
    }
  }, []);

  const spawnLockShatter = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    flashAlphaRef.current = 0.8;

    const colors = ["#F4D36A", "#D4AF37", "#FFF5D7", "#8F6B19", "#10B981", "#211936"];
    for (let i = 0; i < 46; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 7.5;
      particlesRef.current.push({
        type: "shard",
        x: cx + (Math.random() - 0.5) * 90,
        y: cy + (Math.random() - 0.5) * 60,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.28,
        size: 7 + Math.random() * 14,
        life: 1,
        decay: 0.015 + Math.random() * 0.014,
        color: colors[i % colors.length],
        emeraldEdge: i % 3 === 0,
      });
    }
  }, []);

  const pulseLaser = useCallback((slotIdx) => {
    const beam = laserRefs.current[slotIdx];
    if (!beam) return;
    beam.style.transition = "none";
    beam.setAttribute("opacity", "1");
    beam.setAttribute("height", String(92 + targetDepthsRef.current[slotIdx]));
    window.requestAnimationFrame(() => {
      beam.style.transition = "opacity 0.25s ease-out";
      beam.setAttribute("opacity", "0");
    });
  }, []);

  // 60fps key-blade morph + particle canvas loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    if (keyBladePathRef.current) {
      keyBladePathRef.current.setAttribute("d", buildKeyBladePath(currentDepthsRef.current));
    }

    let rafId = 0;
    const tick = () => {
      let changed = false;
      for (let i = 0; i < 6; i++) {
        const diff = targetDepthsRef.current[i] - currentDepthsRef.current[i];
        if (Math.abs(diff) > 0.05) {
          currentDepthsRef.current[i] += diff * 0.24;
          changed = true;
        } else if (currentDepthsRef.current[i] !== targetDepthsRef.current[i]) {
          currentDepthsRef.current[i] = targetDepthsRef.current[i];
          changed = true;
        }
      }
      if (changed && keyBladePathRef.current) {
        keyBladePathRef.current.setAttribute("d", buildKeyBladePath(currentDepthsRef.current));
      }

      const rect = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);

      if (flashAlphaRef.current > 0.01) {
        const grad = ctx.createRadialGradient(
          rect.width / 2,
          rect.height / 2,
          10,
          rect.width / 2,
          rect.height / 2,
          170
        );
        grad.addColorStop(0, `rgba(110, 231, 183, ${flashAlphaRef.current})`);
        grad.addColorStop(0.5, `rgba(16, 185, 129, ${flashAlphaRef.current * 0.4})`);
        grad.addColorStop(1, "rgba(16, 185, 129, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, rect.width, rect.height);
        flashAlphaRef.current *= 0.91;
      }

      const list = particlesRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.type === "spark" ? 0.18 : 0.14;
        p.life -= p.decay;

        if (p.life <= 0) {
          list.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        if (p.type === "spark") {
          ctx.fillStyle = p.color;
          ctx.shadowColor = "#D4AF37";
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        } else {
          p.rot += p.vrot;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(0, -p.size * 0.65);
          ctx.lineTo(p.size * 0.58, p.size * 0.5);
          ctx.lineTo(-p.size * 0.55, p.size * 0.35);
          ctx.closePath();
          ctx.fill();
          if (p.emeraldEdge) {
            ctx.strokeStyle = "#34D399";
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    inputRefs.current[0]?.focus();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resizeCanvas);
      clearScheduled();
    };
  }, [clearScheduled]);

  const setDigitAt = useCallback(
    (idx, val, animateFx = true) => {
      const next = [...digitsRef.current];
      next[idx] = val;
      digitsRef.current = next;
      setDigits(next);
      setInputStatus("");

      targetDepthsRef.current[idx] = digitToDepth(val);

      if (animateFx && val !== "") {
        pulseLaser(idx);
        spawnSparks(idx);
        playLaserCut(parseInt(val, 10));
      }

      const allFilled = next.every((d) => d !== "");
      if (!isBusyRef.current && !isVerifiedRef.current) {
        setBtnState(allFilled ? "ready" : "idle");
        setBtnLabel("Verify email & activate account");
      }
    },
    [playLaserCut, pulseLaser, spawnSparks]
  );

  // Verify code against App.jsx handler or backend API
  const runVerification = useCallback(
    async (explicitCode) => {
      if (isBusyRef.current || isVerifiedRef.current) return;
      const code = explicitCode || digitsRef.current.join("");
      if (!/^\d{6}$/.test(code)) return;

      isBusyRef.current = true;
      inputRefs.current.forEach((el) => el?.blur());

      setBtnState("verifying");
      setBtnLabel("Verifying key...");
      setHelper({ type: "", text: "The pins are testing your key..." });
      setLockOutcome("neutral");
      setScanIndex(-1);
      setPinStates(Array.from({ length: 6 }, () => ({ splitY: 137, dropped: false })));
      setStageMode("padlock");

      let result;
      try {
        if (typeof onVerify === "function") {
          result = await onVerify(code);
        } else {
          const response = await fetch(`${API}/auth/verify-registration`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeId, code }),
          });
          const data = await response.json().catch(() => ({}));
          result =
            response.ok && data.success && data.token && data.user
              ? { success: true, session: { token: data.token, user: data.user } }
              : { success: false, message: data.message || "Invalid verification code." };
        }
      } catch (err) {
        result = { success: false, message: err?.message || "Verification failed." };
      }

      const isValid = Boolean(result?.success && result?.session);
      const isExpired = !isValid && /expired/i.test(result?.message || "");

      for (let i = 0; i < 6; i++) {
        schedule(() => {
          const offset = i % 2 === 0 ? 8 : -8;
          const splitY = isValid ? SHEAR_Y : SHEAR_Y + offset;
          setScanIndex(i);
          setPinStates((prev) => {
            const next = [...prev];
            next[i] = { splitY, dropped: true };
            return next;
          });
          playPinClick(isValid, i);

          if (i === 5) {
            schedule(() => {
              setScanIndex(-1);
              if (isValid) {
                isVerifiedRef.current = true;
                setLockOutcome("unlocked");
                setBtnState("verifying-success");

                schedule(() => {
                  playSuccessPop();
                }, 140);

                schedule(() => {
                  spawnLockShatter();
                  setStageMode("verified");
                  setTitleText("Email verified");
                  setHelper({ type: "success", text: "Perfect fit · Your account is active" });
                  setBtnState("success");
                  setBtnLabel("Continue to Dashboard");
                  isBusyRef.current = false;

                  schedule(() => {
                    onVerified?.(result.session);
                  }, 1150);
                }, 620);
              } else {
                playErrorClunk();
                setLockOutcome(isExpired ? "expired" : "error");
                setTitleText(isExpired ? "Code expired" : "That key didn't fit");
                setHelper({
                  type: isExpired ? "expired" : "error",
                  text:
                    result?.message ||
                    (isExpired
                      ? "This code has expired. Go back to request a new one."
                      : "Wrong verification code · Check your inbox and try again"),
                });
                setBtnState(isExpired ? "expired" : "error");
                setBtnLabel(isExpired ? "Code Expired" : "Didn't fit");

                schedule(() => {
                  setStageMode("cutting");
                  setLockOutcome("neutral");
                  setInputStatus(isExpired ? "expired" : "error");

                  schedule(() => {
                    const empty = ["", "", "", "", "", ""];
                    digitsRef.current = empty;
                    setDigits(empty);
                    setInputStatus("");
                    targetDepthsRef.current = [0, 0, 0, 0, 0, 0];
                    isBusyRef.current = false;
                    setBtnState("idle");
                    setBtnLabel("Verify email & activate account");
                    inputRefs.current[0]?.focus();
                  }, 560);
                }, 1650);
              }
            }, 220);
          }
        }, 160 + i * 145);
      }
    },
    [challengeId, onVerified, onVerify, playErrorClunk, playPinClick, playSuccessPop, schedule, spawnLockShatter]
  );

  const cascadePasteCode = useCallback(
    (code) => {
      if (isBusyRef.current || isVerifiedRef.current) return;
      isBusyRef.current = true;

      const empty = ["", "", "", "", "", ""];
      digitsRef.current = empty;
      setDigits(empty);
      setInputStatus("");
      targetDepthsRef.current = [0, 0, 0, 0, 0, 0];

      code.split("").forEach((ch, idx) => {
        schedule(() => {
          inputRefs.current[idx]?.focus();
          setDigitAt(idx, ch, true);
          if (idx === code.length - 1) {
            isBusyRef.current = false;
            if (code.length === 6) {
              setBtnState("ready");
              schedule(() => runVerification(code), 240);
            }
          }
        }, (idx + 1) * PASTE_CASCADE_DELAY_MS);
      });
    },
    [runVerification, schedule, setDigitAt]
  );

  const handleInputChange = (idx, e) => {
    if (isBusyRef.current || isVerifiedRef.current) return;
    const raw = e.target.value.replace(/\D/g, "");
    if (!raw) {
      setDigitAt(idx, "", false);
      return;
    }
    if (raw.length > 1) {
      cascadePasteCode(raw.slice(0, 6));
      return;
    }
    setDigitAt(idx, raw[0], true);
    if (idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    } else if (digitsRef.current.every((d) => d !== "")) {
      schedule(() => {
        if (!isBusyRef.current && digitsRef.current.every((d) => d !== "")) {
          runVerification();
        }
      }, 240);
    }
  };

  const handleKeyDown = (idx, e) => {
    if (isBusyRef.current) {
      e.preventDefault();
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      if (digitsRef.current[idx] !== "") {
        setDigitAt(idx, "", false);
        playBackspace();
      } else if (idx > 0) {
        setDigitAt(idx - 1, "", false);
        inputRefs.current[idx - 1]?.focus();
        playBackspace();
      }
    } else if (e.key === "ArrowLeft" && idx > 0) {
      e.preventDefault();
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowRight" && idx < 5) {
      e.preventDefault();
      inputRefs.current[idx + 1]?.focus();
    } else if (e.key === "Enter" && digitsRef.current.every((d) => d !== "")) {
      runVerification();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    if (isBusyRef.current || isVerifiedRef.current) return;
    const pasted = (e.clipboardData || window.clipboardData)
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);
    if (pasted) cascadePasteCode(pasted);
  };

  const padlockBladePath = buildKeyBladePath(targetDepthsRef.current, 174, 198);

  return (
    <div className="pg-otp-shell">
      {/* Top-right sound toggle */}
      <button
        type="button"
        className={`pg-otp-sound-btn${soundEnabled ? "" : " muted"}`}
        aria-label={soundEnabled ? "Mute sound effects" : "Unmute sound effects"}
        title={soundEnabled ? "Mute sound" : "Unmute sound"}
        onClick={() => setSoundEnabled((prev) => !prev)}
      >
        {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
      </button>

      {/* PEERGOLD Security Pill */}
      <div className="pg-otp-pill">
        <MailCheck size={14} />
        <span>PEERGOLD ACCOUNT SECURITY</span>
      </div>

      {/* Heading & Recipient */}
      <h2 className="pg-otp-heading">{titleText}</h2>
      <p className="pg-otp-sub">
        We sent a 6-digit verification code to <strong>{email}</strong>
      </p>

      {/* PEERGOLD Expiration Bar */}
      <div className="pg-otp-timer-bar">
        <span className="pg-otp-timer-label">CODE EXPIRES IN</span>
        <strong className={secondsLeft <= 60 ? "low" : ""}>{formatTimer(secondsLeft)}</strong>
      </div>

      {/* Interactive Key-Cutting & Pin-Tumbler Lock Stage */}
      <div ref={stageRef} className="pg-otp-stage">
        <canvas ref={canvasRef} className="pg-otp-canvas" />

        {/* 6 Segmented OTP Inputs */}
        <div className={`pg-otp-inputs-layer${stageMode !== "cutting" ? " hidden" : ""}`}>
          <div className="pg-otp-row">
            {digits.map((digit, idx) => (
              <input
                key={idx}
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                type="text"
                inputMode="numeric"
                maxLength={1}
                autoComplete={idx === 0 ? "one-time-code" : "off"}
                aria-label={`Verification digit ${idx + 1}`}
                value={digit}
                disabled={isBusyRef.current || isVerifiedRef.current}
                className={[
                  "pg-otp-digit",
                  digit !== "" ? "filled" : "",
                  inputStatus,
                ]
                  .filter(Boolean)
                  .join(" ")}
                onChange={(e) => handleInputChange(idx, e)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
                onPaste={handlePaste}
              />
            ))}
          </div>
        </div>

        {/* Stage 1: Laser Guide Lines & Golden Brass Key */}
        <svg
          className={`pg-otp-key-svg${stageMode !== "cutting" ? " hidden" : ""}`}
          viewBox="0 0 346 238"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="pgBrassBlade" x1="0" y1="138" x2="0" y2="184" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFF5D7" />
              <stop offset="22%" stopColor="#F4D36A" />
              <stop offset="50%" stopColor="#FFFBEB" />
              <stop offset="76%" stopColor="#D4AF37" />
              <stop offset="100%" stopColor="#8F6B19" />
            </linearGradient>
            <linearGradient id="pgBrassGroove" x1="0" y1="162" x2="0" y2="174" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#705110" />
              <stop offset="50%" stopColor="#B89028" />
              <stop offset="100%" stopColor="#F4D36A" />
            </linearGradient>
            <radialGradient id="pgBrassBow" cx="40%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#FFFBEB" />
              <stop offset="36%" stopColor="#F4D36A" />
              <stop offset="78%" stopColor="#B89028" />
              <stop offset="100%" stopColor="#6E4E10" />
            </radialGradient>
            <linearGradient id="pgLaserGrad" x1="0" y1="54" x2="0" y2="165" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#D4AF37" stopOpacity="0.08" />
              <stop offset="45%" stopColor="#F4D36A" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#FFF5D7" stopOpacity="1" />
            </linearGradient>
            <filter id="pgKeyShadow" x="-10%" y="-15%" width="120%" height="145%">
              <feDropShadow dx="0" dy="10" stdDeviation="7" floodColor="#000000" floodOpacity="0.6" />
            </filter>
            <filter id="pgLaserGlow" x="-50%" y="-10%" width="200%" height="120%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* 6 Vertical Dashed Guide Lines */}
          <g stroke="rgba(215, 189, 117, 0.28)" strokeWidth="1.5" strokeDasharray="3.5 3.5" strokeLinecap="round">
            {SLOT_X.map((x) => (
              <line key={x} x1={x} y1="58" x2={x} y2="144" />
            ))}
          </g>

          {/* 6 Laser Cut Beams */}
          <g filter="url(#pgLaserGlow)">
            {SLOT_X.map((x, idx) => (
              <rect
                key={x}
                ref={(el) => {
                  laserRefs.current[idx] = el;
                }}
                x={x - 2}
                y="54"
                width="4"
                height="96"
                rx="2"
                fill="url(#pgLaserGrad)"
                opacity="0"
              />
            ))}
          </g>

          {/* Golden Key Assembly */}
          <g filter="url(#pgKeyShadow)">
            <path
              ref={keyBladePathRef}
              d={buildKeyBladePath([0, 0, 0, 0, 0, 0])}
              fill="url(#pgBrassBlade)"
              stroke="#9A741B"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <rect x="20" y="166" width="256" height="6.5" rx="3.2" fill="url(#pgBrassGroove)" opacity="0.88" />
            <line x1="22" y1="173.5" x2="274" y2="173.5" stroke="#FFF5D7" strokeWidth="0.9" opacity="0.65" />
            <rect x="275" y="138" width="9" height="48" rx="3.5" fill="url(#pgBrassBlade)" stroke="#8F6B19" strokeWidth="1.1" />
            <g transform="translate(284, 162)">
              <circle cx="24" cy="-16" r="14" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="24" cy="16" r="14" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="38" cy="0" r="15" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="14" cy="0" r="14" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="24" cy="0" r="11" fill="url(#pgBrassBow)" />
              <circle cx="24" cy="-16" r="5" fill="#171226" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="24" cy="16" r="5" fill="#171226" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="38" cy="0" r="5.5" fill="#171226" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="23" cy="0" r="3.5" fill="#FFF5D7" stroke="#9A741B" strokeWidth="1" />
            </g>
          </g>
        </svg>

        {/* Stage 2: Cutaway Padlock & Pin-Tumbler Verification */}
        <div
          className={[
            "pg-otp-padlock-layer",
            stageMode === "padlock" ? "visible" : "",
            lockOutcome === "error" || lockOutcome === "expired" ? "shake" : "",
            lockOutcome === "unlocked" ? "unlocked" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <svg width="346" height="238" viewBox="0 0 346 238" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="pgShackleGrad" x1="80" y1="16" x2="210" y2="85" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFF5D7" />
                <stop offset="30%" stopColor="#D4AF37" />
                <stop offset="55%" stopColor="#FFFBEB" />
                <stop offset="85%" stopColor="#A77B16" />
                <stop offset="100%" stopColor="#6E4E10" />
              </linearGradient>
              <linearGradient id="pgLockBodyGrad" x1="16" y1="68" x2="274" y2="214" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#F4D36A" />
                <stop offset="24%" stopColor="#D4AF37" />
                <stop offset="50%" stopColor="#FFF5D7" />
                <stop offset="78%" stopColor="#B89028" />
                <stop offset="100%" stopColor="#7A5812" />
              </linearGradient>
              <linearGradient id="pgLockRecess" x1="0" y1="86" x2="0" y2="196" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#120E1E" />
                <stop offset="50%" stopColor="#1B152B" />
                <stop offset="100%" stopColor="#0B0914" />
              </linearGradient>
              <linearGradient id="pgDriverPin" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#A9A3BA" />
                <stop offset="40%" stopColor="#FFF5D7" />
                <stop offset="75%" stopColor="#D6D0E4" />
                <stop offset="100%" stopColor="#6F6980" />
              </linearGradient>
              <linearGradient id="pgKeyPin" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#9A741B" />
                <stop offset="40%" stopColor="#FFF5D7" />
                <stop offset="75%" stopColor="#F4D36A" />
                <stop offset="100%" stopColor="#6E4E10" />
              </linearGradient>
              <filter id="pgLockShadow" x="-10%" y="-10%" width="125%" height="130%">
                <feDropShadow dx="0" dy="14" stdDeviation="12" floodColor="#000000" floodOpacity="0.68" />
              </filter>
            </defs>

            {/* Shackle */}
            <g className="pg-otp-shackle">
              <path
                d="M90 80 V52 C90 22 114 10 144 10 C174 10 198 22 198 52 V80"
                stroke="url(#pgShackleGrad)"
                strokeWidth="18"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M90 78 V52 C90 26 112 14 144 14 C176 14 198 26 198 52 V78"
                stroke="#FFFBEB"
                strokeWidth="3"
                strokeLinecap="round"
                opacity="0.55"
                fill="none"
              />
            </g>

            {/* Protruding Key Bow */}
            <g className="pg-otp-lock-bow" transform="translate(274, 150)">
              <rect x="-4" y="-12" width="12" height="24" rx="3" fill="url(#pgBrassBlade)" stroke="#8F6B19" strokeWidth="1" />
              <circle cx="24" cy="-15" r="13" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="24" cy="15" r="13" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="37" cy="0" r="14" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="14" cy="0" r="13" fill="url(#pgBrassBow)" stroke="#8F6B19" strokeWidth="1.2" />
              <circle cx="24" cy="0" r="10" fill="url(#pgBrassBow)" />
              <circle cx="24" cy="-15" r="4.6" fill="#171226" stroke="#8F6B19" strokeWidth="1.1" />
              <circle cx="24" cy="15" r="4.6" fill="#171226" stroke="#8F6B19" strokeWidth="1.1" />
              <circle cx="37" cy="0" r="5" fill="#171226" stroke="#8F6B19" strokeWidth="1.1" />
              <circle cx="23" cy="0" r="3" fill="#FFF5D7" stroke="#9A741B" strokeWidth="1" />
            </g>

            {/* Padlock Body */}
            <g filter="url(#pgLockShadow)">
              <rect x="12" y="70" width="264" height="148" rx="22" fill="url(#pgLockBodyGrad)" stroke="#8F6B19" strokeWidth="1.6" />
              <rect x="16" y="74" width="256" height="140" rx="18" fill="none" stroke="#FFFBEB" strokeWidth="1.5" opacity="0.55" />
              <circle cx="26" cy="84" r="3.2" fill="#9A741B" stroke="#FFF5D7" strokeWidth="0.8" />
              <circle cx="262" cy="84" r="3.2" fill="#9A741B" stroke="#FFF5D7" strokeWidth="0.8" />
              <circle cx="26" cy="204" r="3.2" fill="#9A741B" stroke="#FFF5D7" strokeWidth="0.8" />
              <circle cx="262" cy="204" r="3.2" fill="#9A741B" stroke="#FFF5D7" strokeWidth="0.8" />
            </g>

            {/* Cutaway Window */}
            <rect x="22" y="88" width="244" height="108" rx="12" fill="url(#pgLockRecess)" stroke="#6E4E10" strokeWidth="2" />
            <rect
              x="22"
              y="88"
              width="244"
              height="108"
              rx="12"
              fill={
                lockOutcome === "unlocked"
                  ? "#10B981"
                  : lockOutcome === "error"
                  ? "#F43F5E"
                  : lockOutcome === "expired"
                  ? "#F59E0B"
                  : "transparent"
              }
              opacity={lockOutcome === "neutral" ? 0 : 0.25}
              style={{ transition: "fill 0.3s ease, opacity 0.3s ease" }}
            />

            {/* Scanner Beam */}
            <rect
              x={scanIndex >= 0 ? SLOT_X[scanIndex] - 20 : 22}
              y="90"
              width="40"
              height="104"
              rx="6"
              fill="#F4D36A"
              opacity={scanIndex >= 0 ? 0.16 : 0}
              style={{ transition: "x 0.18s ease, opacity 0.18s ease" }}
            />

            {/* 6 Pin-Tumbler Chambers */}
            <g>
              {SLOT_X.map((cx, i) => {
                const notchY = 174 + targetDepthsRef.current[i];
                const { splitY, dropped } = pinStates[i];
                const driverTop = dropped ? splitY - 15 : 122;
                const keyPinTop = dropped ? splitY + 1 : 138;
                const keyPinBottom = dropped ? notchY : 162;

                return (
                  <g key={cx}>
                    <rect x={cx - 9} y="105" width="18" height="70" rx="4" fill="#0B0914" opacity="0.85" />
                    <text x={cx} y="102" textAnchor="middle" fill="#FFF5D7" fontSize="11" fontWeight="700">
                      {digits[i]}
                    </text>
                    <path
                      d={buildSpringPath(cx, 108, driverTop)}
                      stroke="#D7BD75"
                      strokeWidth="1.4"
                      fill="none"
                    />
                    <rect
                      x={cx - 6.5}
                      y={driverTop}
                      width="13"
                      height="15"
                      rx="2.5"
                      fill="url(#pgDriverPin)"
                      style={{ transition: "y 0.24s cubic-bezier(0.34, 1.4, 0.64, 1)" }}
                    />
                    <path d={buildKeyPinPath(cx, keyPinTop, keyPinBottom)} fill="url(#pgKeyPin)" />
                  </g>
                );
              })}
            </g>

            {/* Shear Line */}
            <line
              x1="24"
              y1={SHEAR_Y}
              x2="264"
              y2={SHEAR_Y}
              stroke={
                lockOutcome === "unlocked"
                  ? "#34D399"
                  : lockOutcome === "error"
                  ? "#FB7185"
                  : "#D7BD75"
              }
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity={lockOutcome === "unlocked" ? 1 : 0.72}
              style={{ transition: "stroke 0.3s ease, opacity 0.3s ease" }}
            />

            {/* Inserted Key Silhouette */}
            <path d={padlockBladePath} fill="url(#pgBrassBlade)" stroke="#8F6B19" strokeWidth="1" opacity="0.95" />
            <path d="M26 92 H262 V106 L26 122 Z" fill="#FFFFFF" opacity="0.06" pointerEvents="none" />
          </svg>
        </div>

        {/* Stage 3: Verified Seal Badge */}
        <div className={`pg-otp-verified-layer${stageMode === "verified" ? " visible" : ""}`}>
          <div className="pg-otp-verified-badge">
            <svg width="118" height="118" viewBox="0 0 120 120" fill="none">
              <defs>
                <radialGradient id="pgSealGrad" cx="35%" cy="28%" r="72%">
                  <stop offset="0%" stopColor="#6EE7B7" />
                  <stop offset="35%" stopColor="#10B981" />
                  <stop offset="85%" stopColor="#059669" />
                  <stop offset="100%" stopColor="#047857" />
                </radialGradient>
                <linearGradient id="pgSealGloss" x1="60" y1="12" x2="60" y2="62" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.5" />
                  <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M60 6 L69.8 14.2 L82.6 12.1 L88.2 23.6 L100.8 26.8 L101.2 39.6 L111.4 47.4 L106.8 59.4 L112.9 70.7 L103.9 79.8 L105.2 92.6 L93.2 97.4 L89.2 109.7 L76.4 109.2 L67.9 118.8 L56.2 113.4 L44.5 118.8 L36 109.2 L23.2 109.7 L19.2 97.4 L7.2 92.6 L8.5 79.8 L-0.5 70.7 L5.6 59.4 L1 47.4 L11.2 39.6 L11.6 26.8 L24.2 23.6 L29.8 12.1 L42.6 14.2 Z"
                transform="translate(3.5, 0) scale(0.94)"
                fill="url(#pgSealGrad)"
                stroke="#A7F3D0"
                strokeWidth="2"
              />
              <circle cx="60" cy="60" r="41" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
              <ellipse cx="60" cy="37" rx="32" ry="18" fill="url(#pgSealGloss)" />
              <path
                className="pg-otp-check-path"
                d="M41 61.5 L53.5 74 L79.5 47"
                stroke="#FFFFFF"
                strokeWidth="8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="pg-otp-verified-label">Email Verified</div>
        </div>
      </div>

      {/* Helper / Diagnostic Status Line */}
      <div className={`pg-otp-helper${helper.type ? ` ${helper.type}` : ""}`}>
        {helper.type === "error" || helper.type === "expired" ? (
          <AlertCircle size={15} />
        ) : helper.type === "success" ? (
          <LockOpen size={15} />
        ) : (
          <KeyRound size={15} />
        )}
        <span>{helper.text}</span>
      </div>

      {/* Primary CTA Button */}
      <button
        type="button"
        className={`pg-otp-verify-btn ${btnState}`}
        disabled={btnState !== "ready"}
        onClick={() => runVerification()}
      >
        {btnState === "verifying" && <span className="pg-otp-spinner" />}
        <span>{btnLabel}</span>
      </button>

      {/* Change Email / Back Link */}
      <button type="button" className="pg-otp-back-btn" onClick={onBack}>
        <ArrowLeft size={14} />
        <span>Change email / Back to registration</span>
      </button>
    </div>
  );
}