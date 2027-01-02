const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getAddress, verifyMessage } = require('ethers');
const { pool } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const storage = require('../services/supportStorage');
const { compressSupportMedia } = require('../services/supportMedia');
const { rateLimit } = require('express-rate-limit');

const member = express.Router();
const admin = express.Router();
const storageRouter = express.Router();
const MAX_BYTES = 250 * 1024 * 1024;
const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_CHUNK_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_RETENTION_DAYS = 7;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uploadLimiter = rateLimit({windowMs:60*60*1000,limit:20,standardHeaders:true,legacyHeaders:false,message:{success:false,message:'Too many upload requests. Please try again later.'}});
const ticketLimiter = rateLimit({windowMs:60*60*1000,limit:5,standardHeaders:true,legacyHeaders:false,message:{success:false,message:'You have submitted several tickets recently. Please wait before creating another.'}});
const walletProofLimiter = rateLimit({windowMs:60*60*1000,limit:10,standardHeaders:true,legacyHeaders:false,message:{success:false,message:'Too many wallet verification attempts. Please try again later.'}});
const ALLOWED_TYPES = new Set(['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime']);
const fail = (message, status=400) => Object.assign(new Error(message), { status });
function walletAddress(value) {
  try { return getAddress(String(value || '').trim()).toLowerCase(); }
  catch { throw fail('Enter a valid EVM wallet address.'); }
}
function ticketCode() { return `PG-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`; }
function ticketShape(row) {
  return { id: row.id, ticketId: row.ticket_code, category: row.category, subject: row.subject, description: row.description,
    status: row.status, priority: row.priority, createdAt: row.created_at, updatedAt: row.updated_at, closedAt: row.closed_at,
    email: row.email, userId: row.user_code, fullName: row.full_name, oldWallet: row.old_wallet_address,
    proposedWallet: row.proposed_wallet_address, walletVerified: Boolean(row.wallet_verified_at), walletVerifiedAt: row.wallet_verified_at, walletChangeType: row.wallet_change_type || 'NORMAL', workflowState: row.workflow_state || row.status, approvedAt: row.approved_at, approvedBy: row.approved_by, securityHoldAt: row.security_hold_at, newWalletVerifiedAt: row.new_wallet_verified_at, decision: row.decision, decisionReason: row.decision_reason };
}
async function ensureTicketOwner(client, ticketId, memberId) {
  const r = await client.query('SELECT * FROM support_tickets WHERE id=$1::uuid AND member_id=$2::uuid', [ticketId, memberId]);
  if (!r.rowCount) throw fail('Ticket not found.', 404);
  return r.rows[0];
}
async function attachmentsForTicket(client, ticketId) {
  const r = await client.query('SELECT id,file_name,content_type,size_bytes,created_at FROM support_attachments WHERE ticket_id=$1::uuid ORDER BY created_at', [ticketId]);
  return r.rows.map(x => ({ id:x.id, fileName:x.file_name, contentType:x.content_type, sizeBytes:Number(x.size_bytes), createdAt:x.created_at }));
}

member.use(requireAuth);
member.param('id',(req,res,next,value)=>UUID_RE.test(String(value))?next():res.status(400).json({success:false,message:'Invalid resource ID.'}));
member.get('/profile', async (req,res,next) => {
  try { const r=await pool.query("SELECT email,user_code,full_name,verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'",[req.auth.sub]); if(!r.rowCount)return res.status(404).json({success:false,message:'Member account not found.'}); res.json({success:true,profile:{email:r.rows[0].email,userId:r.rows[0].user_code,fullName:r.rows[0].full_name,walletAddress:r.rows[0].verified_wallet_address||''}}); }
  catch(e){next(e);}
});
member.get('/tickets', async(req,res,next)=>{
  try { const r=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.member_id=$1::uuid ORDER BY t.created_at DESC LIMIT 100`,[req.auth.sub]); res.json({success:true,tickets:r.rows.map(ticketShape)}); }
  catch(e){next(e);}
});
// Lightweight check used by the dashboard so it never downloads 100 full tickets
// just to detect an approved wallet replacement awaiting verification.
member.get('/wallet-change/pending', async(req,res,next)=>{
  try {
    const r=await pool.query(`SELECT t.id,t.ticket_code,t.category,t.status,t.workflow_state,t.proposed_wallet_address,t.old_wallet_address,t.approved_at
      FROM support_tickets t
      WHERE t.member_id=$1::uuid AND t.category='WALLET_CHANGE'
        AND t.status='AWAITING_NEW_WALLET_VERIFICATION'
        AND t.workflow_state='AWAITING_NEW_WALLET_VERIFICATION'
        AND t.proposed_wallet_address IS NOT NULL
      ORDER BY t.approved_at DESC NULLS LAST LIMIT 1`,[req.auth.sub]);
    const row=r.rows[0];
    res.json({success:true,ticket:row?{id:row.id,ticketId:row.ticket_code,category:row.category,status:row.status,workflowState:row.workflow_state,proposedWallet:row.proposed_wallet_address,oldWallet:row.old_wallet_address,approvedAt:row.approved_at}:null});
  } catch(e){next(e);}
});
member.post('/uploads', uploadLimiter, async(req,res,next)=>{
  try {
    const name=String(req.body?.fileName||'').trim().slice(0,180), type=String(req.body?.contentType||'').toLowerCase(), size=Number(req.body?.sizeBytes);
    if(!name || !ALLOWED_TYPES.has(type) || !Number.isSafeInteger(size) || size<=0 || size>MAX_BYTES) throw fail('Upload must be an image or video no larger than 250 MB.');
    const id=crypto.randomUUID(), key=`support/${req.auth.sub}/${id}`;
    const localMode = storage.isLocalMode();
    const expires = localMode ? 1800 : 900;
    const url = storage.presign('PUT', key, expires, type);
    await pool.query(`INSERT INTO support_upload_intents(id,member_id,object_key,file_name,content_type,size_bytes,expires_at) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::bigint,NOW()+($7::int * INTERVAL '1 second'))`,[id,req.auth.sub,key,name,type,size,expires]);
    const upload = { id, url, method: 'PUT', headers: { 'Content-Type': type }, expiresIn: expires, chunked: false };
    if (localMode) {
      upload.chunked = true;
      upload.chunkSize = CHUNK_SIZE;
      upload.chunkUrl = storage.presignLocalEndpoint('/api/support/storage/chunk', { method: 'PUT', key, expires, contentType: type });
      upload.finalizeUrl = storage.presignLocalEndpoint('/api/support/storage/finalize', { method: 'PUT', key, expires, contentType: type });
    }
    res.status(201).json({success:true,upload});
  } catch(e){next(e);}
});
member.post('/tickets', ticketLimiter, async(req,res,next)=>{
  const client=await pool.connect();
  try {
    const subject=String(req.body?.subject||'').trim(), description=String(req.body?.description||'').trim();
    const category=req.body?.category==='WALLET_CHANGE'?'WALLET_CHANGE':'GENERAL';
    const { checkActionMaintenance } = require('../services/systemPersonalisation');
    const gate = await checkActionMaintenance(category === 'WALLET_CHANGE' ? 'walletChangeRequests' : 'supportTickets');
    if (gate.blocked) {
      return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: gate.message });
    }
    const changeType=String(req.body?.walletChangeType||'NORMAL').toUpperCase()==='COMPROMISED'?'COMPROMISED':'NORMAL';
    const ids=Array.isArray(req.body?.uploadIds)?[...new Set(req.body.uploadIds.map(String))]:[];
    if(ids.some(id=>!UUID_RE.test(id)))throw fail('Invalid attachment upload reference.');
    if(subject.length<4||subject.length>140||description.length<10||description.length>5000) throw fail('Subject must be 4–140 characters and description 10–5,000 characters.');
    if(ids.length>5) throw fail('You can attach up to 5 files per ticket.');
    await client.query('BEGIN');
    const memberRow=await client.query("SELECT id,email,verified_wallet_address FROM members WHERE id=$1::uuid AND status='active' FOR UPDATE",[req.auth.sub]);
    if(!memberRow.rowCount) throw fail('Active member account required.',403);
    let oldWallet=null, proposedWallet=null, status='OPEN';
    if(category==='WALLET_CHANGE') {
      if(!memberRow.rows[0].verified_wallet_address) throw fail('This account does not have a currently linked wallet to replace.',409);
      proposedWallet=walletAddress(req.body?.proposedWallet);
      oldWallet=String(memberRow.rows[0].verified_wallet_address).toLowerCase();
      if(proposedWallet===oldWallet) throw fail('The replacement wallet must be different from the current wallet.');
      const assigned=await client.query('SELECT id FROM members WHERE LOWER(verified_wallet_address)=LOWER($1) AND id<>$2::uuid LIMIT 1',[proposedWallet,req.auth.sub]);
      if(assigned.rowCount) throw fail('This wallet is already linked to another PEERORBIT account.',409);
      status='OPEN';
    }
    const ticketId=crypto.randomUUID(), code=ticketCode();
    const ticket=await client.query(`INSERT INTO support_tickets(id,ticket_code,member_id,category,subject,description,status,old_wallet_address,proposed_wallet_address,wallet_change_type,workflow_state,priority)
      VALUES($1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[ticketId,code,req.auth.sub,category,subject,description,status,oldWallet,proposedWallet,changeType,category==='WALLET_CHANGE'?'REQUEST_SUBMITTED':'GENERAL',changeType==='COMPROMISED'?'URGENT':'NORMAL']);
    const uploads=ids.length?await client.query(`SELECT * FROM support_upload_intents WHERE id=ANY($1::uuid[]) AND member_id=$2::uuid AND used_at IS NULL AND expires_at>NOW() FOR UPDATE`,[ids,req.auth.sub]):{rows:[]};
    if(uploads.rows.length!==ids.length) throw fail('One or more uploaded files are invalid or expired. Please upload them again.',409);
    if(category==='WALLET_CHANGE'&&!uploads.rows.some(x=>String(x.content_type||'').startsWith('video/'))) throw fail('Wallet-change requests require a face video showing the identity document held in hand.',422);
    const total=uploads.rows.reduce((n,x)=>n+Number(x.size_bytes),0);
    if(total>MAX_BYTES) throw fail('Total attachments cannot exceed 250 MB.');
    for(const upload of uploads.rows) {
      const found=await storage.headObject(upload.object_key);
      if(!found || found.size<=0 || found.size>MAX_BYTES) throw fail(`Attachment ${upload.file_name} was not uploaded completely.`,422);
      const expectedType = String(upload.content_type).toLowerCase();
      if (found.compressed) {
        if (Number(found.originalSize) !== Number(upload.size_bytes)) {
          throw fail(`Attachment ${upload.file_name} size mismatch after upload. Please upload again.`,422);
        }
        if (found.originalContentType && found.originalContentType.toLowerCase() !== expectedType) {
          throw fail(`Attachment ${upload.file_name} content type does not match.`,422);
        }
      } else if (found.size !== Number(upload.size_bytes) || (found.contentType && found.contentType.toLowerCase() !== expectedType)) {
        throw fail(`Attachment ${upload.file_name} was not uploaded completely or its content type does not match.`,422);
      }
      const storedType = found.contentType ? found.contentType.toLowerCase() : upload.content_type;
      await client.query(`INSERT INTO support_attachments(ticket_id,upload_intent_id,object_key,file_name,content_type,size_bytes) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::bigint)`,[ticketId,upload.id,upload.object_key,upload.file_name,storedType,found.size]);
      await client.query('UPDATE support_upload_intents SET used_at=NOW() WHERE id=$1::uuid',[upload.id]);
    }
    await client.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,message) VALUES($1::uuid,'MEMBER',$2::uuid,$3)`,[ticketId,req.auth.sub,description]);
    if(category==='WALLET_CHANGE'){
      await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,event_key,event_note,metadata)
        VALUES($1::uuid,'MEMBER',$2::uuid,'REQUEST_SUBMITTED','Member submitted wallet replacement request',$3::jsonb)`,
        [ticketId,req.auth.sub,JSON.stringify({walletChangeType:changeType,proposedWallet})]);
    }
    await client.query('COMMIT');
    res.status(201).json({success:true,ticket:ticketShape({...ticket.rows[0],email:memberRow.rows[0].email}),message:category==='WALLET_CHANGE'?'Wallet-change request submitted. It is now awaiting identity and security review by an administrator. Do not sign the replacement wallet until admin approval.':'Support ticket submitted successfully.'});
  } catch(e){await client.query('ROLLBACK').catch(()=>{});next(e);} finally{client.release();}
});
member.post('/tickets/:id/wallet-challenge', walletProofLimiter, async(req,res,next)=>{
  const client=await pool.connect();
  try {
    const address=walletAddress(req.body?.address);
    await client.query('BEGIN');
    const ticket=await client.query(`SELECT t.id,t.ticket_code,t.member_id,t.proposed_wallet_address,t.status,t.approved_by,
        m.email,m.verified_wallet_address
      FROM support_tickets t JOIN members m ON m.id=t.member_id
      WHERE t.id=$1::uuid AND t.member_id=$2::uuid AND t.category='WALLET_CHANGE'
      FOR UPDATE OF t,m`,[req.params.id,req.auth.sub]);
    if(!ticket.rowCount) throw fail('Wallet-change ticket not found.',404);
    const row=ticket.rows[0];
    if(row.status!=='AWAITING_NEW_WALLET_VERIFICATION' || !row.approved_by ||
       address!==String(row.proposed_wallet_address).toLowerCase()) {
      throw fail('The connected wallet does not match this approved ticket or the ticket is no longer awaiting verification.',409);
    }
    const mapped=String(row.verified_wallet_address||'').toLowerCase();
    if(mapped && mapped!==address) {
      throw fail('A different wallet is currently mapped to this PEERORBIT account. Contact support before continuing.',409);
    }
    const id=crypto.randomUUID(), nonce=crypto.randomBytes(24).toString('hex'), expires=new Date(Date.now()+5*60*1000);
    const origin=String(req.headers.origin||process.env.APP_ORIGIN||'PEERORBIT').replace(/[\r\n]/g,'');
    const activeChainId = Number(process.env.PEERGOLD_CHAIN_ID || 97);
    const message=['PEERORBIT Wallet Change Ownership Verification','',`Ticket: ${row.ticket_code}`,`Account: ${req.auth.sub}`,`Wallet: ${address}`,`Chain ID: ${activeChainId}`,`Challenge: ${id}`,`Nonce: ${nonce}`,`Expires At: ${expires.toISOString()}`,`Origin: ${origin}`,'','Sign this message only to prove control of the proposed replacement wallet. It does not authorize a transfer.'].join('\n');
    await client.query(`INSERT INTO support_wallet_change_challenges(id,ticket_id,member_id,wallet_address,message,expires_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)`,[id,row.id,req.auth.sub,address,message,expires]);
    await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,event_key,event_note,metadata)
      VALUES($1::uuid,'MEMBER',$2::uuid,'NEW_WALLET_CONNECTED','Member connected the exact admin-approved replacement wallet',$3::jsonb)`,
      [row.id,req.auth.sub,JSON.stringify({walletAddress:address,challengeId:id,mappingAlreadyMatchesProposed:!!mapped})]);
    await client.query('COMMIT');
    res.status(201).json({success:true,challengeId:id,message,expiresAt:expires});
  } catch(e){await client.query('ROLLBACK').catch(()=>{});next(e);}
  finally{client.release();}
});

member.post('/tickets/:id/wallet-verify', walletProofLimiter, async(req,res,next)=>{
  const client=await pool.connect();
  try {
    const challengeId=String(req.body?.challengeId||''), signature=String(req.body?.signature||'');
    if(!UUID_RE.test(challengeId))throw fail('Invalid wallet verification challenge.');
    if(!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw fail('A valid wallet signature is required.');
    await client.query('BEGIN');
    const q=await client.query(`SELECT c.*,t.status,t.proposed_wallet_address,t.ticket_code,t.old_wallet_address,t.member_id,t.approved_by
      FROM support_wallet_change_challenges c JOIN support_tickets t ON t.id=c.ticket_id
      WHERE c.id=$1::uuid AND c.ticket_id=$2::uuid AND c.member_id=$3::uuid FOR UPDATE OF c,t`,[challengeId,req.params.id,req.auth.sub]);
    const c=q.rows[0];
    if(!c||c.consumed_at||new Date(c.expires_at).getTime()<=Date.now()||c.status!=='AWAITING_NEW_WALLET_VERIFICATION'||String(c.proposed_wallet_address).toLowerCase()!==String(c.wallet_address).toLowerCase()) throw fail('Wallet verification challenge is invalid, expired or already used.',409);
    let recovered=''; try{recovered=verifyMessage(c.message,signature).toLowerCase();}catch{}
    if(recovered!==String(c.wallet_address).toLowerCase()) throw fail('The signature does not match the proposed replacement wallet.',422);
    await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,event_key,event_note,metadata) VALUES($1::uuid,'MEMBER',$2::uuid,'CHALLENGE_SIGNED','Member signed the one-time replacement-wallet ownership challenge',$3::jsonb)`,[req.params.id,req.auth.sub,JSON.stringify({challengeId,walletAddress:c.wallet_address})]);
    const dup=await client.query('SELECT id FROM members WHERE LOWER(verified_wallet_address)=LOWER($1) AND id<>$2::uuid LIMIT 1',[c.wallet_address,req.auth.sub]);
    if(dup.rowCount)throw fail('The replacement wallet is already assigned to another member.',409);
    // Admin approval clears the old wallet mapping. A previous generic wallet
    // link may already have written the exact proposed address, so accept only
    // NULL or that exact address here. The dedicated ticket signature above is
    // still mandatory before the migration audit and ticket can be completed.
    if(!c.approved_by || c.status!=='AWAITING_NEW_WALLET_VERIFICATION') {
      throw fail('This wallet replacement has not been approved for verification.',409);
    }
    const member=await client.query("SELECT verified_wallet_address,peergold_account_address FROM members WHERE id=$1::uuid AND status='active' FOR UPDATE",[req.auth.sub]);
    if(!member.rowCount) throw fail('Active member account was not found.',404);
    const currentMapping=String(member.rows[0].verified_wallet_address||'').toLowerCase();
    const approvedMapping=String(c.wallet_address||'').toLowerCase();
    if(currentMapping && currentMapping!==approvedMapping) {
      throw fail('A different wallet is currently mapped to this PEERORBIT account. Contact an administrator before completing the migration.',409);
    }
    await client.query('UPDATE support_wallet_change_challenges SET consumed_at=NOW() WHERE id=$1::uuid',[challengeId]);
    await client.query(`INSERT INTO wallet_migration_audit(ticket_id,member_id,old_wallet_address,new_wallet_address,previous_peergold_account_address,approved_by,details)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7::jsonb)`,
      [req.params.id,req.auth.sub,c.old_wallet_address,c.wallet_address,member.rows[0].peergold_account_address||null,c.approved_by||'admin-approved',JSON.stringify({verifiedByMember:true,challengeId,mappingAlreadyMatchedProposed:!!currentMapping})]);
    await client.query(`UPDATE members SET verified_wallet_address=$1::varchar(42),wallet_address=$1::text,peergold_account_address=NULL,updated_at=NOW() WHERE id=$2::uuid`,[c.wallet_address,req.auth.sub]);
    await client.query(`UPDATE support_tickets SET status='CLOSED',workflow_state='COMPLETED',new_wallet_verified_at=NOW(),wallet_verified_at=NOW(),closed_at=NOW(),closed_by='SYSTEM',updated_at=NOW() WHERE id=$1::uuid`,[req.params.id]);
    await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,event_key,event_note,metadata)
      VALUES($1::uuid,'MEMBER',$2::uuid,'NEW_WALLET_VERIFIED','Replacement wallet ownership signature verified and migration completed',$3::jsonb)`,
      [req.params.id,req.auth.sub,JSON.stringify({walletAddress:c.wallet_address,challengeId})]);
    await client.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,message) VALUES($1::uuid,'SYSTEM',NULL,'Replacement wallet ownership verified. The wallet migration is complete.')`,[req.params.id]);
    await client.query('COMMIT');
    res.json({success:true,message:'Replacement wallet verified and activated for your existing PEERORBIT User ID.'});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({success:false,message:'The replacement wallet is already linked to another account.'});next(e);}finally{client.release();}
});
member.get('/tickets/:id', async(req,res,next)=>{
  try {
    const q=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.id=$1::uuid AND t.member_id=$2::uuid`,[req.params.id,req.auth.sub]);
    if(!q.rowCount) throw fail('Ticket not found.',404);
    const [messages,attachments]=await Promise.all([pool.query(`SELECT sender_type,message,created_at FROM support_messages WHERE ticket_id=$1::uuid ORDER BY created_at`,[req.params.id]),attachmentsForTicket(pool,req.params.id)]);
    res.json({success:true,ticket:ticketShape(q.rows[0]),messages:messages.rows,attachments});
  }catch(e){next(e);}
});
member.post('/tickets/:id/messages', async(req,res,next)=>{
  try {
    const message=String(req.body?.message||'').trim(); if(message.length<1||message.length>3000) throw fail('Message must be between 1 and 3,000 characters.');
    const t=await pool.query("SELECT id,status FROM support_tickets WHERE id=$1::uuid AND member_id=$2::uuid",[req.params.id,req.auth.sub]);
    if(!t.rowCount) throw fail('Ticket not found.',404); if(t.rows[0].status==='CLOSED') throw fail('This ticket is closed. Reopen it by contacting support.',409);
    await pool.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,message) VALUES($1::uuid,'MEMBER',$2::uuid,$3)`,[req.params.id,req.auth.sub,message]);
    await pool.query(`UPDATE support_tickets SET updated_at=NOW(),status=CASE WHEN status='AWAITING_MEMBER_INFORMATION' THEN 'IN_PROGRESS' ELSE status END,
      workflow_state=CASE WHEN workflow_state='AWAITING_MEMBER_INFORMATION' THEN 'IDENTITY_REVIEW' ELSE workflow_state END WHERE id=$1::uuid`,[req.params.id]);
    await pool.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,event_key,event_note) SELECT id,'MEMBER',$2::uuid,'MEMBER_INFORMATION_SUBMITTED','Member submitted additional information' FROM support_tickets WHERE id=$1::uuid AND category='WALLET_CHANGE' AND workflow_state='IDENTITY_REVIEW'`,[req.params.id,req.auth.sub]);
    res.status(201).json({success:true,message:'Reply sent.'});
  }catch(e){next(e);}
});
member.get('/attachments/:id/url', async(req,res,next)=>{
  try {
    const q=await pool.query(`SELECT a.object_key,a.created_at FROM support_attachments a JOIN support_tickets t ON t.id=a.ticket_id WHERE a.id=$1::uuid AND t.member_id=$2::uuid`,[req.params.id,req.auth.sub]);
    if(!q.rowCount) throw fail('Attachment not found.',404);
    if (storage.isLocalMode()) {
      const exists = await storage.headObject(q.rows[0].object_key);
      if (!exists) return res.status(410).json({ success:false, expired:true, message:`This attachment expired and was automatically deleted after ${ATTACHMENT_RETENTION_DAYS} days.` });
    }
    res.json({success:true,url:storage.presign('GET',q.rows[0].object_key,300)});
  }catch(e){next(e);}
});

async function requireSupportDepartment(req,res,next){
  try {
    if(req.auth.role==='admin'||req.auth.role==='master_admin')return next();
    const r=await pool.query("SELECT departments,status FROM admin_accounts WHERE id=$1::uuid",[req.auth.sub]);
    if(!r.rowCount||r.rows[0].status!=='active')return res.status(403).json({success:false,message:'Admin account is disabled or unavailable.'});
    if(!r.rows[0].departments.includes('support'))return res.status(403).json({success:false,message:'You do not have Support Center permission.'});
    next();
  }catch(e){next(e);}
}
admin.use(requireAuth,requireAdmin,requireSupportDepartment);
admin.param('id',(req,res,next,value)=>UUID_RE.test(String(value))?next():res.status(400).json({success:false,message:'Invalid resource ID.'}));
admin.get('/tickets',async(req,res,next)=>{
  try {
    const status=String(req.query.status||'').toUpperCase(), search=String(req.query.search||'').trim().slice(0,120);
    const values=[],where=["t.category='GENERAL'"];
    if(['OPEN','IN_PROGRESS','CLOSED','PENDING_WALLET_VERIFICATION'].includes(status)){values.push(status);where.push(`t.status=$${values.length}`);}
    if(search){values.push(`%${search}%`);where.push(`(t.ticket_code ILIKE $${values.length} OR t.subject ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.user_code ILIKE $${values.length})`);}
    const q=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name FROM support_tickets t JOIN members m ON m.id=t.member_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'PENDING_WALLET_VERIFICATION' THEN 1 WHEN 'IN_PROGRESS' THEN 2 ELSE 3 END,t.updated_at DESC LIMIT 500`,values);
    const counts=await pool.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE status='OPEN')::int open,COUNT(*) FILTER(WHERE status='IN_PROGRESS')::int in_progress,COUNT(*) FILTER(WHERE status='CLOSED')::int closed,0::int wallet_changes FROM support_tickets WHERE category='GENERAL'`);
    res.json({success:true,tickets:q.rows.map(ticketShape),counts:counts.rows[0]});
  }catch(e){next(e);}
});
admin.get('/tickets/:id',async(req,res,next)=>{
  try {
    const q=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.id=$1::uuid`,[req.params.id]);
    if(!q.rowCount)throw fail('Ticket not found.',404);
    const [messages,attachments]=await Promise.all([pool.query(`SELECT sender_type,sender_id,sender_label,message,created_at FROM support_messages WHERE ticket_id=$1::uuid ORDER BY created_at`,[req.params.id]),attachmentsForTicket(pool,req.params.id)]);
    res.json({success:true,ticket:ticketShape(q.rows[0]),messages:messages.rows,attachments});
  }catch(e){next(e);}
});
admin.patch('/tickets/:id/priority',async(req,res,next)=>{
  try {
    const priority=String(req.body?.priority||'').toUpperCase();
    if(!['LOW','NORMAL','HIGH','URGENT'].includes(priority))throw fail('Invalid ticket priority.');
    const q=await pool.query('UPDATE support_tickets SET priority=$1,updated_at=NOW() WHERE id=$2::uuid RETURNING id,priority',[priority,req.params.id]);
    if(!q.rowCount)throw fail('Ticket not found.',404);
    await pool.query(`INSERT INTO admin_audit_log(actor_email,action,details) VALUES($1,'SUPPORT_TICKET_PRIORITY_CHANGED',$2::jsonb)`,[req.auth.email,JSON.stringify({ticketId:req.params.id,priority})]);
    res.json({success:true,priority});
  }catch(e){next(e);}
});
admin.post('/tickets/:id/messages',async(req,res,next)=>{
  try {
    const message=String(req.body?.message||'').trim(); if(message.length<1||message.length>3000)throw fail('Reply must be between 1 and 3,000 characters.');
    const q=await pool.query('SELECT id FROM support_tickets WHERE id=$1::uuid',[req.params.id]);if(!q.rowCount)throw fail('Ticket not found.',404);
    const adminId=UUID_RE.test(String(req.auth.sub||''))?req.auth.sub:null;
    await pool.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,sender_label,message) VALUES($1::uuid,'ADMIN',$2::uuid,$3,$4)`,[req.params.id,adminId,req.auth.email,message]);
    await pool.query("UPDATE support_tickets SET updated_at=NOW(),status=CASE WHEN status='OPEN' THEN 'IN_PROGRESS' ELSE status END WHERE id=$1::uuid",[req.params.id]);
    await pool.query(`INSERT INTO admin_audit_log(actor_email,action,details) VALUES($1,'SUPPORT_TICKET_REPLIED',$2::jsonb)`,[req.auth.email,JSON.stringify({ticketId:req.params.id})]);
    res.status(201).json({success:true,message:'Reply sent.'});
  }catch(e){next(e);}
});
admin.patch('/tickets/:id/status',async(req,res,next)=>{
  try {
    const status=String(req.body?.status||'').toUpperCase();if(!['OPEN','IN_PROGRESS','CLOSED'].includes(status))throw fail('Invalid ticket status.');
    const q=await pool.query(`UPDATE support_tickets SET status=$1::varchar,closed_at=CASE WHEN $1::text='CLOSED' THEN COALESCE(closed_at,NOW()) ELSE NULL END,updated_at=NOW(),closed_by=CASE WHEN $1::text='CLOSED' THEN $2 ELSE NULL END WHERE id=$3::uuid AND status<>'PENDING_WALLET_VERIFICATION' RETURNING id,ticket_code,status,closed_at`,[status,req.auth.email,req.params.id]);
    if(!q.rowCount)throw fail('Ticket not found or wallet ownership verification is still pending.',409);
    await pool.query(`INSERT INTO admin_audit_log(actor_email,action,details) VALUES($1,'SUPPORT_TICKET_STATUS_CHANGED',$2::jsonb)`,[req.auth.email,JSON.stringify({ticketId:req.params.id,status})]);
    res.json({success:true,ticket:q.rows[0]});
  }catch(e){next(e);}
});
admin.post('/tickets/:id/wallet-decision',async(req,res)=>res.status(410).json({success:false,message:'Legacy wallet decision endpoint disabled. Use User Wallet Change System workflow.'}));

// Dedicated User Wallet Change System endpoints. These remain under the existing
// centralized Express/Vercel entry point and inherit Support department authorization.
admin.get('/wallet-change', async(req,res,next)=>{
  try{
    const search=String(req.query.search||'').trim().slice(0,120);
    const state=String(req.query.state||'').trim().toUpperCase();
    const values=[],where=["t.category='WALLET_CHANGE'"];
    if(state){values.push(state);where.push(`t.workflow_state=$${values.length}`);}
    if(search){values.push(`%${search}%`);where.push(`(t.ticket_code ILIKE $${values.length} OR m.user_code ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.full_name ILIKE $${values.length} OR t.proposed_wallet_address ILIKE $${values.length})`);}
    const q=await pool.query(`SELECT t.id,t.ticket_code,t.subject,t.status,t.priority,t.wallet_change_type,t.workflow_state,t.old_wallet_address,t.proposed_wallet_address,t.created_at,t.updated_at,t.approved_at,t.new_wallet_verified_at,m.user_code,m.full_name,m.email
      FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE ${where.join(' AND ')}
      ORDER BY CASE WHEN t.wallet_change_type='COMPROMISED' THEN 0 ELSE 1 END,
      CASE t.workflow_state WHEN 'REQUEST_SUBMITTED' THEN 0 WHEN 'IDENTITY_REVIEW' THEN 1 WHEN 'AWAITING_NEW_WALLET_VERIFICATION' THEN 2 ELSE 3 END,t.updated_at DESC LIMIT 500`,values);
    const counts=await pool.query(`SELECT COUNT(*)::int total,
      COUNT(*) FILTER(WHERE workflow_state IN ('REQUEST_SUBMITTED','IDENTITY_REVIEW','AWAITING_MEMBER_INFORMATION'))::int pending_review,
      COUNT(*) FILTER(WHERE workflow_state='AWAITING_NEW_WALLET_VERIFICATION')::int awaiting_verification,
      COUNT(*) FILTER(WHERE workflow_state='COMPLETED')::int completed,
      COUNT(*) FILTER(WHERE wallet_change_type='COMPROMISED' AND workflow_state NOT IN ('COMPLETED','REJECTED','CANCELLED','EXPIRED'))::int compromised
      FROM support_tickets WHERE category='WALLET_CHANGE'`);
    res.json({success:true,requests:q.rows,counts:counts.rows[0]});
  }catch(e){next(e);}
});
admin.get('/wallet-change/:id/status',async(req,res,next)=>{
  try{
    const q=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.id=$1::uuid AND t.category='WALLET_CHANGE'`,[req.params.id]);
    if(!q.rowCount)throw fail('Wallet-change request not found.',404);
    const events=await pool.query('SELECT actor_type,actor_id,actor_label,event_key,event_note,metadata,created_at FROM wallet_change_events WHERE ticket_id=$1::uuid ORDER BY created_at',[req.params.id]);
    res.json({success:true,ticket:ticketShape(q.rows[0]),events:events.rows});
  }catch(e){next(e);}
});
admin.get('/wallet-change/:id',async(req,res,next)=>{
  try{
    const q=await pool.query(`SELECT t.*,m.email,m.user_code,m.full_name,m.status AS member_status,m.created_at AS member_created_at,m.sponsor_code,m.referral_code,m.wallet_address,m.verified_wallet_address,m.peergold_account_address
      FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.id=$1::uuid AND t.category='WALLET_CHANGE'`,[req.params.id]);
    if(!q.rowCount)throw fail('Wallet-change request not found.',404);
    const t=q.rows[0], memberId=t.member_id;
    const [messages,attachments,events,ph,gh,pins,income,withdrawals,transactions,team,support,walletAudit,helpLinks,pinOrders,pinTransfers,streaks,streakHistory]=await Promise.all([
      pool.query('SELECT sender_type,sender_id,sender_label,message,created_at FROM support_messages WHERE ticket_id=$1::uuid ORDER BY created_at',[req.params.id]),
      attachmentsForTicket(pool,req.params.id),
      pool.query('SELECT actor_type,actor_id,actor_label,event_key,event_note,metadata,created_at FROM wallet_change_events WHERE ticket_id=$1::uuid ORDER BY created_at',[req.params.id]),
      pool.query('SELECT id,amount,status,address,created_at,approved_at,metadata FROM ph_requests WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 200',[memberId]),
      pool.query('SELECT id,requested_amount,unmatched_balance,status,created_at,metadata FROM gh_requests WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 200',[memberId]),
      pool.query('SELECT id,quantity,amount,status,created_at,metadata FROM pin_purchases WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 200',[memberId]),
      pool.query('SELECT id,source_type,source_reference,amount,status,earned_at,claimed_at,metadata FROM member_income_ledger WHERE member_id=$1::uuid ORDER BY earned_at DESC LIMIT 300',[memberId]),
      pool.query(`SELECT id,type,amount,status,created_at,metadata FROM transactions WHERE member_id=$1::uuid AND (type ILIKE '%withdraw%' OR metadata::text ILIKE '%withdraw%') ORDER BY created_at DESC LIMIT 200`,[memberId]),
      pool.query('SELECT id,type,amount,status,created_at,metadata FROM transactions WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 300',[memberId]),
      pool.query(`WITH RECURSIVE team_tree AS (
        SELECT m.id,m.user_code,m.referral_code,m.full_name,m.email,m.status,m.created_at,1 AS depth,ARRAY[m.id] AS path
        FROM members m WHERE m.sponsor_code=$1
        UNION ALL
        SELECT m.id,m.user_code,m.referral_code,m.full_name,m.email,m.status,m.created_at,tt.depth+1,tt.path||m.id
        FROM members m JOIN team_tree tt ON m.sponsor_code=tt.referral_code
        WHERE tt.depth<20 AND NOT m.id=ANY(tt.path)
      ) SELECT id,user_code,full_name,email,status,created_at,depth FROM team_tree ORDER BY depth,created_at DESC LIMIT 1000`,[t.referral_code]),
      pool.query('SELECT id,ticket_code,category,subject,status,priority,created_at,updated_at FROM support_tickets WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 100',[memberId]),
      pool.query('SELECT old_wallet_address,new_wallet_address,approved_by,approved_at,details FROM wallet_migration_audit WHERE member_id=$1::uuid ORDER BY approved_at DESC',[memberId]),
      pool.query(`SELECT hl.id,hl.ph_id,hl.gh_id,hl.amount,hl.status,hl.created_at,hl.updated_at FROM help_links hl JOIN ph_requests p ON p.id=hl.ph_id WHERE p.member_id=$1::uuid OR hl.sender_id=$1::uuid OR hl.receiver_id=$1::uuid ORDER BY hl.created_at DESC LIMIT 300`,[memberId])
,
      pool.query('SELECT id,quantity,total_amount,status,transaction_hash,practice_reference,created_at,metadata FROM pin_purchase_orders WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 200',[memberId]),
      pool.query('SELECT id,pin_id,sender_member_id,receiver_member_id,transfer_batch_id,transferred_at,status,metadata FROM pin_transfer_logs WHERE sender_member_id=$1::uuid OR receiver_member_id=$1::uuid ORDER BY transferred_at DESC LIMIT 300',[memberId]),
      pool.query('SELECT id,daily_ph_commitment,successful_streak_count,completed_ph_count,status,started_at,updated_at,ended_at,restoration_lives_used,restoration_deadline_at FROM member_ph_streaks WHERE member_id=$1::uuid ORDER BY started_at DESC',[memberId]),
      pool.query('SELECT event_type,streak_number,ph_quantity,ph_value,status,transaction_hash,details,created_at FROM member_ph_streak_history WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 300',[memberId])
    ]);
    res.json({success:true,ticket:ticketShape(t),member:{userId:t.user_code,name:t.full_name,email:t.email,status:t.member_status,joinedAt:t.member_created_at,sponsorId:t.sponsor_code,referralId:t.referral_code,currentWallet:t.verified_wallet_address||null,paymentWallet:t.wallet_address||null,peergoldAccountAddress:t.peergold_account_address||null},
      messages:messages.rows,attachments,events:events.rows,history:{ph:ph.rows,gh:gh.rows,pins:pins.rows,income:income.rows,withdrawals:withdrawals.rows,transactions:transactions.rows,team:team.rows,support:support.rows,walletMigrations:walletAudit.rows,helpLinks:helpLinks.rows,pinOrders:pinOrders.rows,pinTransfers:pinTransfers.rows,streaks:streaks.rows,streakHistory:streakHistory.rows}});
  }catch(e){next(e);}
});
async function releaseUnpaidReceiverLinksForWalletChange(client, { memberId, ticketId, actorEmail, triggerLabel, reason }) {
  const locked = await client.query(
    `SELECT l.id, l.ph_id, l.gh_id, l.sender_id, l.receiver_id, l.amount, l.status,
            p.unmatched_balance AS ph_unmatched, p.payment_sent_at, p.payment_tx_hash, p.expired_at,
            g.unmatched_balance AS gh_unmatched, g.status AS gh_status,
            sm.user_code AS sender_user_code, sm.referral_code AS sender_referral_code,
            sm.full_name AS sender_full_name, sm.email AS sender_email
     FROM help_links l
     JOIN ph_requests p ON p.id = l.ph_id
     JOIN gh_requests g ON g.id = l.gh_id
     LEFT JOIN members sm ON sm.id = l.sender_id
     WHERE l.receiver_id = $1::uuid
       AND l.status IN ('PENDING', 'SLIP_UPLOADED')
       AND p.payment_sent_at IS NULL
       AND p.payment_tx_hash IS NULL
       AND p.expired_at IS NULL
     ORDER BY l.id ASC
     FOR UPDATE OF l, p, g`,
    [memberId]
  );

  if (!locked.rowCount) return { releasedLinks: [], affectedPhUsers: [] };

  const releasedLinks = [];
  const affectedPhUsers = [];
  for (const row of locked.rows) {
    const amt = Number(row.amount || 0);
    await client.query(
      `UPDATE help_links SET status = 'SWAPPED', updated_at = NOW() WHERE id = $1`,
      [row.id]
    );
    await client.query(
      `UPDATE ph_requests
       SET unmatched_balance = unmatched_balance + $1::numeric,
           status = CASE WHEN unmatched_balance + $1::numeric <= 0 THEN 'Matched' ELSE 'Approved' END,
           metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
             'needsReassignmentAfterWalletChange', true,
             'lastReleasedLinkId', $2::bigint,
             'lastReleasedAt', NOW()
           )
       WHERE id = $3`,
      [row.amount, row.id, row.ph_id]
    );
    await client.query(
      `UPDATE gh_requests
       SET unmatched_balance = unmatched_balance + $1::numeric,
           status = CASE WHEN status = 'COMPLETED' THEN 'COMPLETED'
                         WHEN unmatched_balance + $1::numeric <= 0 THEN 'MATCHED'
                         ELSE 'OPEN' END
       WHERE id = $2`,
      [row.amount, row.gh_id]
    );
    await client.query(
      `INSERT INTO link_swap_logs(actor_email, action, link_id, details)
       VALUES ($1, 'WALLET_CHANGE_AUTO_RELEASE', $2, $3::jsonb)`,
      [
        actorEmail || 'admin',
        row.id,
        JSON.stringify({
          trigger: triggerLabel,
          ticketId,
          receiverMemberId: memberId,
          phId: row.ph_id,
          ghId: row.gh_id,
          senderMemberId: row.sender_id,
          senderUserCode: row.sender_user_code || row.sender_referral_code || '',
          amount: amt,
          reason
        })
      ]
    );
    releasedLinks.push({ linkId: row.id, phId: row.ph_id, ghId: row.gh_id, amount: amt });
    affectedPhUsers.push({
      linkId: row.id,
      phId: row.ph_id,
      ghId: row.gh_id,
      senderMemberId: row.sender_id,
      userCode: row.sender_user_code || row.sender_referral_code || 'Member',
      fullName: row.sender_full_name || 'Member',
      email: row.sender_email || '',
      amount: amt
    });
  }

  const summaryLines = affectedPhUsers.map(
    (u) => `PH ${u.phId} (${u.userCode} · ${u.fullName}, ${u.amount.toFixed(2)} USDT)`
  );
  const noteText = `Auto-released ${releasedLinks.length} unpaid GH link(s) to protect PH sender(s). Assign a new GH in Link Swap Management for: ${summaryLines.join('; ')}.`;

  await client.query(
    `INSERT INTO wallet_change_events(ticket_id, actor_type, actor_label, event_key, event_note, metadata)
     VALUES ($1::uuid, 'SYSTEM', 'PEERORBIT', 'PENDING_GH_LINKS_RELEASED', $2, $3::jsonb)`,
    [ticketId, noteText, JSON.stringify({ trigger: triggerLabel, releasedLinks, affectedPhUsers })]
  );
  await client.query(
    `INSERT INTO support_messages(ticket_id, sender_type, sender_id, message)
     VALUES ($1::uuid, 'SYSTEM', NULL, $2)`,
    [ticketId, noteText]
  );
  return { releasedLinks, affectedPhUsers };
}

admin.post('/wallet-change/:id/decision',async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const decision=String(req.body?.decision||'').toUpperCase(),reason=String(req.body?.reason||'').trim().slice(0,1000);
    if(!['APPROVE','REJECT','REQUEST_INFO','START_REVIEW'].includes(decision))throw fail('Invalid wallet-change decision.');
    if(decision!=='START_REVIEW'&&reason.length<5)throw fail('Provide a decision note of at least 5 characters.');
    await client.query('BEGIN');
    const q=await client.query(`SELECT t.*,m.email,m.verified_wallet_address FROM support_tickets t JOIN members m ON m.id=t.member_id
      WHERE t.id=$1::uuid AND t.category='WALLET_CHANGE' FOR UPDATE OF t,m`,[req.params.id]);
    const t=q.rows[0];if(!t)throw fail('Wallet-change request not found.',404);
    if(!['REQUEST_SUBMITTED','IDENTITY_REVIEW','AWAITING_MEMBER_INFORMATION'].includes(t.workflow_state))throw fail('This request is not awaiting an admin decision.',409);
    if(decision==='APPROVE'&&t.workflow_state!=='IDENTITY_REVIEW')throw fail('Start and complete identity review before approving this wallet change.',409);
    let releaseResult={releasedLinks:[],affectedPhUsers:[]};
    if(decision==='START_REVIEW'){
      await client.query(`UPDATE support_tickets SET status='IN_PROGRESS',workflow_state='IDENTITY_REVIEW',updated_at=NOW() WHERE id=$1::uuid`,[req.params.id]);
      await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,actor_label,event_key,event_note) VALUES($1::uuid,'ADMIN',$2::uuid,$3,'IDENTITY_REVIEW_STARTED','Admin started identity and security review')`,
        [req.params.id,UUID_RE.test(String(req.auth.sub||''))?req.auth.sub:null,req.auth.email]);
    }else if(decision==='APPROVE'){
      if(!t.security_hold_at && String(t.verified_wallet_address||'').toLowerCase()!==String(t.old_wallet_address||'').toLowerCase())throw fail('The registered wallet changed since request submission. Investigate before approval.',409);
      const duplicate=await client.query('SELECT id FROM members WHERE LOWER(verified_wallet_address)=LOWER($1) AND id<>$2::uuid LIMIT 1',[t.proposed_wallet_address,t.member_id]);
      if(duplicate.rowCount)throw fail('The proposed wallet is already assigned to another member.',409);
      releaseResult=await releaseUnpaidReceiverLinksForWalletChange(client,{memberId:t.member_id,ticketId:req.params.id,actorEmail:req.auth.email,triggerLabel:'WALLET_CHANGE_APPROVED',reason});
      await client.query(`UPDATE members SET verified_wallet_address=NULL,wallet_address='',peergold_account_address=NULL,updated_at=NOW() WHERE id=$1::uuid`,[t.member_id]);
      await client.query(`UPDATE support_tickets SET status='AWAITING_NEW_WALLET_VERIFICATION',workflow_state='AWAITING_NEW_WALLET_VERIFICATION',approved_by=$1,approved_at=NOW(),decision='APPROVED',decision_reason=$2,updated_at=NOW() WHERE id=$3::uuid`,[req.auth.email,reason,req.params.id]);
      await client.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,message) VALUES($1::uuid,'SYSTEM',NULL,$2)`,[req.params.id,'Admin approved the wallet replacement. The old wallet authorization has been restricted. Connect and verify only the exact approved replacement wallet.']);
      await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_label,event_key,event_note) VALUES
        ($1::uuid,'SYSTEM','PEERORBIT','OLD_WALLET_RESTRICTED','Old wallet removed from active whitelist and wallet authorization restricted'),
        ($1::uuid,'SYSTEM','PEERORBIT','MEMBER_NOTIFIED','Member notified that the approved replacement wallet is ready for ownership verification')`,[req.params.id]);
    }else if(decision==='REJECT'){
      await client.query(`UPDATE support_tickets SET status='CLOSED',workflow_state='REJECTED',closed_at=NOW(),closed_by=$1,decision='REJECTED',decision_reason=$2,updated_at=NOW() WHERE id=$3::uuid`,[req.auth.email,reason,req.params.id]);
      await client.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,message) VALUES($1::uuid,'SYSTEM',NULL,$2)`,[req.params.id,`Wallet replacement request rejected: ${reason}`]);
    }else{
      await client.query(`UPDATE support_tickets SET status='AWAITING_MEMBER_INFORMATION',workflow_state='AWAITING_MEMBER_INFORMATION',decision_reason=$1,updated_at=NOW() WHERE id=$2::uuid`,[reason,req.params.id]);
      await client.query(`INSERT INTO support_messages(ticket_id,sender_type,sender_id,sender_label,message) VALUES($1::uuid,'ADMIN',$2::uuid,$3,$4)`,[req.params.id,UUID_RE.test(String(req.auth.sub||''))?req.auth.sub:null,req.auth.email,`Additional information required: ${reason}`]);
    }
    if(decision!=='START_REVIEW'){
      const eventKey=decision==='APPROVE'?'ADMIN_APPROVED':decision==='REJECT'?'ADMIN_REJECTED':'MORE_INFORMATION_REQUESTED';
      await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,actor_label,event_key,event_note,metadata) VALUES($1::uuid,'ADMIN',$2::uuid,$3,$4,$5,$6::jsonb)`,
        [req.params.id,UUID_RE.test(String(req.auth.sub||''))?req.auth.sub:null,req.auth.email,eventKey,reason,JSON.stringify({decision})]);
    }
    await client.query(`INSERT INTO admin_audit_log(actor_email,action,target_email,details) VALUES($1,$2,$3,$4::jsonb)`,
      [req.auth.email,`WALLET_CHANGE_${decision}`,t.email,JSON.stringify({ticketId:req.params.id,memberId:t.member_id,oldWallet:t.old_wallet_address,newWallet:t.proposed_wallet_address,reason,releasedLinks:releaseResult.releasedLinks,affectedPhUsers:releaseResult.affectedPhUsers})]);
    await client.query('COMMIT');
    const releasedSuffix=releaseResult.affectedPhUsers.length
      ? ` ACTION REQUIRED: ${releaseResult.affectedPhUsers.length} unpaid GH link(s) were auto-released back to queue. Assign a new GH in Link Swap Management for: ${releaseResult.affectedPhUsers.map(u=>`${u.phId} (${u.userCode})`).join(', ')}.`
      : '';
    res.json({success:true,releasedLinks:releaseResult.releasedLinks,affectedPhUsers:releaseResult.affectedPhUsers,message:(decision==='APPROVE'?'Approved. The old wallet is restricted; the member must verify the new wallet before migration completes.':decision==='REJECT'?'Wallet-change request rejected.':decision==='START_REVIEW'?'Identity and security review started.':'Additional information requested from the member.')+releasedSuffix});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({success:false,message:'Wallet mapping conflict. Refresh the request and investigate before retrying.'});next(e);}finally{client.release();}
});
admin.post('/wallet-change/:id/security-hold',async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const reason=String(req.body?.reason||'').trim().slice(0,1000);if(reason.length<5)throw fail('A security-hold reason is required.');
    await client.query('BEGIN');
    const q=await client.query(`SELECT t.*,m.email,m.verified_wallet_address FROM support_tickets t JOIN members m ON m.id=t.member_id WHERE t.id=$1::uuid AND t.category='WALLET_CHANGE' FOR UPDATE OF t,m`,[req.params.id]);
    const t=q.rows[0];if(!t)throw fail('Wallet-change request not found.',404);
    if(t.wallet_change_type!=='COMPROMISED')throw fail('Security hold is only available for compromised-wallet requests.',409);
    let releaseResult={releasedLinks:[],affectedPhUsers:[]};
    if(!t.security_hold_at){
      releaseResult=await releaseUnpaidReceiverLinksForWalletChange(client,{memberId:t.member_id,ticketId:req.params.id,actorEmail:req.auth.email,triggerLabel:'SECURITY_HOLD_APPLIED',reason});
      await client.query(`UPDATE members SET verified_wallet_address=NULL,wallet_address='',peergold_account_address=NULL,updated_at=NOW() WHERE id=$1::uuid`,[t.member_id]);
      await client.query(`UPDATE support_tickets SET security_hold_at=NOW(),workflow_state='IDENTITY_REVIEW',status='IN_PROGRESS',updated_at=NOW() WHERE id=$1::uuid`,[req.params.id]);
      await client.query(`INSERT INTO wallet_change_events(ticket_id,actor_type,actor_id,actor_label,event_key,event_note) VALUES($1::uuid,'ADMIN',$2::uuid,$3,'SECURITY_HOLD_APPLIED',$4)`,
        [req.params.id,UUID_RE.test(String(req.auth.sub||''))?req.auth.sub:null,req.auth.email,reason]);
      await client.query(`INSERT INTO admin_audit_log(actor_email,action,target_email,details) VALUES($1,'WALLET_CHANGE_SECURITY_HOLD',$2,$3::jsonb)`,
        [req.auth.email,t.email||'',JSON.stringify({ticketId:req.params.id,memberId:t.member_id,reason,releasedLinks:releaseResult.releasedLinks,affectedPhUsers:releaseResult.affectedPhUsers})]);
    }
    await client.query('COMMIT');
    const releasedSuffix=releaseResult.affectedPhUsers.length
      ? ` ACTION REQUIRED: ${releaseResult.affectedPhUsers.length} unpaid GH link(s) were auto-released back to queue. Assign a new GH in Link Swap Management for: ${releaseResult.affectedPhUsers.map(u=>`${u.phId} (${u.userCode})`).join(', ')}.`
      : '';
    res.json({success:true,releasedLinks:releaseResult.releasedLinks,affectedPhUsers:releaseResult.affectedPhUsers,message:'Security hold applied. Wallet-based authorization is disabled pending recovery.'+releasedSuffix});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});next(e);}finally{client.release();}
});

admin.get('/attachments/:id/url',async(req,res,next)=>{
  try {
    const q=await pool.query('SELECT object_key,created_at FROM support_attachments WHERE id=$1::uuid',[req.params.id]);
    if(!q.rowCount)throw fail('Attachment not found.',404);
    if (storage.isLocalMode()) {
      const exists = await storage.headObject(q.rows[0].object_key);
      if (!exists) return res.status(410).json({ success:false, expired:true, message:`This attachment expired and was automatically deleted after ${ATTACHMENT_RETENTION_DAYS} days.` });
    }
    res.json({success:true,url:storage.presign('GET',q.rows[0].object_key,300)});
  }catch(e){next(e);}
});

// Private VPS local storage handlers (active only when SUPPORT_STORAGE_DIR is configured).
// Protected by short-lived HMAC-SHA256 signed tokens matching the R2 presign flow.
async function streamRequestToFile(req, outPath, maxBytes, limitMessage) {
  await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
  const out = fs.createWriteStream(outPath, { mode: 0o600 });
  let bytes = 0;
  let aborted = false;

  await new Promise((resolve, reject) => {
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        aborted = true;
        req.pause();
        out.destroy(fail(limitMessage, 413));
        return;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => { if (!aborted) req.resume(); });
      }
    });
    req.on('end', () => { if (!aborted) out.end(); });
    req.on('error', (err) => { aborted = true; out.destroy(err); });
    out.on('finish', resolve);
    out.on('error', reject);
  }).catch(async (err) => {
    await fs.promises.unlink(outPath).catch(() => {});
    throw err;
  });

  if (bytes <= 0) {
    await fs.promises.unlink(outPath).catch(() => {});
    throw fail('Uploaded file is empty.', 400);
  }
  return bytes;
}

async function writeObjectMeta(targetPath, result) {
  await fs.promises.writeFile(
    `${targetPath}.meta.json`,
    JSON.stringify({
      contentType: result.contentType,
      size: result.size,
      originalSize: result.originalSize,
      originalContentType: result.originalContentType,
      compressed: result.compressed,
      uploadedAt: new Date().toISOString()
    }),
    { mode: 0o600 }
  );
}

storageRouter.put('/object', async (req, res, next) => {
  try {
    if (!storage.isLocalMode()) return res.status(404).json({ success: false, message: 'Local support storage is not enabled.' });
    const verified = storage.verifyLocalToken(req.query.token, 'PUT');
    if (!verified) return res.status(403).json({ success: false, message: 'Upload link is invalid or expired.' });
    const headerType = String(req.headers['content-type'] || verified.contentType || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(headerType) || (verified.contentType && headerType !== verified.contentType)) {
      return res.status(415).json({ success: false, message: 'Unsupported attachment media type.' });
    }
    const targetPath = storage.resolveLocalPath(verified.key);
    const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await streamRequestToFile(req, tmpPath, MAX_BYTES, 'Attachment exceeds the 250 MB limit.');
    const result = await compressSupportMedia({ inputPath: tmpPath, targetPath, contentType: headerType });
    await writeObjectMeta(targetPath, result);
    res.status(200).json({ success: true, ...result });
  } catch (e) { next(e); }
});

storageRouter.put('/chunk', async (req, res, next) => {
  try {
    if (!storage.isLocalMode()) return res.status(404).json({ success: false, message: 'Local support storage is not enabled.' });
    const verified = storage.verifyLocalToken(req.query.token, 'PUT');
    if (!verified) return res.status(403).json({ success: false, message: 'Upload link is invalid or expired.' });
    const index = Number(req.query.index);
    if (!Number.isInteger(index) || index < 0 || index > 63) {
      return res.status(400).json({ success: false, message: 'Invalid chunk index.' });
    }
    const targetPath = storage.resolveLocalPath(verified.key);
    const partsDir = `${targetPath}.parts`;
    const chunkPath = path.join(partsDir, `chunk_${String(index).padStart(6, '0')}`);
    const bytes = await streamRequestToFile(req, chunkPath, MAX_CHUNK_BYTES, 'Upload chunk exceeds the maximum allowed size.');
    res.status(200).json({ success: true, index, bytes });
  } catch (e) { next(e); }
});

storageRouter.post('/finalize', async (req, res, next) => {
  let rawTmpPath = '';
  let partsDir = '';
  try {
    if (!storage.isLocalMode()) return res.status(404).json({ success: false, message: 'Local support storage is not enabled.' });
    const verified = storage.verifyLocalToken(req.query.token, 'PUT');
    if (!verified) return res.status(403).json({ success: false, message: 'Upload link is invalid or expired.' });
    if (!ALLOWED_TYPES.has(verified.contentType)) {
      return res.status(415).json({ success: false, message: 'Unsupported attachment media type.' });
    }
    const totalChunks = Number(req.body?.totalChunks);
    const expectedBytes = Number(req.body?.expectedBytes);
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 64) {
      return res.status(400).json({ success: false, message: 'Invalid total chunk count.' });
    }
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > MAX_BYTES) {
      return res.status(400).json({ success: false, message: 'Upload size must be between 1 byte and 250 MB.' });
    }

    const targetPath = storage.resolveLocalPath(verified.key);
    partsDir = `${targetPath}.parts`;
    rawTmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.raw.tmp`;

    const out = fs.createWriteStream(rawTmpPath, { mode: 0o600 });
    let combinedBytes = 0;
    try {
      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = path.join(partsDir, `chunk_${String(i).padStart(6, '0')}`);
        const st = await fs.promises.stat(chunkPath).catch(() => null);
        if (!st || !st.isFile()) {
          throw fail(`Missing upload chunk ${i + 1} of ${totalChunks}. Please retry uploading.`, 400);
        }
        combinedBytes += Number(st.size || 0);
        if (combinedBytes > MAX_BYTES) {
          throw fail('Attachment exceeds the 250 MB limit.', 413);
        }
        await new Promise((resolve, reject) => {
          const rs = fs.createReadStream(chunkPath);
          rs.on('error', reject);
          rs.on('end', resolve);
          rs.pipe(out, { end: false });
        });
      }
      await new Promise((resolve, reject) => {
        out.end((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      out.destroy();
      await fs.promises.unlink(rawTmpPath).catch(() => {});
      throw err;
    }

    if (combinedBytes !== expectedBytes) {
      await fs.promises.unlink(rawTmpPath).catch(() => {});
      return res.status(422).json({ success: false, message: 'Uploaded file size mismatch. Please upload again.' });
    }

    await fs.promises.rm(partsDir, { recursive: true, force: true }).catch(() => {});
    partsDir = '';

    const result = await compressSupportMedia({ inputPath: rawTmpPath, targetPath, contentType: verified.contentType });
    rawTmpPath = '';
    await writeObjectMeta(targetPath, result);
    res.status(200).json({ success: true, ...result });
  } catch (e) {
    if (rawTmpPath) await fs.promises.unlink(rawTmpPath).catch(() => {});
    next(e);
  }
});

storageRouter.get('/object', async (req, res, next) => {
  try {
    if (!storage.isLocalMode()) return res.status(404).json({ success: false, message: 'Local support storage is not enabled.' });
    const verified = storage.verifyLocalToken(req.query.token, 'GET');
    if (!verified) return res.status(403).json({ success: false, message: 'Attachment link is invalid or expired.' });
    const targetPath = storage.resolveLocalPath(verified.key);
    let stat;
    try { stat = await fs.promises.stat(targetPath); } catch { return res.status(410).json({ success: false, expired: true, message: `This attachment is no longer available (support media is automatically deleted after ${ATTACHMENT_RETENTION_DAYS} days).` }); }
    if (!stat.isFile()) return res.status(410).json({ success: false, expired: true, message: `This attachment is no longer available (support media is automatically deleted after ${ATTACHMENT_RETENTION_DAYS} days).` });
    let contentType = 'application/octet-stream';
    try {
      const meta = JSON.parse(await fs.promises.readFile(`${targetPath}.meta.json`, 'utf8'));
      if (meta?.contentType && ALLOWED_TYPES.has(String(meta.contentType).toLowerCase())) {
        contentType = String(meta.contentType).toLowerCase();
      }
    } catch { /* fallback */ }

    const totalSize = stat.size;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!match) return res.status(416).end();
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(targetPath, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', String(totalSize));
      fs.createReadStream(targetPath).pipe(res);
    }
  } catch (e) { next(e); }
});

module.exports={member,admin,storage:storageRouter};
