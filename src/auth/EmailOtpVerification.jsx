import React, { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, VolumeX, MailCheck, KeyRound, AlertCircle, LockOpen, ArrowLeft, ClipboardPaste } from "lucide-react";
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

const INITIAL_KEY_BLADE_PATH = buildKeyBladePath([0, 0, 0, 0, 0, 0]);

/* Isolated timer bar so 1s ticks never re-render the 6 OTP inputs or key SVG */
const OtpTimerBar = React.memo(function OtpTimerBar({ challengeId }) {
  const [secondsLeft, setSecondsLeft] = useState(600);
  useEffect(() => {
    setSecondsLeft(600);
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [challengeId]);

  return (
    <div className="pg-otp-timer-bar">
      <span className="pg-otp-timer-label">CODE EXPIRES IN</span>
      <strong className={secondsLeft <= 60 ? "low" : ""}>{formatTimer(secondsLeft)}</strong>
    </div>
  );
});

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
  const [btnState, setBtnState] = useState("idle"); // "idle" | "ready" | "verifying" | "verifying-success" | "error" | "expired" | "success"
  const [btnLabel, setBtnLabel] = useState("Verify email & activate account");
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Refs for demand-driven 60fps animation & async lifecycle safety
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
  const canvasSizeRef = useRef({ w: 0, h: 0 });
  const startLoopRef = useRef(null);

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

  // Canvas sparks & shatter spawners (Midnight Indigo × Molten Saffron FX)
  const spawnSparks = useCallback((slotIdx) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const scaleX = rect.width / 346;
    const scaleY = rect.height / 238;
    const originX = 40 + SLOT_X[slotIdx] * scaleX;
    const originY = 40 + (BLADE_TOP_Y + targetDepthsRef.current[slotIdx] * 0.45) * scaleY;

    const sparkPalette = ["#FFBA2B", "#FFE08A", "#7C8AFF"];
    for (let i = 0; i < 12; i++) {
      const angle = -Math.PI * (0.15 + Math.random() * 0.7);
      const speed = 1.8 + Math.random() * 4.2;
      const color = i % 5 === 0 ? sparkPalette[2] : i % 2 === 0 ? sparkPalette[0] : sparkPalette[1];
      particlesRef.current.push({
        type: "spark",
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        life: 1,
        decay: 0.036 + Math.random() * 0.035,
        size: 1.5 + Math.random() * 2.1,
        color,
        glow: i % 5 === 0 ? "rgba(79,91,255,0.42)" : "rgba(255,186,43,0.45)",
      });
    }
    startLoopRef.current?.();
  }, []);

  const spawnLockShatter = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    flashAlphaRef.current = 0.8;

    const colors = ["#FFBA2B", "#FFE08A", "#D47B00", "#4F5BFF", "#7C8AFF", "#42D99A", "#0D122B"];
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
    startLoopRef.current?.();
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

  // Demand-driven 60fps key-blade morph + particle canvas loop (0% CPU when idle)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvasSizeRef.current = { w: rect.width, h: rect.height };
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    if (keyBladePathRef.current) {
      keyBladePathRef.current.setAttribute("d", buildKeyBladePath(currentDepthsRef.current));
    }

    let rafId = 0;
    let running = false;
    const tick = () => {
      let morphing = false;
      for (let i = 0; i < 6; i++) {
        const diff = targetDepthsRef.current[i] - currentDepthsRef.current[i];
        if (Math.abs(diff) > 0.08) {
          currentDepthsRef.current[i] += diff * 0.28;
          morphing = true;
        } else if (currentDepthsRef.current[i] !== targetDepthsRef.current[i]) {
          currentDepthsRef.current[i] = targetDepthsRef.current[i];
          morphing = true;
        }
      }
      if (morphing && keyBladePathRef.current) {
        keyBladePathRef.current.setAttribute("d", buildKeyBladePath(currentDepthsRef.current));
      }

      const { w, h } = canvasSizeRef.current;
      const list = particlesRef.current;
      const hasFlash = flashAlphaRef.current > 0.01;
      const hasParticles = list.length > 0;

      if (hasFlash || hasParticles) {
        ctx.clearRect(0, 0, w, h);

        if (hasFlash) {
          const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 170);
          grad.addColorStop(0, `rgba(66, 217, 154, ${flashAlphaRef.current})`);
          grad.addColorStop(0.5, `rgba(16, 185, 129, ${flashAlphaRef.current * 0.38})`);
          grad.addColorStop(1, "rgba(79, 91, 255, 0)");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
          flashAlphaRef.current *= 0.9;
        }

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

          ctx.globalAlpha = Math.max(0, p.life);
          if (p.type === "spark") {
            // Fast double-circle halo instead of slow CPU shadowBlur
            ctx.fillStyle = p.glow || "rgba(255,186,43,0.45)";
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * 2.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.save();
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
              ctx.strokeStyle = "#42D99A";
              ctx.lineWidth = 1.4;
              ctx.stroke();
            }
            ctx.restore();
          }
        }
        ctx.globalAlpha = 1;
        if (!hasParticles && flashAlphaRef.current <= 0.01) {
          ctx.clearRect(0, 0, w, h);
        }
      }

      if (morphing || particlesRef.current.length > 0 || flashAlphaRef.current > 0.01) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const startLoop = () => {
      if (running) return;
      running = true;
      rafId = window.requestAnimationFrame(tick);
    };
    startLoopRef.current = startLoop;

    inputRefs.current[0]?.focus();

    return () => {
      running = false;
      startLoopRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resizeCanvas);
      clearScheduled();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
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
      startLoopRef.current?.();

      if (animateFx && val !== "") {
        pulseLaser(idx);
        spawnSparks(idx);
        // Defer audio init so first keypress stays completely non-blocking
        window.setTimeout(() => playLaserCut(parseInt(val, 10)), 0);
      }

      const allFilled = next.every((d) => d !== "");
      if (!isBusyRef.current && !isVerifiedRef.current) {
        const nextBtn = allFilled ? "ready" : "idle";
        setBtnState((prev) => (prev === nextBtn ? prev : nextBtn));
        setBtnLabel((prev) => (prev === "Verify email & activate account" ? prev : "Verify email & activate account"));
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
                    startLoopRef.current?.();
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
      startLoopRef.current?.();

      code.split("").forEach((ch, idx) => {
        schedule(() => {
          setDigitAt(idx, ch, true);
          if (idx === code.length - 1) {
            inputRefs.current[idx]?.focus();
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

  const handleClipboardPasteClick = async () => {
    if (isBusyRef.current || isVerifiedRef.current || inputsDisabled) return;
    try {
      let clipText = "";
      if (navigator.clipboard?.readText) {
        clipText = await navigator.clipboard.readText();
      } else {
        inputRefs.current[0]?.focus();
        try { document.execCommand("paste"); } catch { /* ignore */ }
        return;
      }
      const pasted = String(clipText || "").replace(/\D/g, "").slice(0, 6);
      if (!pasted) {
        setHelper({ type: "error", text: "No verification digits found in clipboard." });
        return;
      }
      cascadePasteCode(pasted);
    } catch {
      inputRefs.current[0]?.focus();
      try {
        if (document.execCommand("paste")) return;
      } catch { /* ignore */ }
      setHelper({ type: "", text: "Tap & hold the first box to paste your code." });
    }
  };

  const padlockBladePath = stageMode === "padlock" ? buildKeyBladePath(targetDepthsRef.current, 174, 198) : INITIAL_KEY_BLADE_PATH;
  const inputsDisabled = stageMode !== "cutting" || btnState === "success" || btnState === "verifying" || btnState === "verifying-success";

  return (
    <div className="pg-otp-shell" data-theme="midnight-indigo" data-border="antique-bronze" data-power="balanced">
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

      {/* PEERORBIT Security Pill */}
      <div className="pg-otp-pill">
        <MailCheck size={14} />
        <span>PEERORBIT ACCOUNT SECURITY</span>
      </div>

      {/* Heading & Recipient */}
      <h2 className="pg-otp-heading">{titleText}</h2>
      <p className="pg-otp-sub">
        We sent a 6-digit verification code to <strong>{email}</strong>
      </p>

      {/* PEERORBIT Expiration Bar (isolated memoized timer prevents input re-renders) */}
      <OtpTimerBar challengeId={challengeId} />

      {/* Interactive Key-Cutting & Pin-Tumbler Lock Stage */}
      <div ref={stageRef} className="pg-otp-stage">
        <canvas ref={canvasRef} className="pg-otp-canvas" />

        {/* 6 Segmented OTP Inputs + Paste Button */}
        <div className={`pg-otp-inputs-layer${stageMode !== "cutting" ? " hidden" : ""}`}>
          <div className="pg-otp-inputs-wrap">
            <div className="pg-otp-row">
              {digits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    inputRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete={idx === 0 ? "one-time-code" : "off"}
                  aria-label={`Verification digit ${idx + 1}`}
                  value={digit}
                  disabled={inputsDisabled}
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
                  onFocus={(e) => e.target.select()}
                />
              ))}
            </div>
            <button
              type="button"
              className="pg-otp-paste-btn"
              onPointerDown={(e) => e.preventDefault()}
              onClick={handleClipboardPasteClick}
              disabled={inputsDisabled}
              title="Paste 6-digit code from clipboard"
            >
              <ClipboardPaste size={13} />
              <span>Paste</span>
            </button>
          </div>
        </div>

        {/* Stage 1: Indigo-Plasma Laser Guide Lines & Molten Saffron Key */}
        <svg
          className={`pg-otp-key-svg${stageMode !== "cutting" ? " hidden" : ""}`}
          viewBox="0 0 346 238"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="pgBrassBlade" x1="0" y1="138" x2="0" y2="184" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFE8A3" />
              <stop offset="22%" stopColor="#FFBA2B" />
              <stop offset="50%" stopColor="#FFF5D6" />
              <stop offset="76%" stopColor="#D47B00" />
              <stop offset="100%" stopColor="#5C3D1E" />
            </linearGradient>
            <linearGradient id="pgBrassGroove" x1="0" y1="162" x2="0" y2="174" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3D2712" />
              <stop offset="50%" stopColor="#8A5E2F" />
              <stop offset="100%" stopColor="#FFBA2B" />
            </linearGradient>
            <radialGradient id="pgBrassBow" cx="40%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#FFF5D6" />
              <stop offset="36%" stopColor="#FFBA2B" />
              <stop offset="78%" stopColor="#B86B00" />
              <stop offset="100%" stopColor="#5C3D1E" />
            </radialGradient>
            <linearGradient id="pgLaserGrad" x1="0" y1="54" x2="0" y2="165" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4F5BFF" stopOpacity="0.12" />
              <stop offset="48%" stopColor="#7C8AFF" stopOpacity="0.92" />
              <stop offset="82%" stopColor="#FFBA2B" stopOpacity="0.98" />
              <stop offset="100%" stopColor="#FFE08A" stopOpacity="1" />
            </linearGradient>
          </defs>

          <g stroke="rgba(124, 138, 255, 0.36)" strokeWidth="1.5" strokeDasharray="3.5 3.5" strokeLinecap="round">
            {SLOT_X.map((x) => (
              <line key={x} x1={x} y1="58" x2={x} y2="144" />
            ))}
          </g>

          <g>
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

          <g>
            <path
              ref={keyBladePathRef}
              d={INITIAL_KEY_BLADE_PATH}
              fill="url(#pgBrassBlade)"
              stroke="#5C3D1E"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <rect x="20" y="166" width="256" height="6.5" rx="3.2" fill="url(#pgBrassGroove)" opacity="0.92" />
            <line x1="22" y1="173.5" x2="274" y2="173.5" stroke="#FFE8A3" strokeWidth="0.9" opacity="0.7" />
            <rect x="275" y="138" width="9" height="48" rx="3.5" fill="url(#pgBrassBlade)" stroke="#5C3D1E" strokeWidth="1.1" />
            <g transform="translate(284, 162)">
              <circle cx="24" cy="-16" r="14" fill="url(#pgBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="24" cy="16" r="14" fill="url(#pgBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="38" cy="0" r="15" fill="url(#pgBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="14" cy="0" r="14" fill="url(#pgBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="24" cy="0" r="11" fill="url(#pgBrassBow)" />
              <circle cx="24" cy="-16" r="5" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="24" cy="16" r="5" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="38" cy="0" r="5.5" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="23" cy="0" r="3.5" fill="#FFF5D6" stroke="#8A5E2F" strokeWidth="1" />
            </g>
          </g>
        </svg>

        {/* Stage 2: Cutaway Midnight Indigo × Molten Saffron Padlock */}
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
              <linearGradient id="pgPadlockBrassBlade" x1="0" y1="138" x2="0" y2="198" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFE8A3" />
                <stop offset="28%" stopColor="#FFBA2B" />
                <stop offset="56%" stopColor="#FFF5D6" />
                <stop offset="82%" stopColor="#D47B00" />
                <stop offset="100%" stopColor="#5C3D1E" />
              </linearGradient>
              <radialGradient id="pgPadlockBrassBow" cx="40%" cy="35%" r="65%">
                <stop offset="0%" stopColor="#FFF5D6" />
                <stop offset="36%" stopColor="#FFBA2B" />
                <stop offset="78%" stopColor="#B86B00" />
                <stop offset="100%" stopColor="#5C3D1E" />
              </radialGradient>
              <linearGradient id="pgShackleGrad" x1="80" y1="16" x2="210" y2="85" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#F3F5FF" />
                <stop offset="30%" stopColor="#7C8AFF" />
                <stop offset="55%" stopColor="#E6EAFF" />
                <stop offset="85%" stopColor="#4F5BFF" />
                <stop offset="100%" stopColor="#1E2656" />
              </linearGradient>
              <linearGradient id="pgLockBodyGrad" x1="16" y1="68" x2="274" y2="214" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFE08A" />
                <stop offset="24%" stopColor="#FFBA2B" />
                <stop offset="50%" stopColor="#FFF5D6" />
                <stop offset="78%" stopColor="#D47B00" />
                <stop offset="100%" stopColor="#5C3D1E" />
              </linearGradient>
              <linearGradient id="pgLockRecess" x1="0" y1="86" x2="0" y2="196" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#050714" />
                <stop offset="50%" stopColor="#0D122B" />
                <stop offset="100%" stopColor="#040612" />
              </linearGradient>
              <linearGradient id="pgDriverPin" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#6D78B8" />
                <stop offset="40%" stopColor="#F3F5FF" />
                <stop offset="75%" stopColor="#A9B5F5" />
                <stop offset="100%" stopColor="#2E366A" />
              </linearGradient>
              <linearGradient id="pgKeyPin" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#6B3C00" />
                <stop offset="40%" stopColor="#FFE8A3" />
                <stop offset="75%" stopColor="#FFBA2B" />
                <stop offset="100%" stopColor="#3D2712" />
              </linearGradient>
              <filter id="pgLockShadow" x="-12%" y="-12%" width="130%" height="135%">
                <feDropShadow dx="0" dy="14" stdDeviation="12" floodColor="#020410" floodOpacity="0.78" />
                <feDropShadow dx="0" dy="0" stdDeviation="8" floodColor="#4F5BFF" floodOpacity="0.20" />
              </filter>
            </defs>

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
                stroke="#F3F5FF"
                strokeWidth="3"
                strokeLinecap="round"
                opacity="0.6"
                fill="none"
              />
            </g>

            <g className="pg-otp-lock-bow" transform="translate(274, 150)">
              <rect x="-4" y="-12" width="12" height="24" rx="3" fill="url(#pgPadlockBrassBlade)" stroke="#5C3D1E" strokeWidth="1" />
              <circle cx="24" cy="-15" r="13" fill="url(#pgPadlockBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="24" cy="15" r="13" fill="url(#pgPadlockBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="37" cy="0" r="14" fill="url(#pgPadlockBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="14" cy="0" r="13" fill="url(#pgPadlockBrassBow)" stroke="#5C3D1E" strokeWidth="1.2" />
              <circle cx="24" cy="0" r="10" fill="url(#pgPadlockBrassBow)" />
              <circle cx="24" cy="-15" r="4.6" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.1" />
              <circle cx="24" cy="15" r="4.6" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.1" />
              <circle cx="37" cy="0" r="5" fill="#080B1D" stroke="#5C3D1E" strokeWidth="1.1" />
              <circle cx="23" cy="0" r="3" fill="#FFF5D6" stroke="#8A5E2F" strokeWidth="1" />
            </g>

            <g filter="url(#pgLockShadow)">
              <rect x="12" y="70" width="264" height="148" rx="22" fill="url(#pgLockBodyGrad)" stroke="#5C3D1E" strokeWidth="1.8" />
              <rect x="16" y="74" width="256" height="140" rx="18" fill="none" stroke="#FFF5D6" strokeWidth="1.4" opacity="0.58" />
              <circle cx="26" cy="84" r="3.2" fill="#5C3D1E" stroke="#FFE8A3" strokeWidth="0.8" />
              <circle cx="262" cy="84" r="3.2" fill="#5C3D1E" stroke="#FFE8A3" strokeWidth="0.8" />
              <circle cx="26" cy="204" r="3.2" fill="#5C3D1E" stroke="#FFE8A3" strokeWidth="0.8" />
              <circle cx="262" cy="204" r="3.2" fill="#5C3D1E" stroke="#FFE8A3" strokeWidth="0.8" />
            </g>

            <rect x="22" y="88" width="244" height="108" rx="12" fill="url(#pgLockRecess)" stroke="#3D2712" strokeWidth="2.2" />
            <rect
              x="22"
              y="88"
              width="244"
              height="108"
              rx="12"
              fill={
                lockOutcome === "unlocked"
                  ? "#42D99A"
                  : lockOutcome === "error"
                  ? "#F43F5E"
                  : lockOutcome === "expired"
                  ? "#FFBA2B"
                  : "transparent"
              }
              opacity={lockOutcome === "neutral" ? 0 : 0.24}
              style={{ transition: "fill 0.3s ease, opacity 0.3s ease" }}
            />

            <rect
              x={scanIndex >= 0 ? SLOT_X[scanIndex] - 20 : 22}
              y="90"
              width="40"
              height="104"
              rx="6"
              fill="#7C8AFF"
              opacity={scanIndex >= 0 ? 0.22 : 0}
              style={{ transition: "x 0.18s ease, opacity 0.18s ease" }}
            />

            <g>
              {SLOT_X.map((cx, i) => {
                const notchY = 174 + targetDepthsRef.current[i];
                const { splitY, dropped } = pinStates[i];
                const driverTop = dropped ? splitY - 15 : 122;
                const keyPinTop = dropped ? splitY + 1 : 138;
                const keyPinBottom = dropped ? notchY : 162;

                return (
                  <g key={cx}>
                    <rect x={cx - 9} y="105" width="18" height="70" rx="4" fill="#040612" stroke="#1E2656" strokeWidth="0.6" opacity="0.92" />
                    <text
                      x={cx}
                      y="102"
                      textAnchor="middle"
                      fill="#F3F5FF"
                      fontSize="11"
                      fontWeight="700"
                      style={{ fontFamily: "var(--mi-font-mono, 'JetBrains Mono', monospace)" }}
                    >
                      {digits[i]}
                    </text>
                    <path
                      d={buildSpringPath(cx, 108, driverTop)}
                      stroke="#FFE08A"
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

            <line
              x1="24"
              y1={SHEAR_Y}
              x2="264"
              y2={SHEAR_Y}
              stroke={
                lockOutcome === "unlocked"
                  ? "#42D99A"
                  : lockOutcome === "error"
                  ? "#FF8E96"
                  : "#FFBA2B"
              }
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity={lockOutcome === "unlocked" ? 1 : 0.78}
              style={{ transition: "stroke 0.3s ease, opacity 0.3s ease" }}
            />

            <path d={padlockBladePath} fill="url(#pgPadlockBrassBlade)" stroke="#5C3D1E" strokeWidth="1" opacity="0.96" />
            <path d="M26 92 H262 V106 L26 122 Z" fill="#F3F5FF" opacity="0.06" pointerEvents="none" />
          </svg>
        </div>

        {/* Stage 3: Verified Seal Badge (Semantic Emerald) */}
        <div className={`pg-otp-verified-layer${stageMode === "verified" ? " visible" : ""}`}>
          <div className="pg-otp-verified-badge">
            <svg width="118" height="118" viewBox="0 0 120 120" fill="none">
              <defs>
                <radialGradient id="pgSealGrad" cx="35%" cy="28%" r="72%">
                  <stop offset="0%" stopColor="#6EE7B7" />
                  <stop offset="35%" stopColor="#42D99A" />
                  <stop offset="80%" stopColor="#059669" />
                  <stop offset="100%" stopColor="#047857" />
                </radialGradient>
                <linearGradient id="pgSealGloss" x1="60" y1="12" x2="60" y2="62" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.52" />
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
              <circle cx="60" cy="60" r="41" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2" />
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
