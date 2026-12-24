
const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { telegramApi, sendMessage, buildNotificationText, processNotificationQueue, enqueueReminders } = require('../services/telegram/notificationService');

const router = express.Router();
router.use(requireAuth, requireAdmin);

async function requireTelegramAdmin(req, res, next) {
  try {
    if (['admin','master_admin'].includes(req.auth?.role)) return next();
    const result = await pool.query('SELECT departments,status FROM admin_accounts WHERE id=$1', [req.auth.sub]);
    const row = result.rows[0];
    if (!row || row.status !== 'active') return res.status(403).json({ success:false, message:'Admin account is disabled or unavailable.' });
    if (!Array.isArray(row.departments) || !row.departments.includes('telegram_management')) return res.status(403).json({ success:false, message:'Telegram Management department access required.' });
    next();
  } catch (error) { next(error); }
}
router.use(requireTelegramAdmin);

router.get('/status', async (_req,res,next) => {
  try {
    const configured = Boolean(String(process.env.TELEGRAM_BOT_TOKEN || '').trim());
    const secretConfigured = Boolean(String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim());
    let bot = null, webhook = null, connectionError = '';
    if (configured) {
      try {
        bot = await telegramApi('getMe');
        webhook = await telegramApi('getWebhookInfo');
      } catch (error) { connectionError = error.message; }
    }
    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM telegram_account_links) AS linked_accounts,
        (SELECT COUNT(DISTINCT chat_id)::int FROM telegram_account_links) AS linked_chats,
        (SELECT COUNT(*)::int FROM telegram_notification_logs WHERE status='SENT') AS sent,
        (SELECT COUNT(*)::int FROM telegram_notification_queue WHERE status='FAILED') AS failed,
        (SELECT COUNT(*)::int FROM telegram_notification_queue WHERE status IN ('PENDING','PROCESSING')) AS queued
    `);
    res.json({ success:true, configured, secretConfigured, bot:bot ? {id:bot.id,username:bot.username,firstName:bot.first_name} : null,
      webhook:webhook ? {url:webhook.url,hasCustomCertificate:webhook.has_custom_certificate,pendingUpdateCount:webhook.pending_update_count,lastErrorDate:webhook.last_error_date,lastErrorMessage:webhook.last_error_message} : null,
      counts:counts.rows[0],connectionError });
  } catch (error) { next(error); }
});

router.post('/webhook/register', async (req,res,next) => {
  try {
    const base = String(process.env.PUBLIC_APP_URL || process.env.APP_BASE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '').trim().replace(/\/+$/,'');
    if (!base) return res.status(503).json({success:false,message:'Set PUBLIC_APP_URL to your public PeerOrbit application URL before registering the Telegram webhook.'});
    const normalizedBase = /^https?:\/\//i.test(base) ? base : `https://${base}`;
    const url = `${normalizedBase}/api/telegram/webhook`;
    const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (secret.length < 32) return res.status(503).json({success:false,message:'Set TELEGRAM_WEBHOOK_SECRET to a random value of at least 32 characters.'});
    const result = await telegramApi('setWebhook',{url,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});
    res.json({success:true,webhookUrl:url,telegramResult:result});
  } catch (error) { next(error); }
});

router.get('/accounts', async (req,res,next) => {
  try {
    const search = String(req.query.search || '').trim().slice(0,80);
    const values = [];
    let where = '';
    if (search) {
      values.push(`%${search}%`);
      where = `WHERE m.user_code ILIKE $1 OR m.full_name ILIKE $1 OR m.email ILIKE $1 OR c.username ILIKE $1`;
    }
    const result = await pool.query(`
      SELECT m.user_code,m.full_name,m.email,c.chat_id,c.username,c.first_name,l.linked_at,
             COALESCE(p.enabled,TRUE) AS notifications_enabled
      FROM telegram_account_links l
      JOIN members m ON m.id=l.member_id
      JOIN telegram_chats c ON c.chat_id=l.chat_id
      LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
      ${where}
      ORDER BY l.linked_at DESC LIMIT 250
    `, values);
    res.json({success:true,accounts:result.rows});
  } catch(error){next(error);}
});

router.get('/logs', async (req,res,next) => {
  try {
    const limit = Math.max(1,Math.min(100,Number.parseInt(req.query.limit,10)||50));
    const result = await pool.query(`
      SELECT l.id,l.event_type,l.status,l.error_message,l.created_at,l.chat_id,
             m.user_code,m.full_name
      FROM telegram_notification_logs l
      LEFT JOIN members m ON m.id=l.member_id
      ORDER BY l.created_at DESC LIMIT $1
    `,[limit]);
    res.json({success:true,logs:result.rows});
  } catch(error){next(error);}
});

router.post('/test', async (req,res,next) => {
  try {
    const uid=String(req.body?.uid||'').trim().toUpperCase();
    if(!uid) return res.status(400).json({success:false,message:'Enter a linked PeerOrbit UID.'});
    const result=await pool.query(`
      SELECT m.id,m.full_name,m.user_code,m.referral_code,l.chat_id
      FROM telegram_account_links l JOIN members m ON m.id=l.member_id
      WHERE UPPER(m.user_code)=UPPER($1) OR UPPER(m.referral_code)=UPPER($1)
      LIMIT 1
    `,[uid]);
    if(!result.rowCount) return res.status(404).json({success:false,message:'No Telegram-linked PeerOrbit UID was found.'});
    const member=result.rows[0];
    const sent=await sendMessage(member.chat_id,buildNotificationText('TEST_NOTIFICATION',member,{message:'Admin test'}).replace('PeerOrbit account update','Telegram connection test')+'\n\nThis is an administrator test message.');
    res.json({success:true,messageId:sent.message_id,message:'Test notification sent.'});
  } catch(error){next(error);}
});

router.post('/queue/process', async (_req,res,next) => {
  try {
    const remindersQueued = await enqueueReminders();
    const delivery = await processNotificationQueue({ limit: 50 });
    res.json({ success:true, remindersQueued, delivery });
  } catch(error){next(error);}
});

router.post('/queue/retry', async (_req,res,next) => {
  try {
    const result=await pool.query(`
      UPDATE telegram_notification_queue SET status='PENDING',attempts=0,available_at=NOW(),locked_at=NULL,last_error=NULL
      WHERE status='FAILED' AND attempts>=6
      RETURNING id
    `);
    const delivery = await processNotificationQueue({ limit: 50 }).catch(() => null);
    res.json({success:true,requeued:result.rowCount,delivery});
  } catch(error){next(error);}
});

router.post('/accounts/:uid/unlink', async (req,res,next) => {
  try {
    const uid=String(req.params.uid||'').trim().toUpperCase();
    const result=await pool.query(`
      DELETE FROM telegram_account_links l USING members m
      WHERE l.member_id=m.id AND UPPER(m.user_code)=UPPER($1)
      RETURNING m.user_code,m.full_name
    `,[uid]);
    if(!result.rowCount) return res.status(404).json({success:false,message:'Linked UID not found.'});
    res.json({success:true,message:`Telegram link removed for ${result.rows[0].user_code}.`});
  } catch(error){next(error);}
});

module.exports = router;
