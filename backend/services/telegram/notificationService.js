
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

function buildNotificationText(eventType, member, payload = {}) {
  const identity = `<b>${escapeHtml(member.user_code || member.referral_code || 'PeerOrbit UID')}</b> · ${escapeHtml(member.full_name || 'Member')}`;
  const streak = Number(payload.streakCount || 0);
  const amount = Number(payload.amount || 0);
  const amountText = amount ? `${amount.toFixed(2)} USDT` : '';
  const messages = {
    STREAK_CYCLE_STARTED: `🌅 <b>New PH streak cycle started</b>\nYour current streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.\nPlease complete your PH commitment within today's cycle.`,
    STREAK_UPDATED: `🔥 <b>Streak successfully updated!</b>\nYour current streak is now <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_PENDING: `⏳ <b>PH is pending</b>\nYour PH commitment has been recorded.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_LINKS_ASSIGNED: `🔗 <b>PH links assigned</b>\nYour PH payment links have been fully assigned${amountText ? ` for <b>${amountText}</b>` : ''}.\nPH reference: <code>${escapeHtml(payload.phId || '')}</code>`,
    PH_COMPLETED: `✅ <b>PH payment completed</b>\nYour PH payment${amountText ? ` of <b>${amountText}</b>` : ''} has been verified.\nPH reference: <code>${escapeHtml(payload.phId || '')}</code>`,
    GH_ASSIGNED: `🎯 <b>GH assigned</b>\nYour GH${amountText ? ` of <b>${amountText}</b>` : ''} has been fully assigned.\nGH reference: <code>${escapeHtml(payload.ghId || '')}</code>`,
    GH_RECEIVED: `💰 <b>GH successfully received</b>\nYour GH${amountText ? ` of <b>${amountText}</b>` : ''} receipt has been confirmed.\nGH reference: <code>${escapeHtml(payload.ghId || '')}</code>`,
    STREAK_GRACE_STARTED: `🟠 <b>PH grace period started</b>\nYour additional 24-hour PH completion window has started.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_REMINDER: `⏰ <b>PH deadline approaching</b>\nYour PH is still pending. Complete it before today's cycle ends.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`,
    PH_GRACE_REMINDER: `🚨 <b>PH grace period reminder</b>\nYour PH is still pending. Complete it before the grace period expires.\nCurrent streak: <b>${streak} day${streak === 1 ? '' : 's'}</b>.`
  };
  const body = messages[eventType] || `📢 <b>PeerOrbit account update</b>\n${escapeHtml(eventType)}`;
  return `${identity}\n\n${body}\n\n<i>PeerOrbit Notifications</i>`;
}

async function processNotificationQueue({ limit = 25 } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 25)));
  const client = await pool.connect();
  let jobs = [];
  try {
    await client.query('BEGIN');
    const claimed = await client.query(`
      WITH picked AS (
        SELECT id FROM telegram_notification_queue
        WHERE (
          (status IN ('PENDING','FAILED') AND available_at <= NOW())
          OR (status='PROCESSING' AND locked_at < NOW()-INTERVAL '5 minutes')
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
  for (const job of jobs) {
    try {
      const linked = await pool.query(`
        SELECT m.id,m.full_name,m.user_code,m.referral_code,l.chat_id,
               COALESCE(p.enabled,TRUE) AS notifications_enabled
        FROM members m
        LEFT JOIN telegram_account_links l ON l.member_id=m.id
        LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
        WHERE m.id=$1::uuid AND m.status='active'
      `, [job.member_id]);
      const member = linked.rows[0];
      if (!member || !member.chat_id || !member.notifications_enabled) {
        await pool.query("UPDATE telegram_notification_queue SET status='CANCELLED',locked_at=NULL,last_error=$2 WHERE id=$1",
          [job.id, !member?.chat_id ? 'No linked Telegram chat.' : 'Telegram notifications are disabled.']);
        await pool.query(`INSERT INTO telegram_notification_logs(queue_id,member_id,chat_id,event_type,status,error_message)
          VALUES($1,$2,$3,$4,'SKIPPED',$5)`, [job.id, job.member_id, member?.chat_id || null, job.event_type,
          !member?.chat_id ? 'No linked Telegram chat.' : 'Notifications disabled by member.']);
        result.skipped++;
        continue;
      }
      const text = buildNotificationText(job.event_type, member, job.payload || {});
      const sent = await sendMessage(member.chat_id, text);
      await pool.query("UPDATE telegram_notification_queue SET status='SENT',sent_at=NOW(),locked_at=NULL,last_error=NULL WHERE id=$1", [job.id]);
      await pool.query(`INSERT INTO telegram_notification_logs(queue_id,member_id,chat_id,event_type,status,telegram_message_id)
        VALUES($1,$2,$3,$4,'SENT',$5)`, [job.id, job.member_id, member.chat_id, job.event_type, sent.message_id || null]);
      result.sent++;
    } catch (error) {
      const retryDelayMinutes = Math.min(60, Math.pow(2, Math.min(Number(job.attempts || 1), 5)));
      const nextStatus = Number(job.attempts) >= 6 ? 'FAILED' : 'PENDING';
      await pool.query(`UPDATE telegram_notification_queue
        SET status=$2,locked_at=NULL,last_error=$3,available_at=NOW()+($4::int * INTERVAL '1 minute')
        WHERE id=$1`, [job.id, nextStatus, String(error.message || 'Telegram delivery failed').slice(0, 500), retryDelayMinutes]);
      await pool.query(`INSERT INTO telegram_notification_logs(queue_id,member_id,event_type,status,error_message)
        VALUES($1,$2,$3,'FAILED',$4)`, [job.id, job.member_id, job.event_type, String(error.message || 'Telegram delivery failed').slice(0, 500)]);
      result.failed++;
    }
  }
  return result;
}

async function enqueueReminders() {
  const result = await pool.query('SELECT peergold_enqueue_telegram_reminders() AS queued');
  return Number(result.rows[0]?.queued || 0);
}

// Best-effort instant delivery right after a DB commit so Vercel serverless
// sends Telegram alerts immediately without waiting for an external cron.
// Never throws and never blocks longer than timeoutMs.
async function flushQueueSafely({ limit = 12, timeoutMs = 5500 } = {}) {
  try {
    if (!String(process.env.TELEGRAM_BOT_TOKEN || '').trim()) return { skipped: true, reason: 'NOT_CONFIGURED' };
    let timer = null;
    const result = await Promise.race([
      processNotificationQueue({ limit }),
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

module.exports = { BOT_USERNAME, telegramApi, sendMessage, buildNotificationText, processNotificationQueue, enqueueReminders, flushQueueSafely, hashToken, escapeHtml };
