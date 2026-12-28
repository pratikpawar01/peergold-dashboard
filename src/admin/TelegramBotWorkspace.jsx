
import React, { useCallback, useEffect, useState } from 'react';
import { API } from '../lib/api';
import { AdminPagination, ADMIN_PAGE_SIZE, usePagination } from './AdminPagination';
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
  const [broadcasts,setBroadcasts]=useState([]);
  const [search,setSearch]=useState('');
  const [testUid,setTestUid]=useState('');
  const [bcKind,setBcKind]=useState('BANNER');
  const [bcTarget,setBcTarget]=useState('ALL');
  const [bcUid,setBcUid]=useState('');
  const [bcTitle,setBcTitle]=useState('');
  const [bcMessage,setBcMessage]=useState('');
  const [bcImageUrl,setBcImageUrl]=useState('');
  const [bcImageData,setBcImageData]=useState('');
  const [bcImageName,setBcImageName]=useState('');
  const [bcIncludeMuted,setBcIncludeMuted]=useState(false);
  const [bcSending,setBcSending]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const refresh=useCallback(async()=>{
    setBusy(true);setError('');
    try{
      const [s,a,l,b]=await Promise.all([
        request('/status'),
        request(`/accounts${search?`?search=${encodeURIComponent(search)}`:''}`),
        request('/logs?limit=40'),
        request('/broadcasts').catch(()=>({broadcasts:[]}))
      ]);
      setStatus(s);setAccounts(a.accounts||[]);setLogs(l.logs||[]);setBroadcasts(b.broadcasts||[]);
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

  const handleBroadcastImageFile=(e)=>{
    const file=e.target.files?.[0];
    if(!file)return;
    if(!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)){setError('Please upload a PNG, JPG, WEBP, or GIF image.');e.target.value='';return;}
    if(file.size>4*1024*1024){setError('Image must be 4 MB or smaller.');e.target.value='';return;}
    setError('');
    const reader=new FileReader();
    reader.onload=()=>{setBcImageData(String(reader.result||''));setBcImageName(file.name);setBcImageUrl('');};
    reader.readAsDataURL(file);
  };

  const clearBroadcastImage=()=>{setBcImageData('');setBcImageName('');setBcImageUrl('');};

  const sendBroadcast=async()=>{
    const previewImg=bcImageData||bcImageUrl.trim();
    if(!bcTitle.trim()&&!bcMessage.trim()&&!previewImg){setError('Add a title, message, or image before sending.');return;}
    if(bcTarget==='UID'&&!bcUid.trim()){setError('Enter a target PeerOrbit UID.');return;}
    const targetLabel=bcTarget==='UID'?`UID ${bcUid.trim().toUpperCase()}`:`all linked Telegram chats (${status?.counts?.linked_chats??'?'})`;
    if(!window.confirm(`Send this ${bcKind} directly to ${targetLabel}?`))return;
    setBcSending(true);setError('');setNotice('');
    try{
      const d=await request('/broadcasts',{method:'POST',body:JSON.stringify({
        kind:bcKind,
        title:bcTitle.trim(),
        message:bcMessage.trim(),
        imageUrl:bcImageData?'':bcImageUrl.trim(),
        imageData:bcImageData||'',
        targetType:bcTarget,
        targetUid:bcTarget==='UID'?bcUid.trim().toUpperCase():'',
        includeMuted:bcIncludeMuted
      })});
      setNotice(d.message||'Broadcast sent!');
      setBcTitle('');setBcMessage('');clearBroadcastImage();setBcUid('');
      await refresh();
    }catch(e){setError(e.message);}
    finally{setBcSending(false);}
  };

  const bcPreviewImg=bcImageData||(/^https:\/\/\S+/i.test(bcImageUrl.trim())?bcImageUrl.trim():'');
  const bcKindLabel=bcKind==='BANNER'?'🎉 PEERORBIT DAILY':bcKind==='OFFER'?'🔥 PEERORBIT SPECIAL OFFER':'📢 PEERORBIT OFFICIAL NOTICE';
  const pagedAccounts=usePagination(accounts,ADMIN_PAGE_SIZE,search);
  const pagedBroadcasts=usePagination(broadcasts,ADMIN_PAGE_SIZE,broadcasts.length);
  const pagedLogs=usePagination(logs,ADMIN_PAGE_SIZE,logs.length);

  return <section className="pg-tg-admin">
    <div className="pg-tg-hero">
      <div><span className="pg-tg-kicker">PEERORBIT / NOTIFICATION INFRASTRUCTURE</span><h2>Telegram Bot Management</h2><p>Manage the bot connection, linked PEERORBIT UIDs, delivery history and recovery from the PEERORBIT admin console.</p></div>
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
      <div className="pg-tg-panel-head"><div><h3>Linked PEERORBIT accounts</h3><p>One Telegram chat can contain multiple independently verified PEERORBIT UIDs.</p></div><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search UID, name, email or Telegram username"/></div>
      <div className="pg-tg-table-wrap"><table><thead><tr><th>PEERORBIT UID</th><th>Member</th><th>Telegram chat</th><th>Notifications</th><th>Linked</th><th>Action</th></tr></thead>
        <tbody>{pagedAccounts.pageRows.map(a=><tr key={a.user_code}><td><b>{a.user_code}</b></td><td>{a.full_name}<small>{a.email}</small></td><td>{a.username?`@${a.username}`:a.first_name}<small>{a.chat_id}</small></td><td><span className={a.notifications_enabled?'good':'bad'}>{a.notifications_enabled?'ON':'OFF'}</span></td><td>{new Date(a.linked_at).toLocaleString()}</td><td><button className="danger" type="button" onClick={()=>unlink(a.user_code)} disabled={busy}>Unlink</button></td></tr>)}
        {!accounts.length&&<tr><td colSpan="6" className="empty">{busy?'Loading linked accounts…':'No linked Telegram accounts found.'}</td></tr>}</tbody>
      </table></div>
      <AdminPagination {...pagedAccounts} onChange={pagedAccounts.setPage} label="linked accounts"/>
    </div>
    <div className="pg-tg-panel pg-tg-broadcast-panel">
      <div className="pg-tg-panel-head">
        <div>
          <h3>Broadcast PeerOrbit Daily, Offers &amp; Notices</h3>
          <p>Send official company images, offers, and system notices directly to users inside Telegram (auto-deduplicated per chat).</p>
        </div>
        <div className="pg-tg-kind-tabs" role="tablist" aria-label="Broadcast type">
          {['BANNER','OFFER','NOTICE'].map(k=>(
            <button key={k} type="button" className={bcKind===k?'is-active':'secondary'} onClick={()=>setBcKind(k)} disabled={bcSending}>
              {k==='BANNER'?'PeerOrbit Daily':k==='OFFER'?'Offer':'Notice'}
            </button>
          ))}
        </div>
      </div>

      <div className="pg-tg-broadcast-grid">
        <div className="pg-tg-broadcast-form">
          <div className="pg-tg-bc-row">
            <label>
              <span>Target audience</span>
              <select value={bcTarget} onChange={e=>setBcTarget(e.target.value)} disabled={bcSending}>
                <option value="ALL">All linked active users ({status?.counts?.linked_chats??0} chats)</option>
                <option value="UID">Specific PeerOrbit UID</option>
              </select>
            </label>
            {bcTarget==='UID'&&(
              <label>
                <span>PeerOrbit UID</span>
                <input value={bcUid} onChange={e=>setBcUid(e.target.value)} placeholder="e.g. ORB20UYG" disabled={bcSending}/>
              </label>
            )}
          </div>

          <label>
            <span>Title / Headline</span>
            <input value={bcTitle} onChange={e=>setBcTitle(e.target.value)} maxLength={140} placeholder="e.g. New Milestone Bonus Unlocked!" disabled={bcSending}/>
          </label>

          <label>
            <span>Message / Caption <small>({bcMessage.length}/{bcPreviewImg?900:4000})</small></span>
            <textarea rows={4} value={bcMessage} onChange={e=>setBcMessage(e.target.value)} maxLength={4000} placeholder="Write your announcement, offer details, or notice for users..." disabled={bcSending}/>
          </label>

          <div className="pg-tg-bc-image-box">
            <div className="pg-tg-bc-row">
              <label>
                <span>Upload banner image (PNG / JPG / WEBP, max 4 MB)</span>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleBroadcastImageFile} disabled={bcSending}/>
              </label>
              <label>
                <span>Or paste HTTPS image URL</span>
                <input value={bcImageUrl} onChange={e=>{setBcImageUrl(e.target.value);if(e.target.value)setBcImageData('');setBcImageName('');}} placeholder="https://example.com/banner.jpg" disabled={bcSending}/>
              </label>
            </div>
            {(bcImageData||bcImageUrl)&&(
              <div className="pg-tg-bc-file-chip">
                <span>{bcImageName?`Attached: ${bcImageName}`:`URL: ${bcImageUrl.slice(0,48)}${bcImageUrl.length>48?'…':''}`}</span>
                <button type="button" className="secondary" onClick={clearBroadcastImage} disabled={bcSending}>Remove image</button>
              </div>
            )}
          </div>

          {bcTarget==='ALL'&&(
            <label className="pg-tg-bc-check">
              <input type="checkbox" checked={bcIncludeMuted} onChange={e=>setBcIncludeMuted(e.target.checked)} disabled={bcSending}/>
              <span>Include users who muted regular notifications (use only for critical system notices)</span>
            </label>
          )}

          <div className="pg-tg-controls">
            <button type="button" onClick={sendBroadcast} disabled={bcSending||busy||!status?.configured}>
              {bcSending?'Sending broadcast…':`Send ${bcKind==='BANNER'?'PeerOrbit Daily':bcKind==='OFFER'?'Offer':'Notice'} Now`}
            </button>
          </div>
        </div>

        <aside className="pg-tg-preview-card" aria-label="Telegram preview">
          <div className="pg-tg-preview-top">LIVE TELEGRAM PREVIEW</div>
          <div className="pg-tg-preview-bubble">
            {bcPreviewImg&&<img src={bcPreviewImg} alt="Broadcast banner preview"/>}
            <div className="pg-tg-preview-copy">
              <b>{bcKindLabel}</b>
              {bcTitle.trim()&&<h4>{bcTitle}</h4>}
              <p>{bcMessage.trim()||'Your banner caption or notice text will appear right here inside the user’s Telegram bot.'}</p>
              <small>PeerOrbit Official Channel</small>
            </div>
          </div>
        </aside>
      </div>

      {broadcasts.length>0&&(
        <div className="pg-tg-table-wrap">
          <table>
            <thead><tr><th>Sent At</th><th>Type</th><th>Title</th><th>Image</th><th>Target</th><th>Delivered</th><th>Status</th><th>Admin</th></tr></thead>
            <tbody>
              {pagedBroadcasts.pageRows.map(b=>(
                <tr key={b.id}>
                  <td>{new Date(b.created_at).toLocaleString()}</td>
                  <td><span className="pg-tg-bc-badge">{b.kind}</span></td>
                  <td><b>{b.title||'—'}</b><small>{String(b.message||'').slice(0,70)}{String(b.message||'').length>70?'…':''}</small></td>
                  <td>{b.has_uploaded_image?'Uploaded':b.image_url?'URL':'Text only'}</td>
                  <td>{b.target_type==='UID'?b.target_uid:'All users'}</td>
                  <td><b className="good">{b.sent_count}</b> / {b.total_recipients}{b.failed_count>0&&<small className="bad">{b.failed_count} failed</small>}</td>
                  <td><span className={b.status==='SENT'?'good':b.status==='FAILED'?'bad':'muted'}>{b.status}</span></td>
                  <td>{b.created_by||'—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <AdminPagination {...pagedBroadcasts} onChange={pagedBroadcasts.setPage} label="broadcasts"/>
        </div>
      )}
    </div>

    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Test notification & recovery</h3><p>Send a test message to a linked UID or requeue notifications that reached their retry limit.</p></div></div>
      <div className="pg-tg-controls"><input value={testUid} onChange={e=>setTestUid(e.target.value)} placeholder="Enter linked PeerOrbit UID"/><button type="button" onClick={sendTest} disabled={busy||!testUid.trim()}>Send test notification</button><button type="button" className="secondary" onClick={sendPending} disabled={busy}>Send pending now</button><button type="button" className="secondary" onClick={retry} disabled={busy||!(status?.counts?.failed>0)}>Retry failed notifications</button></div>
    </div>
    <div className="pg-tg-panel">
      <div className="pg-tg-panel-head"><div><h3>Recent notification activity</h3><p>Delivery results recorded by PEERORBIT's own PostgreSQL database.</p></div></div>
      <div className="pg-tg-table-wrap"><table><thead><tr><th>Date</th><th>UID</th><th>Member</th><th>Event</th><th>Status</th><th>Details</th></tr></thead><tbody>
        {pagedLogs.pageRows.map(l=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.user_code||'—'}</td><td>{l.full_name||'—'}</td><td>{l.event_type}</td><td><span className={l.status==='SENT'?'good':l.status==='FAILED'?'bad':'muted'}>{l.status}</span></td><td>{l.error_message||'—'}</td></tr>)}
        {!logs.length&&<tr><td colSpan="6" className="empty">No notification history yet.</td></tr>}
      </tbody></table></div>
      <AdminPagination {...pagedLogs} onChange={pagedLogs.setPage} label="notification logs"/>
    </div>
  </section>;
}
