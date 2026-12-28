
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { BOT_USERNAME, sendMessage, hashToken } = require('../services/telegram/notificationService');

const router = express.Router();
const linkTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  // Authenticated users are limited by PEERORBIT member ID. The IP fallback
  // is normalized by express-rate-limit for IPv6 subnet safety.
  keyGenerator: req => req.auth?.sub
    ? `member:${String(req.auth.sub)}`
    : `ip:${ipKeyGenerator(req.ip)}`
});

router.post('/link-token', requireAuth, linkTokenLimiter, async (req, res, next) => {
  try {
    if (!String(process.env.TELEGRAM_BOT_TOKEN || '').trim()) {
      return res.status(503).json({ success:false, message:'PeerOrbit Telegram bot is not configured yet. Please contact the administrator.' });
    }
    if (String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim().length < 32) {
      return res.status(503).json({ success:false, message:'PeerOrbit Telegram webhook is not configured yet. Please contact the administrator.' });
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const member = await pool.query(
      "SELECT id,user_code,full_name,status FROM members WHERE id=$1::uuid",
      [req.auth.sub]
    );
    if (!member.rowCount || member.rows[0].status !== 'active') {
      return res.status(403).json({ success: false, message: 'An active PeerOrbit account is required.' });
    }
    await pool.query(
      `INSERT INTO telegram_link_tokens(token_hash,member_id,expires_at)
       VALUES($1,$2::uuid,NOW()+INTERVAL '10 minutes')`,
      [tokenHash, req.auth.sub]
    );
    const username = BOT_USERNAME();
    const deepLink = `https://t.me/${encodeURIComponent(username)}?start=${encodeURIComponent(token)}`;
    res.status(201).json({
      success: true,
      token,
      deepLink,
      expiresInSeconds: 600,
      userId: member.rows[0].user_code || '',
      message: 'Open the Telegram link within 10 minutes to verify and connect this PeerOrbit account.'
    });
  } catch (error) { next(error); }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT l.linked_at,c.first_name,c.username,c.chat_id,
             COALESCE(p.enabled,TRUE) AS notifications_enabled
      FROM telegram_account_links l
      JOIN telegram_chats c ON c.chat_id=l.chat_id
      LEFT JOIN telegram_notification_preferences p ON p.member_id=l.member_id
      WHERE l.member_id=$1::uuid
    `, [req.auth.sub]);
    const row = result.rows[0] || null;
    res.json({
      success: true,
      linked: Boolean(row),
      notificationsEnabled: row ? Boolean(row.notifications_enabled) : false,
      account: row
    });
  } catch (error) { next(error); }
});

router.patch('/preferences', requireAuth, async (req, res, next) => {
  try {
    const enabled = Boolean(req.body?.enabled);
    const linked = await pool.query('SELECT 1 FROM telegram_account_links WHERE member_id=$1::uuid LIMIT 1', [req.auth.sub]);
    if (!linked.rowCount) {
      return res.status(400).json({ success: false, message: 'Connect your Telegram account first.' });
    }
    await pool.query(`
      INSERT INTO telegram_notification_preferences(member_id,enabled,updated_at)
      VALUES($1::uuid,$2,NOW())
      ON CONFLICT(member_id) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=NOW()
    `, [req.auth.sub, enabled]);
    res.json({
      success: true,
      notificationsEnabled: enabled,
      message: enabled ? 'Telegram notifications turned on.' : 'Telegram notifications muted.'
    });
  } catch (error) { next(error); }
});

router.delete('/link', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      'DELETE FROM telegram_account_links WHERE member_id=$1::uuid RETURNING member_id',
      [req.auth.sub]
    );
    res.json({ success: true, unlinked: Boolean(result.rowCount), message: result.rowCount ? 'Telegram account disconnected.' : 'No Telegram account was linked.' });
  } catch (error) { next(error); }
});

async function handleStart(message, token) {
  const chat = message.chat;
  if (chat.type !== 'private') {
    await sendMessage(chat.id, 'For account security, PeerOrbit account linking is available only in a private chat with this bot.');
    return;
  }
  if (!token) {
    await sendMessage(chat.id,
      '👋 <b>Welcome to PeerOrbit Notifications!</b>\n\n' +
      'Connect each PeerOrbit UID separately from your authenticated PeerOrbit dashboard. Use /myaccounts to view linked accounts or /help for commands.');
    return;
  }
  if (!/^[A-Za-z0-9_-]{30,64}$/.test(token)) {
    await sendMessage(chat.id, 'This account-linking link is invalid. Generate a new link from your PeerOrbit dashboard.');
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tokenRow = await client.query(`
      SELECT t.member_id,t.expires_at,t.consumed_at,m.full_name,m.user_code,m.status
      FROM telegram_link_tokens t
      JOIN members m ON m.id=t.member_id
      WHERE t.token_hash=$1
      FOR UPDATE OF t
    `, [hashToken(token)]);
    const row = tokenRow.rows[0];
    if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now() || row.status !== 'active') {
      await client.query('ROLLBACK');
      await sendMessage(chat.id, 'This linking link has expired or was already used. Sign in to PeerOrbit and generate a new one.');
      return;
    }
    const existing = await client.query(
      'SELECT chat_id FROM telegram_account_links WHERE member_id=$1::uuid FOR UPDATE',
      [row.member_id]
    );
    if (existing.rowCount && existing.rows[0].chat_id !== String(chat.id)) {
      await client.query('ROLLBACK');
      await sendMessage(chat.id, 'This PeerOrbit UID is already linked to another Telegram chat. Disconnect it from that account first, then generate a new linking link.');
      return;
    }
    await client.query(`
      INSERT INTO telegram_chats(chat_id,chat_type,first_name,username,last_seen_at)
      VALUES($1,'private',$2,$3,NOW())
      ON CONFLICT(chat_id) DO UPDATE SET first_name=EXCLUDED.first_name,username=EXCLUDED.username,last_seen_at=NOW()
    `, [String(chat.id), String(message.from?.first_name || '').slice(0,120), message.from?.username ? String(message.from.username).slice(0,64) : null]);
    const linkInsert = await client.query(`
      INSERT INTO telegram_account_links(member_id,chat_id)
      VALUES($1::uuid,$2)
      ON CONFLICT(member_id) DO UPDATE
        SET updated_at=NOW()
        WHERE telegram_account_links.chat_id=EXCLUDED.chat_id
      RETURNING id
    `, [row.member_id, String(chat.id)]);
    if (!linkInsert.rowCount) {
      await client.query('ROLLBACK');
      await sendMessage(chat.id, 'This PeerOrbit UID is already connected to a different Telegram chat. Disconnect the old connection from its PeerOrbit dashboard before linking it here.');
      return;
    }
    await client.query('UPDATE telegram_link_tokens SET consumed_at=NOW() WHERE token_hash=$1', [hashToken(token)]);
    await client.query('INSERT INTO telegram_notification_preferences(member_id) VALUES($1::uuid) ON CONFLICT(member_id) DO NOTHING', [row.member_id]);
    await client.query('COMMIT');
    await sendMessage(chat.id,
      `✅ <b>PeerOrbit account connected successfully!</b>\n\n<b>${escapeHtml(row.user_code || 'PeerOrbit UID')}</b> · ${escapeHtml(row.full_name)}\n\nUse /myaccounts to view all accounts linked to this Telegram chat.`);
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally { client.release(); }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

async function handleCommand(message) {
  const chatId = String(message.chat.id);
  const text = String(message.text || '').trim();
  const [rawCommand, ...args] = text.split(/\s+/);
  const command = rawCommand.split('@')[0].toLowerCase();
  if (command === '/start') return handleStart(message, args[0] || '');
  if (message.chat.type !== 'private') {
    await sendMessage(chatId, 'Please use this command in a private chat with PeerOrbit Bot.');
    return;
  }
  if (command === '/help') {
    await sendMessage(chatId,
      '<b>PeerOrbit Bot commands</b>\n' +
      '/myaccounts — View connected PeerOrbit UIDs\n' +
      '/adduid — Instructions to connect another UID\n' +
      '/removeuid UID — Disconnect one linked UID\n' +
      '/notifications — View notification settings\n' +
      '/notifications on UID — Enable notifications for a UID\n' +
      '/notifications off UID — Disable notifications for a UID');
    return;
  }
  if (command === '/adduid') {
    await sendMessage(chatId, 'To add another UID, sign in to that PeerOrbit account, tap Connect Telegram, then open the new one-time link here. Each UID must be verified separately.');
    return;
  }
  if (command === '/myaccounts') {
    const accounts = await pool.query(`
      SELECT m.user_code,m.referral_code,m.full_name,l.linked_at,COALESCE(p.enabled,TRUE) AS enabled
      FROM telegram_account_links l
      JOIN members m ON m.id=l.member_id
      LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
      WHERE l.chat_id=$1 AND m.status='active'
      ORDER BY l.linked_at ASC
    `, [chatId]);
    if (!accounts.rowCount) {
      await sendMessage(chatId, 'No PeerOrbit accounts are connected yet. Sign in to PeerOrbit → Connect Telegram.');
      return;
    }
    const list = accounts.rows.map((a, index) =>
      `${index + 1}. <b>${escapeHtml(a.user_code || a.referral_code)}</b> · ${escapeHtml(a.full_name)}\n   Notifications: ${a.enabled ? 'ON' : 'OFF'}`
    ).join('\n\n');
    await sendMessage(chatId, `<b>Your connected PeerOrbit accounts</b>\n\n${list}`);
    return;
  }
  if (command === '/removeuid') {
    const uid = String(args[0] || '').trim().toUpperCase();
    if (!uid || uid.length > 32) {
      await sendMessage(chatId, 'Usage: <code>/removeuid YOUR_UID</code>\nThis removes only the specified account linked to this Telegram chat.');
      return;
    }
    const removed = await pool.query(`
      DELETE FROM telegram_account_links l
      USING members m
      WHERE l.member_id=m.id AND l.chat_id=$1
        AND (UPPER(m.user_code)=UPPER($2) OR UPPER(m.referral_code)=UPPER($2))
      RETURNING m.user_code,m.referral_code,m.full_name
    `, [chatId, uid]);
    await sendMessage(chatId, removed.rowCount
      ? `🔓 Disconnected <b>${escapeHtml(removed.rows[0].user_code || removed.rows[0].referral_code)}</b> · ${escapeHtml(removed.rows[0].full_name)}. Other linked accounts are unchanged.`
      : 'That UID is not linked to this Telegram chat.');
    return;
  }
  if (command === '/notifications') {
    const action = String(args[0] || '').toLowerCase();
    const uid = String(args[1] || '').trim().toUpperCase();
    if (['on','off'].includes(action) && uid) {
      const updated = await pool.query(`
        UPDATE telegram_notification_preferences p SET enabled=$3,updated_at=NOW()
        FROM members m JOIN telegram_account_links l ON l.member_id=m.id
        WHERE p.member_id=m.id AND l.chat_id=$1
          AND (UPPER(m.user_code)=UPPER($2) OR UPPER(m.referral_code)=UPPER($2))
        RETURNING m.user_code,m.referral_code,m.full_name
      `, [chatId, uid, action === 'on']);
      if (!updated.rowCount) {
        const inserted = await pool.query(`
          INSERT INTO telegram_notification_preferences(member_id,enabled)
          SELECT m.id,$3 FROM members m JOIN telegram_account_links l ON l.member_id=m.id
          WHERE l.chat_id=$1 AND (UPPER(m.user_code)=UPPER($2) OR UPPER(m.referral_code)=UPPER($2))
          ON CONFLICT(member_id) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=NOW()
          RETURNING member_id
        `, [chatId, uid, action === 'on']);
        await sendMessage(chatId, inserted.rowCount ? `Notifications ${action.toUpperCase()} for ${escapeHtml(uid)}.` : 'That UID is not linked to this Telegram chat.');
        return;
      }
      await sendMessage(chatId, `Notifications ${action.toUpperCase()} for <b>${escapeHtml(updated.rows[0].user_code || updated.rows[0].referral_code)}</b> · ${escapeHtml(updated.rows[0].full_name)}.`);
      return;
    }
    const prefs = await pool.query(`
      SELECT m.user_code,m.referral_code,m.full_name,COALESCE(p.enabled,TRUE) AS enabled
      FROM telegram_account_links l JOIN members m ON m.id=l.member_id
      LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
      WHERE l.chat_id=$1 ORDER BY m.user_code
    `, [chatId]);
    const list = prefs.rows.map(a => `${escapeHtml(a.user_code || a.referral_code)} · ${escapeHtml(a.full_name)}: <b>${a.enabled ? 'ON' : 'OFF'}</b>`).join('\n');
    await sendMessage(chatId, `<b>Notification preferences</b>\n\n${list || 'No linked accounts.'}\n\nUse <code>/notifications off UID</code> or <code>/notifications on UID</code>.`);
    return;
  }
  await sendMessage(chatId, 'I did not recognize that command. Send /help to see available commands.');
}

router.post('/webhook', async (req, res, next) => {
  try {
    const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const supplied = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
    if (!expected || !supplied || !crypto.timingSafeEqual(
      crypto.createHash('sha256').update(expected).digest(),
      crypto.createHash('sha256').update(supplied).digest()
    )) {
      return res.status(401).json({ success: false, message: 'Invalid Telegram webhook secret.' });
    }
    const updateId = Number(req.body?.update_id);
    if (!Number.isSafeInteger(updateId) || updateId < 0) {
      return res.status(200).json({ success: true, ignored: true });
    }
    const claimed = await pool.query(`
      INSERT INTO telegram_webhook_updates(update_id,status)
      VALUES($1::bigint,'PROCESSING')
      ON CONFLICT(update_id) DO UPDATE
        SET status='PROCESSING',attempts=telegram_webhook_updates.attempts+1,last_error=NULL
        WHERE telegram_webhook_updates.status='FAILED'
      RETURNING update_id
    `, [updateId]);
    if (!claimed.rowCount) return res.status(200).json({ success:true, duplicate:true });
    try {
      const message = req.body?.message;
      if (message?.text) await handleCommand(message);
      await pool.query("UPDATE telegram_webhook_updates SET status='PROCESSED',processed_at=NOW(),last_error=NULL WHERE update_id=$1::bigint", [updateId]);
      return res.status(200).json({ success:true });
    } catch (processingError) {
      await pool.query("UPDATE telegram_webhook_updates SET status='FAILED',last_error=$2 WHERE update_id=$1::bigint", [updateId, String(processingError.message || 'Webhook processing failed').slice(0,500)]);
      // Return 200 on non-retryable Telegram delivery errors (e.g. user blocked bot)
      // so Telegram does not repeatedly hammer the webhook for 24 hours.
      const status = Number(processingError?.status || 0);
      if (processingError?.code === 'TELEGRAM_API_ERROR' && (status === 400 || status === 403)) {
        return res.status(200).json({ success: false, ignored: true, reason: 'DELIVERY_REJECTED' });
      }
      throw processingError;
    }
  } catch (error) { next(error); }
});

module.exports = router;
