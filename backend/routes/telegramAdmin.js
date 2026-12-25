
const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const {
  telegramApi,
  sendMessage,
  sendPhoto,
  buildNotificationText,
  buildBroadcastText,
  processNotificationQueue,
  enqueueReminders
} = require('../services/telegram/notificationService');

let _broadcastTableReady = false;
async function ensureBroadcastTable() {
  if (_broadcastTableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_broadcasts (
      id BIGSERIAL PRIMARY KEY,
      kind VARCHAR(20) NOT NULL DEFAULT 'NOTICE' CHECK (kind IN ('BANNER','OFFER','NOTICE')),
      title VARCHAR(140) NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      has_uploaded_image BOOLEAN NOT NULL DEFAULT FALSE,
      target_type VARCHAR(20) NOT NULL DEFAULT 'ALL' CHECK (target_type IN ('ALL','UID')),
      target_uid VARCHAR(64),
      include_muted BOOLEAN NOT NULL DEFAULT FALSE,
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'SENT',
      created_by VARCHAR(160),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS telegram_broadcasts_created_idx ON telegram_broadcasts(created_at DESC);
  `);
  _broadcastTableReady = true;
}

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
    const delivery = await processNotificationQueue({ limit: 500, concurrency: 20 });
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
    const delivery = await processNotificationQueue({ limit: 500, concurrency: 20 }).catch(() => null);
    res.json({success:true,requeued:result.rowCount,delivery});
  } catch(error){next(error);}
});

// Admin Broadcast studio: send company banners, offers & notices (with image + caption) directly to users' Telegram bot.
router.get('/broadcasts', async (_req,res,next) => {
  try {
    await ensureBroadcastTable();
    const result = await pool.query(`
      SELECT id,kind,title,message,image_url,has_uploaded_image,target_type,target_uid,
             include_muted,total_recipients,sent_count,failed_count,status,created_by,created_at
      FROM telegram_broadcasts
      ORDER BY created_at DESC LIMIT 30
    `);
    res.json({ success:true, broadcasts:result.rows });
  } catch(error){next(error);}
});

router.post('/broadcasts', async (req,res,next) => {
  try {
    await ensureBroadcastTable();
    const kind = ['BANNER','OFFER','NOTICE'].includes(String(req.body?.kind || '').toUpperCase())
      ? String(req.body.kind).toUpperCase()
      : 'NOTICE';
    const title = String(req.body?.title || '').trim().slice(0, 140);
    const message = String(req.body?.message || '').trim().slice(0, 4000);
    const imageUrl = String(req.body?.imageUrl || '').trim();
    const imageData = String(req.body?.imageData || '').trim();
    const targetType = String(req.body?.targetType || 'ALL').toUpperCase() === 'UID' ? 'UID' : 'ALL';
    const targetUid = String(req.body?.targetUid || '').trim().toUpperCase().slice(0, 64);
    const includeMuted = req.body?.includeMuted === true;

    const photo = imageData || imageUrl;
    if (!title && !message && !photo) {
      return res.status(400).json({ success:false, message:'Add a title, message, or image before sending.' });
    }
    if (photo && !imageData && !/^https:\/\/\S+/i.test(imageUrl)) {
      return res.status(400).json({ success:false, message:'Image URL must start with https://' });
    }
    if (imageData && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(imageData)) {
      return res.status(400).json({ success:false, message:'Only PNG, JPG, WEBP, or GIF images are supported.' });
    }
    if (imageData && imageData.length > 5_600_000) {
      return res.status(400).json({ success:false, message:'Uploaded image is too large (max ~4 MB).' });
    }
    if (targetType === 'UID' && !targetUid) {
      return res.status(400).json({ success:false, message:'Enter a target PeerOrbit UID or switch to All Linked Users.' });
    }

    // Deduplicate by chat_id so users with multiple linked UIDs receive the banner only once.
    let recipientsRes;
    if (targetType === 'UID') {
      recipientsRes = await pool.query(`
        SELECT DISTINCT ON (l.chat_id) l.chat_id, m.id AS member_id, m.user_code
        FROM telegram_account_links l
        JOIN members m ON m.id=l.member_id
        LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
        WHERE (UPPER(m.user_code)=UPPER($1) OR UPPER(m.referral_code)=UPPER($1))
          AND m.status='active'
        ORDER BY l.chat_id, l.linked_at DESC
      `, [targetUid]);
    } else {
      recipientsRes = await pool.query(`
        SELECT DISTINCT ON (l.chat_id) l.chat_id, m.id AS member_id, m.user_code
        FROM telegram_account_links l
        JOIN members m ON m.id=l.member_id
        LEFT JOIN telegram_notification_preferences p ON p.member_id=m.id
        WHERE m.status='active'
          AND ($1::boolean = TRUE OR COALESCE(p.enabled, TRUE) = TRUE)
        ORDER BY l.chat_id, l.linked_at DESC
      `, [includeMuted]);
    }

    const recipients = recipientsRes.rows;
    if (!recipients.length) {
      return res.status(404).json({
        success:false,
        message: targetType === 'UID'
          ? `No active Telegram link found for UID ${targetUid}.`
          : 'No eligible linked Telegram chats found.'
      });
    }

    const formattedText = buildBroadcastText({ kind, title, message });
    if (photo && formattedText.length > 1024) {
      return res.status(400).json({
        success:false,
        message:'Telegram photo captions must be under 1024 characters. Please shorten the title or message.'
      });
    }

    const inserted = await pool.query(`
      INSERT INTO telegram_broadcasts(kind,title,message,image_url,has_uploaded_image,target_type,target_uid,include_muted,total_recipients,status,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'SENDING',$10)
      RETURNING id
    `, [kind, title, message, imageData ? null : (imageUrl || null), Boolean(imageData), targetType, targetType === 'UID' ? targetUid : null, includeMuted, recipients.length, String(req.auth?.email || 'admin')]);
    const broadcastId = inserted.rows[0].id;

    let sentCount = 0;
    let failedCount = 0;
    let cursor = 0;
    const concurrency = Math.min(20, recipients.length);
    const failedLogs = [];
    const sentLogs = [];

    const runWorker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= recipients.length) return;
        const r = recipients[idx];
        try {
          const sent = photo
            ? await sendPhoto(r.chat_id, photo, formattedText)
            : await sendMessage(r.chat_id, formattedText);
          sentCount++;
          sentLogs.push({ memberId: r.member_id, chatId: String(r.chat_id), msgId: sent?.message_id || null });
        } catch (err) {
          failedCount++;
          failedLogs.push({ memberId: r.member_id, chatId: String(r.chat_id), err: String(err?.message || 'Broadcast failed').slice(0, 400) });
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

    const finalStatus = sentCount === 0 ? 'FAILED' : (failedCount > 0 ? 'PARTIAL' : 'SENT');
    await pool.query(`
      UPDATE telegram_broadcasts SET sent_count=$2, failed_count=$3, status=$4 WHERE id=$1
    `, [broadcastId, sentCount, failedCount, finalStatus]);

    const logEvent = `BROADCAST_${kind}`;
    const logOps = [];
    if (sentLogs.length) {
      logOps.push(pool.query(`
        INSERT INTO telegram_notification_logs(member_id,chat_id,event_type,status,telegram_message_id)
        SELECT * FROM UNNEST($1::uuid[], $2::varchar[], $3::varchar[], $4::varchar[], $5::bigint[])
      `, [sentLogs.map(x => x.memberId), sentLogs.map(x => x.chatId), sentLogs.map(() => logEvent), sentLogs.map(() => 'SENT'), sentLogs.map(x => x.msgId)]));
    }
    if (failedLogs.length) {
      logOps.push(pool.query(`
        INSERT INTO telegram_notification_logs(member_id,chat_id,event_type,status,error_message)
        SELECT * FROM UNNEST($1::uuid[], $2::varchar[], $3::varchar[], $4::varchar[], $5::text[])
      `, [failedLogs.map(x => x.memberId), failedLogs.map(x => x.chatId), failedLogs.map(() => logEvent), failedLogs.map(() => 'FAILED'), failedLogs.map(x => x.err)]));
    }
    if (logOps.length) await Promise.all(logOps);

    res.status(201).json({
      success:true,
      broadcastId,
      kind,
      totalRecipients: recipients.length,
      sentCount,
      failedCount,
      status: finalStatus,
      message: `Broadcast ${finalStatus.toLowerCase()}: ${sentCount} sent · ${failedCount} failed of ${recipients.length} chat(s).`
    });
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
