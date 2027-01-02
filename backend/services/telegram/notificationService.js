
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('../../db');

const BOT_USERNAME = () => String(process.env.TELEGRAM_BOT_USERNAME || 'PeerOrbit_bot').replace(/^@/, '');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

async function telegramApi(method, payload = {}) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw Object.assign(new Error('Telegram bot token is not configured on the server.'), { code: 'TELEGRAM_NOT_CONFIGURED' });
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    const error = new Error(data.description || `Telegram API request failed (${response.status}).`);
    error.code = 'TELEGRAM_API_ERROR';
    error.status = response.status;
    error.retryAfter = Number(data?.parameters?.retry_after || 0);
    throw error;
  }
  return data.result;
}

async function sendMessage(chatId, text, options = {}) {
  return telegramApi('sendMessage', {
    chat_id: String(chatId),
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options
  });
}

async function sendPhoto(chatId, photo, caption = '', options = {}) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw Object.assign(new Error('Telegram bot token is not configured on the server.'), { code: 'TELEGRAM_NOT_CONFIGURED' });
  const raw = String(photo || '').trim();
  if (!raw) return sendMessage(chatId, caption, options);

  // Uploaded image data URL -> send as multipart FormData Blob (no external storage needed)
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(raw)) {
    const match = raw.match(/^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i);
    if (!match) throw Object.assign(new Error('Unsupported image format. Use PNG, JPG, or WEBP.'), { status: 400 });
    const mime = match[1].toLowerCase();
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
    const buffer = Buffer.from(match[2], 'base64');
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([buffer], { type: mime }), `broadcast.${ext}`);
    if (caption) {
      form.append('caption', String(caption).slice(0, 1024));
      form.append('parse_mode', 'HTML');
    }
    const response = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      const error = new Error(data.description || `Telegram sendPhoto failed (${response.status}).`);
      error.code = 'TELEGRAM_API_ERROR';
      error.status = response.status;
      error.retryAfter = Number(data?.parameters?.retry_after || 0);
      throw error;
    }
    return data.result;
  }

  return telegramApi('sendPhoto', {
    chat_id: String(chatId),
    photo: raw,
    caption: caption ? String(caption).slice(0, 1024) : undefined,
    parse_mode: 'HTML',
    ...options
  });
}

async function sendPhotoBuffer(chatId, buffer, filename = 'PeerOrbit-Streak.jpg', mime = 'image/jpeg', caption = '', options = {}) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw Object.assign(new Error('Telegram bot token is not configured on the server.'), { code: 'TELEGRAM_NOT_CONFIGURED' });
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([buffer], { type: mime }), filename);
  if (caption) {
    form.append('caption', String(caption).slice(0, 1024));
    form.append('parse_mode', 'HTML');
  }
  if (options.disable_notification) form.append('disable_notification', 'true');
  const response = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(25000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    const error = new Error(data.description || `Telegram sendPhoto failed (${response.status}).`);
    error.code = 'TELEGRAM_API_ERROR';
    error.status = response.status;
    error.retryAfter = Number(data?.parameters?.retry_after || 0);
    throw error;
  }
  return data.result;
}

function buildBroadcastText({ kind = 'NOTICE', title = '', message = '' } = {}) {
  const normalizedKind = String(kind || 'NOTICE').toUpperCase();
  const badges = {
    BANNER: '🎉 <b>PEERORBIT DAILY</b>',
    OFFER: '🔥 <b>PEERORBIT SPECIAL OFFER</b>',
    NOTICE: '📢 <b>PEERORBIT OFFICIAL NOTICE</b>'
  };
  const header = badges[normalizedKind] || badges.NOTICE;
  const titleLine = title ? `\n<b>${escapeHtml(title)}</b>` : '';
  const body = message ? `\n\n${escapeHtml(message)}` : '';
  return `${header}${titleLine}${body}\n\n<i>PeerOrbit Official Channel</i>`;
}

function buildNotificationText(eventType, member, payload = {}) {
  const identity = `<b>${escapeHtml(member.user_code || member.referral_code || 'PeerOrbit UID')}</b> · ${escapeHtml(member.full_name || 'Member')}`;
  const streak = Number(payload.streakCount || 0);
  const groupNumber = Number(payload.groupNumber || 0);
  const maxStreakDays = Number(payload.maxStreakDays || 45);
  const phQty = Number(payload.phQuantity || 0);
  const amount = Number(payload.amount || 0);
  const amountText = amount ? `${amount.toFixed(2)} USDT` : '';
  const hourNumber = Math.max(1, Number(payload.hourNumber || 1));
  const ghType = String(payload.ghType || '').toUpperCase();
  const totalParts = Number(payload.totalParts || (ghType === 'WORKING_INCOME' ? 2 : 3));
  const partNumber = Number(payload.partNumber || 0);
  const isWorkingGh = ghType === 'WORKING_INCOME';
  const streakUpdatedText = groupNumber > 0
    ? `🔥 <b>Group #${groupNumber}${phQty > 0 ? ` (${phQty} PH/day)` : ''} — Streak Day ${streak}/${maxStreakDays} Completed!</b>\nYour <b>Group #${groupNumber}</b> streak is now <b>${streak} day${streak === 1 ? '' : 's'}</b> (out of ${maxStreakDays}).`
    : `🔥 <b>Streak successfully updated!</b>\nYour current streak is now <b>${streak} day${streak === 1 ? '' : 's'}</b>.`;
  const ghReceivedText = partNumber > 0 && totalParts > 1
    ? `💰 <b>${isWorkingGh ? 'Working GH' : 'GH'} payment ${partNumber}/${totalParts} received${partNumber >= totalParts ? ' (Completed)' : ''}</b>\nYou have received <b>${amountText || '10.00 USDT'}</b> (Part <b>${partNumber}/${totalParts}</b> of your ${isWorkingGh ? 'Working Income GH' : 'GH payout'}).\nGH reference: <code>${escapeHtml(payload.masterGhId || payload.ghId || '')}</code>`
    : `💰 <b>GH successfully received</b>\nYour GH${amountText ? ` of <b>${amountText}</b>` : ''} receipt has been confirmed.\nGH reference: <code>${escapeHtml(payload.ghId || '')}</code>`;
  const messages = {
    PLATFORM_STREAK_COMPLETED: `🔥 <b>Platform Streak — Day ${streak} Completed!</b>\nYou've successfully completed today's PH streak! Your overall Platform Streak is now <b>Day ${streak}</b>.`,
    STREAK_CYCLE_STARTED: `🌅 <b>New PH streak cycle started</b>\nYour current streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.\nPlease complete your PH commitment within today's cycle.`,
    STREAK_UPDATED: streakUpdatedText,
    PH_PENDING: `⏳ <b>PH is pending</b>\nYour PH commitment has been recorded.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_HOURLY_PENDING_REMINDER: `⏳ <b>PH is pending (Reminder #${hourNumber})</b>\nYour GH link is assigned${amountText ? ` for <b>${amountText}</b>` : ''}, and your PH payment is still pending.\nPH reference: <code>${escapeHtml(payload.phId || '')}</code>\nPlease complete your PH payment soon to protect your streak.`,
    PH_LINKS_ASSIGNED: `🔗 <b>PH links assigned</b>\nYour PH payment links have been fully assigned${amountText ? ` for <b>${amountText}</b>` : ''}.\nPH reference: <code>${escapeHtml(payload.phId || '')}</code>`,
    PH_COMPLETED: `✅ <b>PH payment completed</b>\nYour PH payment${amountText ? ` of <b>${amountText}</b>` : ''} has been verified.\nPH reference: <code>${escapeHtml(payload.phId || '')}</code>`,
    GH_ASSIGNED: `🎯 <b>GH assigned</b>\nYour GH${amountText ? ` of <b>${amountText}</b>` : ''} has been fully assigned.\nGH reference: <code>${escapeHtml(payload.ghId || '')}</code>`,
    GH_RECEIVED: ghReceivedText,
    STREAK_GRACE_STARTED: `🟠 <b>PH grace period started</b>\nYour additional 24-hour PH completion window has started.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_REMINDER: `⏰ <b>PH deadline approaching</b>\nYour PH is still pending. Complete it before today's cycle ends.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_GRACE_REMINDER: `🚨 <b>PH grace period reminder</b>\nYour PH is still pending. Complete it before the grace period expires.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    GROUP_STREAK_COMPLETED: `🏆 <b>Group #${Number(payload.groupNumber || 1)} (${Number(payload.phQuantity || 1)} PH/day) Completed!</b>\nYou completed all <b>${Number(payload.streakCount || 45)}/${Number(payload.maxStreakDays || 45)} days</b> and unlocked all <b>${Number(payload.ghReleasesCompleted || 39)}</b> GH releases for this group.\n${Number(payload.newActivePh || 0) > 0 ? `Your active daily PH automatically adjusted from <b>${Number(payload.previousActivePh || 0)} PH</b> → <b>${Number(payload.newActivePh || 0)} PH</b>.` : `Your active daily PH is now <b>0 PH</b> — you can start a fresh commitment group anytime!`}`
  };
  const body = messages[eventType] || `📢 <b>PeerOrbit account update</b>\n${escapeHtml(eventType)}`;
  return `${identity}\n\n${body}\n\n<i>PeerOrbit Notifications</i>`;
}

// High-throughput parallel worker pool with batched DB lookup & batched result writes.
// Handles Telegram 429 Retry-After cleanly and prevents 1-2h sequential backlog delays.
async function processNotificationQueue({
  limit = 200,
  concurrency = 20,
  sendFn = null
} = {}) {
  const safeLimit = Math.max(1, Math.min(2000, Math.floor(Number(limit) || 200)));
  const safeConcurrency = Math.max(1, Math.min(40, Math.floor(Number(concurrency) || 20)));
  const sender = typeof sendFn === 'function' ? sendFn : sendMessage;

  const client = await pool.connect();
  let jobs = [];
  try {
    await client.query('BEGIN');
    const claimed = await client.query(`
      WITH picked AS (
        SELECT id FROM telegram_notification_queue
        WHERE (
          (status IN ('PENDING','FAILED') AND available_at <= NOW())
          OR (status='PROCESSING' AND locked_at < NOW()-INTERVAL '3 minutes')
        ) AND attempts < 6
        ORDER BY id
        FOR UPDATE SKIP LOCKED
        LIMIT $1
      )
      UPDATE telegram_notification_queue q
      SET status='PROCESSING', locked_at=NOW(), attempts=q.attempts+1
      FROM picked WHERE q.id=picked.id
      RETURNING q.id,q.member_id,q.event_type,q.payload,q.attempts
    `, [safeLimit]);
    jobs = claimed.rows;
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  const result = { claimed: jobs.length, sent: 0, failed: 0, skipped: 0 };
  if (!jobs.length) return result;

  // 1 single batched member/chat lookup instead of N separate queries
  const memberIds = [...new Set(jobs.map(j => j.member_id).filter(Boolean))];
  const linkedRes = await pool.query(`
    SELECT m.id,m.full_name,m.user_code,m.referral_code,l.chat_id,
           COALESCE(p.enabled,TRUE) AS notifications_enabled
    FROM members m
    LEFT JOIN telegram_account_links l ON l.member_id=m.id
    LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
    WHERE m.id = ANY($1::uuid[]) AND m.status='active'
  `, [memberIds]);
  const memberMap = new Map(linkedRes.rows.map(r => [String(r.id), r]));

  const sentIds = [];
  const skippedRows = []; // { id, memberId, chatId, eventType, reason }
  const sentLogs = [];    // { id, memberId, chatId, eventType, messageId }
  const failedRows = [];  // { id, memberId, eventType, nextStatus, errMsg, delaySec }

  // Group jobs by member_id so each member receives notifications strictly in
  // queue order (1st: Platform Streak WITH banner, 2nd: Group-wise text only),
  // while still processing multiple members in parallel.
  const memberJobGroups = [];
  const memberBucketMap = new Map();
  for (const job of jobs) {
    const key = String(job.member_id);
    if (!memberBucketMap.has(key)) {
      const bucket = [];
      memberBucketMap.set(key, bucket);
      memberJobGroups.push(bucket);
    }
    memberBucketMap.get(key).push(job);
  }
  for (const bucket of memberJobGroups) {
    bucket.sort((a, b) => Number(a.id) - Number(b.id));
  }

  let cursor = 0;
  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= memberJobGroups.length) return;
      const memberJobs = memberJobGroups[idx];
      for (const job of memberJobs) {
        const member = memberMap.get(String(job.member_id));
        if (!member || !member.chat_id || !member.notifications_enabled) {
          const reason = !member?.chat_id ? 'No linked Telegram chat.' : 'Notifications disabled by member.';
          skippedRows.push({ id: job.id, memberId: job.member_id, chatId: member?.chat_id || null, eventType: job.event_type, reason });
          result.skipped++;
          continue;
        }
        try {
          const text = buildNotificationText(job.event_type, member, job.payload || {});
          let sent = null;
          if (job.event_type === 'PLATFORM_STREAK_COMPLETED' && typeof sendFn !== 'function') {
            const day = Math.max(1, Math.min(9999, Math.floor(Number(job.payload?.streakCount || 1))));
            try {
              const { generateStreakCardBuffer } = require('../streakCardGenerator');
              const jpgBuf = await generateStreakCardBuffer(day, { format: 'jpeg' });
              sent = await sendPhotoBuffer(
                member.chat_id,
                jpgBuf,
                `PeerOrbit-Day-${day}-Streak.jpg`,
                'image/jpeg',
                text
              );
            } catch (renderErr) {
              console.error('[TELEGRAM STREAK BANNER] HD render failed, falling back to base banner:', renderErr?.message || renderErr);
              try {
                const { getBaseBannerPath } = require('../streakCardGenerator');
                const fallbackBuf = fs.readFileSync(getBaseBannerPath());
                sent = await sendPhotoBuffer(
                  member.chat_id,
                  fallbackBuf,
                  `PeerOrbit-Day-${day}-Streak.jpg`,
                  'image/jpeg',
                  text
                );
              } catch (fallbackErr) {
                console.error('[TELEGRAM STREAK BANNER] Base banner fallback failed, sending text:', fallbackErr?.message || fallbackErr);
                sent = await sender(member.chat_id, text);
              }
            }
          } else {
            sent = await sender(member.chat_id, text);
          }
          sentIds.push(job.id);
          sentLogs.push({ id: job.id, memberId: job.member_id, chatId: member.chat_id, eventType: job.event_type, messageId: sent?.message_id || null });
          result.sent++;
        } catch (error) {
          const retryAfterSec = Number(error?.retryAfter || 0);
          const delaySec = retryAfterSec > 0
            ? Math.min(300, retryAfterSec + 1)
            : Math.min(3600, Math.pow(2, Math.min(Number(job.attempts || 1), 5)) * 60);
          const nextStatus = Number(job.attempts) >= 6 ? 'FAILED' : 'PENDING';
          const errMsg = String(error?.message || 'Telegram delivery failed').slice(0, 500);
          failedRows.push({ id: job.id, memberId: job.member_id, eventType: job.event_type, nextStatus, errMsg, delaySec });
          result.failed++;
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(safeConcurrency, memberJobGroups.length) }, () => runWorker()));

  // Batched DB writes (1 query per outcome group instead of 2 × N round-trips)
  const dbWrites = [];
  if (sentIds.length) {
    dbWrites.push(pool.query(
      "UPDATE telegram_notification_queue SET status='SENT',sent_at=NOW(),locked_at=NULL,last_error=NULL WHERE id = ANY($1::bigint[])",
      [sentIds]
    ));
    dbWrites.push(pool.query(`
      INSERT INTO telegram_notification_logs(queue_id,member_id,chat_id,event_type,status,telegram_message_id)
      SELECT * FROM UNNEST($1::bigint[], $2::uuid[], $3::varchar[], $4::varchar[], $5::varchar[], $6::bigint[])
    `, [
      sentLogs.map(r => r.id),
      sentLogs.map(r => r.memberId),
      sentLogs.map(r => String(r.chatId)),
      sentLogs.map(r => r.eventType),
      sentLogs.map(() => 'SENT'),
      sentLogs.map(r => r.messageId)
    ]));
  }
  if (skippedRows.length) {
    dbWrites.push(pool.query(`
      UPDATE telegram_notification_queue q
      SET status='CANCELLED',locked_at=NULL,last_error=u.reason
      FROM UNNEST($1::bigint[], $2::text[]) AS u(id, reason)
      WHERE q.id=u.id
    `, [skippedRows.map(r => r.id), skippedRows.map(r => r.reason)]));
    dbWrites.push(pool.query(`
      INSERT INTO telegram_notification_logs(queue_id,member_id,chat_id,event_type,status,error_message)
      SELECT * FROM UNNEST($1::bigint[], $2::uuid[], $3::varchar[], $4::varchar[], $5::varchar[], $6::text[])
    `, [
      skippedRows.map(r => r.id),
      skippedRows.map(r => r.memberId),
      skippedRows.map(r => r.chatId ? String(r.chatId) : null),
      skippedRows.map(r => r.eventType),
      skippedRows.map(() => 'SKIPPED'),
      skippedRows.map(r => r.reason)
    ]));
  }
  if (failedRows.length) {
    dbWrites.push(pool.query(`
      UPDATE telegram_notification_queue q
      SET status=u.next_status,locked_at=NULL,last_error=u.err_msg,
          available_at=NOW() + (u.delay_sec * INTERVAL '1 second')
      FROM UNNEST($1::bigint[], $2::varchar[], $3::text[], $4::int[]) AS u(id, next_status, err_msg, delay_sec)
      WHERE q.id=u.id
    `, [
      failedRows.map(r => r.id),
      failedRows.map(r => r.nextStatus),
      failedRows.map(r => r.errMsg),
      failedRows.map(r => r.delaySec)
    ]));
    dbWrites.push(pool.query(`
      INSERT INTO telegram_notification_logs(queue_id,member_id,event_type,status,error_message)
      SELECT * FROM UNNEST($1::bigint[], $2::uuid[], $3::varchar[], $4::varchar[], $5::text[])
    `, [
      failedRows.map(r => r.id),
      failedRows.map(r => r.memberId),
      failedRows.map(r => r.eventType),
      failedRows.map(() => 'FAILED'),
      failedRows.map(r => r.errMsg)
    ]));
  }
  if (dbWrites.length) await Promise.all(dbWrites);

  return result;
}

// Enqueue standard deadline/grace reminders + the new HOURLY pending PH reminder
// (sent every 1 hour after a GH link is assigned until the PH is paid or expires).
async function enqueueReminders() {
  let queued = 0;
  try {
    const result = await pool.query('SELECT peergold_enqueue_telegram_reminders() AS queued');
    queued += Number(result.rows[0]?.queued || 0);
  } catch (error) {
    console.error('[TELEGRAM REMINDERS] DB function error:', error?.message || error);
  }
  try {
    const hourly = await pool.query(`
      INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
      SELECT
        'ph-hourly-pending:' || sub.ph_id || ':h' || sub.hour_number,
        sub.member_id,
        'PH_HOURLY_PENDING_REMINDER',
        jsonb_build_object(
          'phId', sub.ph_id,
          'amount', sub.amount,
          'hourNumber', sub.hour_number,
          'firstAssignedAt', sub.first_assigned_at
        )
      FROM (
        SELECT
          p.id AS ph_id,
          p.member_id,
          p.amount,
          MIN(l.created_at) AS first_assigned_at,
          FLOOR(EXTRACT(EPOCH FROM (NOW() - MIN(l.created_at))) / 3600)::int AS hour_number
        FROM ph_requests p
        JOIN help_links l ON l.ph_id = p.id AND l.status IN ('PENDING','SLIP_UPLOADED')
        JOIN members m ON m.id = p.member_id AND m.status = 'active'
        WHERE p.payment_sent_at IS NULL
          AND p.payment_tx_hash IS NULL
          AND p.expired_at IS NULL
          AND p.status NOT IN ('EXPIRED','Completed','COMPLETED','Payment Sent','Rejected By Admin')
          AND (p.ph_payment_deadline_at IS NULL OR p.ph_payment_deadline_at > NOW())
        GROUP BY p.id, p.member_id, p.amount
        HAVING MIN(l.created_at) <= NOW() - INTERVAL '1 hour'
      ) sub
      WHERE sub.hour_number >= 1
      ON CONFLICT(event_key) DO NOTHING
    `);
    queued += Number(hourly.rowCount || 0);
  } catch (error) {
    console.error('[TELEGRAM HOURLY REMINDER] Error:', error?.message || error);
  }
  return queued;
}

// Fast non-blocking background pulse (fires at most once every 60s per warm instance)
// so notifications drain within ~1–2 minutes without needing a manual admin click.
let _lastPulseAt = 0;
let _pulseInFlight = false;
function maybePulseTelegramQueue() {
  if (_pulseInFlight) return;
  if (!String(process.env.TELEGRAM_BOT_TOKEN || '').trim()) return;
  if (Date.now() - _lastPulseAt < 60_000) return;
  _lastPulseAt = Date.now();
  _pulseInFlight = true;
  Promise.resolve()
    .then(async () => {
      await enqueueReminders();
      await processNotificationQueue({ limit: 200, concurrency: 20 });
    })
    .catch((err) => console.error('[TELEGRAM PULSE] Deferred:', err?.message || err))
    .finally(() => { _pulseInFlight = false; });
}

// Best-effort instant delivery right after a DB commit so Vercel serverless
// sends Telegram alerts immediately without waiting for an external cron.
// Never throws and never blocks longer than timeoutMs.
async function flushQueueSafely({ limit = 40, concurrency = 15, timeoutMs = 9500 } = {}) {
  try {
    if (!String(process.env.TELEGRAM_BOT_TOKEN || '').trim()) return { skipped: true, reason: 'NOT_CONFIGURED' };
    let timer = null;
    const result = await Promise.race([
      processNotificationQueue({ limit, concurrency }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      })
    ]);
    if (timer) clearTimeout(timer);
    return result;
  } catch (error) {
    console.error('[TELEGRAM FLUSH] Deferred:', error?.message || error);
    return { error: true };
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  BOT_USERNAME,
  telegramApi,
  sendMessage,
  sendPhoto,
  sendPhotoBuffer,
  buildNotificationText,
  buildBroadcastText,
  processNotificationQueue,
  enqueueReminders,
  flushQueueSafely,
  maybePulseTelegramQueue,
  hashToken,
  escapeHtml
};
