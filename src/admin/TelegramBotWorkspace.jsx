
import React, { useCallback, useEffect, useState } from 'react';
import { API } from '../lib/api';
import './TelegramBotWorkspace.css';

const adminHeaders = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem('pg-admin-session') || 'null');
    return saved?.token ? { Authorization: `Bearer ${saved.token}` } : {};
  } catch { return {}; }
};

async function request(path, options = {}) {
  const response = await fetch(`${API}/admin/telegram${path}`, {
    ...options,
    headers: { ...adminHeaders(), ...(options.headers || {}), ...(options.body ? {'Content-Type':'application/json'} : {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || `Telegram admin request failed (${response.status}).`);
  return data;
}

export default function TelegramBotWorkspace() {
  const [status,setStatus]=useState(null);
  const [accounts,setAccounts]=useState([]);
  const [logs,setLogs]=useState([]);
  const [search,setSearch]=useState('');
  const [testUid,setTestUid]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const refresh=useCallback(async()=>{
    setBusy(true);setError('');
    try{
      const [s,a,l]=await Promise.all([
        request('/status'),
        request(`/accounts${search?`?search=${encodeURIComponent(search)}`:''}`),
        request('/logs?limit=40')
      ]);
      setStatus(s);setAccounts(a.accounts||[]);setLogs(l.logs||[]);
    }catch(e){setError(e.message||'Could not load Telegram management data.');}
    finally{setBusy(false);}
  },[search]);

  useEffect(()=>{refresh();},[refresh]);

  const registerWebhook=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await request('/webhook/register',{method:'POST'});setNotice(`Telegram webhook registered: ${d.webhookUrl}`);await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const sendTest=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await request('/test',{method:'POST',body:JSON.stringify({uid:testUid})});setNotice(d.message);await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const unlink=async(uid)=>{
    if(!window.confirm(`Disconnect Telegram from ${uid}? The member can reconnect later.`))return;
    setBusy(true);setError('');setNotice('');
    try{const d=await request(`/accounts/${encodeURIComponent(uid)}/unlink`,{method:'POST'});setNotice(d.message);await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const retry=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await request('/queue/retry',{method:'POST'});setNotice(`${d.requeued} failed notification(s) returned to the queue${d.delivery?.sent?` · ${d.delivery.sent} sent`:''}.`);await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const sendPending=async()=>{
    setBusy(true);setError('');setNotice('');
    try{const d=await request('/queue/process',{method:'POST'});setNotice(`Queue processed: ${d.delivery?.sent||0} sent · ${d.delivery?.skipped||0} skipped · ${d.delivery?.failed||0} failed${d.remindersQueued?` · ${d.remindersQueued} reminder(s) queued`:''}.`);await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  };

  return <section className="pg-tg-admin">
    <div className="pg-tg-hero">
      <div><span className="pg-tg-kicker">PEERORBIT / NOTIFICATION INFRASTRUCTURE</span><h2>Telegram Bot Management</h2><p>Manage the bot connection, linked PEERGOLD UIDs, delivery history and recovery from the PEERGOLD admin console.</p></div>
      <button type="button" onClick={refresh} disabled={busy}>↻ Refresh</button>
    </div>
    {error&&<div className="pg-tg-alert error">{error}</div>}
    {notice&&<div className="pg-tg-alert success">{notice}</div>}
    <div className="pg-tg-stats">
      <article><span>Bot connection</span><b className={status?.bot?'good':'bad'}>{status?.bot?`@${status.bot.username}`:'Not connected'}</b><small>{status?.configured?'Token configured':'Token missing in server environment'}</small></article>
      <article><span>Linked UIDs</span><b>{status?.counts?.linked_accounts??'—'}</b><small>{status?.counts?.linked_chats??'—'} Telegram chats</small></article>
      <article><span>Notifications sent</span><b>{status?.counts?.sent??'—'}</b><small>Successful deliveries</small></article>
      <article><span>Queue / failed</span><b>{status?.counts?.queued??'—'} / {status?.counts?.failed??'—'}</b><small>Pending and failed jobs</small></article>
    </div>
    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Bot connection</h3><p>Bot tokens are read only from secure server environment variables and are never displayed here.</p></div></div>
      <div className="pg-tg-connection-grid">
        <div><span>Configured bot</span><b>{status?.bot?.firstName||'PeerOrbit Notification'}</b><small>{status?.bot?.username?`@${status.bot.username}`:'Expected username: @PeerOrbit_bot'}</small></div>
        <div><span>Webhook</span><b className={status?.webhook?.url?'good':'bad'}>{status?.webhook?.url?'Registered':'Not registered'}</b><small>{status?.webhook?.url||'Set PUBLIC_APP_URL and register the webhook.'}</small></div>
        <div><span>Webhook secret</span><b className={status?.secretConfigured?'good':'bad'}>{status?.secretConfigured?'Configured':'Missing'}</b><small>TELEGRAM_WEBHOOK_SECRET</small></div>
      </div>
      {status?.connectionError&&<div className="pg-tg-alert error">{status.connectionError}</div>}
      {status?.webhook?.lastErrorMessage&&<div className="pg-tg-alert error">Telegram webhook error: {status.webhook.lastErrorMessage}</div>}
      <button type="button" onClick={registerWebhook} disabled={busy||!status?.configured||!status?.secretConfigured}>Register / Refresh Webhook</button>
    </div>
    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Linked PEERGOLD accounts</h3><p>One Telegram chat can contain multiple independently verified PEERGOLD UIDs.</p></div><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search UID, name, email or Telegram username"/></div>
      <div className="pg-tg-table-wrap"><table><thead><tr><th>PEERGOLD UID</th><th>Member</th><th>Telegram chat</th><th>Notifications</th><th>Linked</th><th>Action</th></tr></thead>
        <tbody>{accounts.map(a=><tr key={a.user_code}><td><b>{a.user_code}</b></td><td>{a.full_name}<small>{a.email}</small></td><td>{a.username?`@${a.username}`:a.first_name}<small>{a.chat_id}</small></td><td><span className={a.notifications_enabled?'good':'bad'}>{a.notifications_enabled?'ON':'OFF'}</span></td><td>{new Date(a.linked_at).toLocaleString()}</td><td><button className="danger" type="button" onClick={()=>unlink(a.user_code)} disabled={busy}>Unlink</button></td></tr>)}
        {!accounts.length&&<tr><td colSpan="6" className="empty">{busy?'Loading linked accounts…':'No linked Telegram accounts found.'}</td></tr>}</tbody>
      </table></div>
    </div>
    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Test notification & recovery</h3><p>Send a test message to a linked UID or requeue notifications that reached their retry limit.</p></div></div>
      <div className="pg-tg-controls"><input value={testUid} onChange={e=>setTestUid(e.target.value)} placeholder="Enter linked PeerOrbit UID"/><button type="button" onClick={sendTest} disabled={busy||!testUid.trim()}>Send test notification</button><button type="button" className="secondary" onClick={sendPending} disabled={busy}>Send pending now</button><button type="button" className="secondary" onClick={retry} disabled={busy||!(status?.counts?.failed>0)}>Retry failed notifications</button></div>
    </div>
    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Recent notification activity</h3><p>Delivery results recorded by PEERGOLD's own PostgreSQL database.</p></div></div>
      <div className="pg-tg-table-wrap"><table><thead><tr><th>Date</th><th>UID</th><th>Member</th><th>Event</th><th>Status</th><th>Details</th></tr></thead><tbody>
        {logs.map(l=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.user_code||'—'}</td><td>{l.full_name||'—'}</td><td>{l.event_type}</td><td><span className={l.status==='SENT'?'good':l.status==='FAILED'?'bad':'muted'}>{l.status}</span></td><td>{l.error_message||'—'}</td></tr>)}
        {!logs.length&&<tr><td colSpan="6" className="empty">No notification history yet.</td></tr>}
      </tbody></table></div>
    </div>
  </section>;
}
