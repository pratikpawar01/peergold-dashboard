// PEERORBIT uses three independent clocks. All stored timestamps are UTC;
// daily cutoffs are derived from the IST cycle start recorded on each PH.
const DAILY_STREAK_WINDOW_MS = 24 * 60 * 60 * 1000;
const PH_GRACE_WINDOW_MS = 24 * 60 * 60 * 1000;
const GH_ASSIGNMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

// Backward-compatible exports used by older services. The maintenance deadline
// is the end of the 24-hour grace period (48h after the IST cycle start).
const PH_ASSIGNMENT_WINDOW_MS = GH_ASSIGNMENT_WINDOW_MS;
const PH_STREAK_MAINTENANCE_WINDOW_MS = DAILY_STREAK_WINDOW_MS + PH_GRACE_WINDOW_MS;

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata is fixed UTC+05:30

function isZeroStreakPh(ph) {
  return Boolean(ph?.metadata?.zeroStreakNoGrace === true || ph?.metadata?.zeroStreakNoGrace === 'true');
}

function getCurrentIstMidnightMs(now = Date.now()) {
  const shifted = new Date(Number(now) + IST_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS;
}

function getNextIstMidnightMs(now = Date.now()) {
  return getCurrentIstMidnightMs(now) + DAILY_STREAK_WINDOW_MS;
}

function isZeroStreakFreezeWindow(now = Date.now()) {
  const shifted = new Date(Number(now) + IST_OFFSET_MS);
  return shifted.getUTCHours() === 23;
}

function getStreakCycleStartMs(ph) {
  const raw = ph?.metadata?.streakCycleStart;
  if (!raw) return null;
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : null;
}

function getRegularStreakDeadlineMs(ph) {
  const start = getStreakCycleStartMs(ph);
  return start === null ? null : start + DAILY_STREAK_WINDOW_MS;
}

function getPhGraceDeadlineMs(ph) {
  const regular = getRegularStreakDeadlineMs(ph);
  if (regular === null) return null;
  // Zero-streak accounts have a strict 12:00 AM IST cutoff with NO grace period.
  if (isZeroStreakPh(ph)) return regular;
  return regular + PH_GRACE_WINDOW_MS;
}

function getStreakMaintenanceDeadlineMs(ph) {
  return getPhGraceDeadlineMs(ph);
}

function assertStreakMaintenanceOpen(ph, now = Date.now()) {
  const deadline = getPhGraceDeadlineMs(ph);
  if (deadline !== null && deadline <= now) {
    throw Object.assign(new Error(isZeroStreakPh(ph)
      ? 'The midnight cutoff for this zero-streak PH has passed. It can no longer receive a new GH assignment.'
      : 'The PH grace period has ended. This PH can no longer receive a new GH assignment.'), { status: 409 });
  }
  if (ph?.ph_payment_deadline_at && new Date(ph.ph_payment_deadline_at).getTime() <= now) {
    throw Object.assign(new Error(isZeroStreakPh(ph)
      ? 'This zero-streak PH payment cutoff has already expired.'
      : 'This PH payment grace period has already expired.'), { status: 409 });
  }
  return deadline;
}

// PH payment completion is tied to the fixed daily streak cutoff plus its
// additional 24-hour grace period (except zero-streak accounts, which expire
// strictly at 12:00 AM IST). It never starts or resets at GH assignment.
function getPhPaymentDeadline(ph, now = Date.now()) {
  const deadline = assertStreakMaintenanceOpen(ph, now);
  if (deadline !== null) return new Date(deadline);
  if (ph?.ph_payment_deadline_at) return new Date(ph.ph_payment_deadline_at);
  if (isZeroStreakPh(ph)) return new Date(getNextIstMidnightMs(now));
  // Legacy PH records without a recorded streak-cycle start retain a bounded
  // compatibility deadline; new streak PH records always carry the cycle start.
  return new Date(now + PH_GRACE_WINDOW_MS);
}

module.exports = {
  DAILY_STREAK_WINDOW_MS,
  PH_GRACE_WINDOW_MS,
  GH_ASSIGNMENT_WINDOW_MS,
  PH_ASSIGNMENT_WINDOW_MS,
  PH_STREAK_MAINTENANCE_WINDOW_MS,
  isZeroStreakPh,
  getCurrentIstMidnightMs,
  getNextIstMidnightMs,
  isZeroStreakFreezeWindow,
  getStreakCycleStartMs,
  getRegularStreakDeadlineMs,
  getPhGraceDeadlineMs,
  getStreakMaintenanceDeadlineMs,
  assertStreakMaintenanceOpen,
  getPhPaymentDeadline,
};
