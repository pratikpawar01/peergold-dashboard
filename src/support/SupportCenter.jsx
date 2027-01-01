import React, { useEffect, useMemo, useState } from 'react';
import { useAccount, useChainId, useSignMessage, useSwitchChain } from 'wagmi';
import { ACTIVE_CHAIN_ID } from '../lib/walletKit';
import { apiRequest } from '../lib/api';
import './SupportCenter.css';

const MAX_TOTAL = 250 * 1024 * 1024;
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
const fmt = value => value ? new Date(value).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}) : '—';
const sizeLabel = n => n >= 1024*1024 ? `${(n/1024/1024).toFixed(1)} MB` : `${Math.ceil(n/1024)} KB`;

export default function SupportCenter({ user }) {
  const [profile,setProfile]=useState(null),[tickets,setTickets]=useState([]),[tab,setTab]=useState('OPEN');
  const [subject,setSubject]=useState(''),[description,setDescription]=useState(''),[category,setCategory]=useState('GENERAL'),[walletChangeType,setWalletChangeType]=useState('NORMAL'),[proposedWallet,setProposedWallet]=useState(''),[files,setFiles]=useState([]);
  const [selected,setSelected]=useState(null),[detail,setDetail]=useState(null),[reply,setReply]=useState('');
  const [busy,setBusy]=useState(false),[uploadStatus,setUploadStatus]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const {address,isConnected}=useAccount(); const chainId=useChainId(); const {signMessageAsync}=useSignMessage(); const {switchChainAsync}=useSwitchChain();
  async function load(){
    try{const [p,t]=await Promise.all([apiRequest('/support/profile'),apiRequest('/support/tickets')]);setProfile(p.profile);setTickets(t.tickets||[]);}
    catch(e){setError(e.message||'Unable to load Support Center.');}
  }
  useEffect(()=>{load();},[]);
  const openTickets=tickets.filter(t=>t.status!=='CLOSED'); const closedTickets=tickets.filter(t=>t.status==='CLOSED');
  const visible=tab==='CLOSED'?closedTickets:openTickets;
  const selectedFiles=useMemo(()=>Array.from(files||[]),[files]);
  const totalSize=selectedFiles.reduce((n,f)=>n+f.size,0);
  const canUpload=selectedFiles.length<=5&&totalSize<=MAX_TOTAL&&selectedFiles.every(f=>['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'].includes(f.type));
  async function uploadFiles(){
    const ids=[];
    for(const file of selectedFiles){
      setUploadStatus(`Preparing ${file.name}…`);
      const intent=await apiRequest('/support/uploads',{method:'POST',body:JSON.stringify({fileName:file.name,contentType:file.type,sizeBytes:file.size})});
      if(intent.upload?.chunked && intent.upload?.chunkUrl && intent.upload?.finalizeUrl){
        const chunkSize=Math.max(1024*1024,Number(intent.upload.chunkSize)||DEFAULT_CHUNK_SIZE);
        const totalChunks=Math.max(1,Math.ceil(file.size/chunkSize));
        for(let i=0;i<totalChunks;i++){
          const start=i*chunkSize;
          const end=Math.min(file.size,start+chunkSize);
          const chunk=file.slice(start,end);
          const pct=Math.min(99,Math.round((end/Math.max(1,file.size))*100));
          setUploadStatus(`Uploading ${file.name} (${pct}%)…`);
          const sep=intent.upload.chunkUrl.includes('?')?'&':'?';
          const chunkRes=await fetch(`${intent.upload.chunkUrl}${sep}index=${i}`,{
            method:'PUT',
            headers:{'Content-Type':'application/octet-stream'},
            body:chunk
          });
          if(!chunkRes.ok){
            const errJson=await chunkRes.json().catch(()=>null);
            throw new Error(errJson?.message||`Could not upload chunk ${i+1}/${totalChunks} of ${file.name}.`);
          }
        }
        setUploadStatus(`Optimizing ${file.name}…`);
        const finRes=await fetch(intent.upload.finalizeUrl,{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({totalChunks,expectedBytes:file.size})
        });
        if(!finRes.ok){
          const errJson=await finRes.json().catch(()=>null);
          throw new Error(errJson?.message||`Could not finalize upload for ${file.name}.`);
        }
      } else {
        setUploadStatus(`Uploading ${file.name}…`);
        const response=await fetch(intent.upload.url,{method:'PUT',headers:intent.upload.headers,body:file});
        if(!response.ok)throw new Error(`Could not upload ${file.name}. Check the private storage CORS configuration and try again.`);
      }
      ids.push(intent.upload.id);
    }
    setUploadStatus('Submitting ticket…');
    return ids;
  }
  async function copyReplacementWallet(value){
    try{
      await navigator.clipboard.writeText(String(value||''));
      setNotice('Approved replacement wallet address copied.');
      setError('');
    }catch{
      setError('Copy was not available. Select and copy the full approved wallet address.');
    }
  }
  async function verifyWalletTicket(ticket){
    if(!isConnected||!address)throw new Error('Connect the replacement wallet shown in this ticket first.');
    const expected=String(ticket.proposedWallet||'').trim().toLowerCase();
    const connected=String(address||'').trim().toLowerCase();
    if(!expected)throw new Error('The approved replacement wallet address is missing. Contact PEERORBIT Support.');
    if(connected!==expected)throw new Error(`Wrong wallet connected. Your request can only be completed with the exact replacement wallet submitted in the form: ${ticket.proposedWallet}. The currently connected wallet is ${address}. No signature was requested.`);
    if(chainId!==ACTIVE_CHAIN_ID)await switchChainAsync({chainId:ACTIVE_CHAIN_ID});
    setError('');
    setNotice('Wallet address matched. Creating your one-time PEERORBIT replacement challenge…');
    const challenge=await apiRequest(`/support/tickets/${ticket.id}/wallet-challenge`,{method:'POST',body:JSON.stringify({address:ticket.proposedWallet})});
    setNotice('Replacement wallet matched. Please sign the PEERORBIT ownership message in your wallet. This is a message signature, not a transaction.');
    const signature=await signMessageAsync({message:challenge.message});
    const result=await apiRequest(`/support/tickets/${ticket.id}/wallet-verify`,{method:'POST',body:JSON.stringify({challengeId:challenge.challengeId,signature})});
    setNotice(result.message||'Replacement wallet verified. Your migration is complete.');
    await load();await openTicket(ticket.id);
  }
  async function submit(e){
    e.preventDefault();setBusy(true);setError('');setNotice('');
    try{
      if(!canUpload)throw new Error('Choose up to 5 supported image/video files with a combined maximum size of 250 MB.');
      if(category==='WALLET_CHANGE'&&!selectedFiles.some(f=>f.type.startsWith('video/')))throw new Error('Wallet-change requests require a video showing your face and Aadhaar card held in your hand.');
      const uploadIds=await uploadFiles();
      const result=await apiRequest('/support/tickets',{method:'POST',body:JSON.stringify({subject,description,category,walletChangeType:category==='WALLET_CHANGE'?walletChangeType:undefined,proposedWallet:category==='WALLET_CHANGE'?proposedWallet:undefined,uploadIds})});
      setSubject('');setDescription('');setProposedWallet('');setWalletChangeType('NORMAL');setFiles([]);setNotice(result.message);await load();
      if(result.ticket?.id){await openTicket(result.ticket.id);}
    }catch(e){setError(e.shortMessage||e.message||'Ticket could not be submitted.');}
    finally{setBusy(false);setUploadStatus('');}
  }
  async function openTicket(id){
    try{const d=await apiRequest(`/support/tickets/${id}`);setDetail(d);setSelected(id);}
    catch(e){setError(e.message);}
  }
  async function sendReply(e){e.preventDefault();if(!detail||!reply.trim())return;setBusy(true);setError('');try{await apiRequest(`/support/tickets/${detail.ticket.id}/messages`,{method:'POST',body:JSON.stringify({message:reply})});setReply('');await openTicket(detail.ticket.id);await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function openAttachment(id){try{const d=await apiRequest(`/support/attachments/${id}/url`);window.open(d.url,'_blank','noopener,noreferrer');}catch(e){setError(e.message);}}
  return <section className="pg-support-page">
    <header className="pg-support-heading"><div><span className="pg-support-eyebrow">PEERORBIT · MEMBER CARE</span><h1>Support Center</h1><p>Raise a support request and follow every update in one place.</p></div><div className="pg-support-email"><small>REGISTERED EMAIL</small><b>{profile?.email||user?.email||'Loading…'}</b></div></header>
    {(error||notice)&&<div className={`pg-support-alert ${error?'is-error':'is-success'}`} role="status">{error||notice}<button type="button" onClick={()=>{setError('');setNotice('');}}>×</button></div>}
    <div className="pg-support-layout">
      <form className="pg-support-card pg-support-form" onSubmit={submit}>
        <div className="pg-support-card-head"><div><span>NEW REQUEST</span><h2>Create a ticket</h2></div><i>01</i></div>
        <label>Request category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="GENERAL">General support</option><option value="WALLET_CHANGE">Wallet change / compromised wallet</option></select></label>
        {category==='WALLET_CHANGE'&&<label>Request type<select value={walletChangeType} onChange={e=>setWalletChangeType(e.target.value)}><option value="NORMAL">Normal wallet change</option><option value="COMPROMISED">Compromised / suspected stolen wallet</option></select></label>}
         <label>Subject<input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={140} minLength={4} placeholder="Briefly describe your issue" required/></label>
        <label>Email<input value={profile?.email||user?.email||''} readOnly disabled/></label>
        {category==='WALLET_CHANGE'&&<label>Replacement wallet address<input value={proposedWallet} onChange={e=>setProposedWallet(e.target.value)} placeholder="0x…" required autoComplete="off"/><small>Your current wallet remains active during review unless an authorized admin applies an emergency security hold. Do not sign with the replacement wallet until approval.</small></label>}
        <label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} minLength={10} maxLength={5000} rows={5} placeholder={category==='WALLET_CHANGE'?'Explain why you need to replace your current wallet…':'Describe the issue and the steps you have tried…'} required/></label>
        {category==='WALLET_CHANGE'&&<div className="pg-support-identity-note"><b>Identity proof required before attachment upload</b><p>Upload a clear video showing your face and your Aadhaar card held visibly in your hand. Ensure both your face and the document can be seen. Submit genuine, unaltered evidence. Use masked Aadhaar where accepted and avoid sharing unnecessary identity details.</p><small>Identity evidence is private and visible only to authorized reviewers.</small></div>}
         <label className="pg-support-upload"><span>Attachments <small>{category==='WALLET_CHANGE'?'Face video + Aadhaar evidence · up to 5 files · 250 MB total':'Images or videos · up to 5 files · 250 MB total'}</small><small style={{display:'block',opacity:0.75,marginTop:2}}>Videos &amp; images are automatically optimized and auto-deleted after 7 days.</small></span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple onChange={e=>setFiles(e.target.files)}/></label>
        {selectedFiles.length>0&&<div className="pg-support-file-list">{selectedFiles.map((f,i)=><div key={`${f.name}-${i}`}><span>{f.name}</span><small>{sizeLabel(f.size)}</small></div>)}</div>}
        <div className="pg-support-form-foot"><span>{sizeLabel(totalSize)} / 250 MB</span><button type="submit" disabled={busy||!canUpload}>{busy?(uploadStatus||'Submitting…'):'Submit Ticket'}</button></div>
      </form>
      <div className="pg-support-card pg-support-list-card">
        <div className="pg-support-card-head"><div><span>YOUR REQUESTS</span><h2>Ticket history</h2></div><button className="pg-support-refresh" type="button" onClick={load}>Refresh</button></div>
        <div className="pg-support-tabs"><button className={tab==='OPEN'?'active':''} onClick={()=>setTab('OPEN')} type="button">Open <b>{openTickets.length}</b></button><button className={tab==='CLOSED'?'active':''} onClick={()=>setTab('CLOSED')} type="button">Closed <b>{closedTickets.length}</b></button></div>
        <div className="pg-support-ticket-list">{visible.map(t=><button type="button" className={`pg-support-ticket ${selected===t.id?'selected':''}`} key={t.id} onClick={()=>openTicket(t.id)}><div><b>{t.subject}</b><span>{t.ticketId} · {t.category==='WALLET_CHANGE'?'Wallet change':'General support'}</span></div><div className="pg-support-ticket-meta"><span className={`pg-support-status ${t.status.toLowerCase()}`}>{t.status.replaceAll('_',' ')}</span><small>{fmt(t.createdAt)}</small></div></button>)}{!visible.length&&<div className="pg-support-empty">No {tab.toLowerCase()} tickets yet.</div>}</div>
        {detail&&selected&&<div className="pg-support-detail"><div className="pg-support-detail-head"><div><small>TICKET DETAILS</small><h3>{detail.ticket.ticketId}</h3></div><span className={`pg-support-status ${detail.ticket.status.toLowerCase()}`}>{detail.ticket.status.replaceAll('_',' ')}</span></div><p className="pg-support-detail-subject">{detail.ticket.subject}</p><p className="pg-support-detail-copy">{detail.ticket.description}</p><div className="pg-support-dates"><span>Opened <b>{fmt(detail.ticket.createdAt)}</b></span><span>Closed <b>{fmt(detail.ticket.closedAt)}</b></span></div>
          {detail.ticket.category==='WALLET_CHANGE'&&<div className="pg-support-wallet-box"><small>WALLET CHANGE REQUEST</small><span>Previous wallet <b>{detail.ticket.oldWallet}</b></span><div className="pg-support-replacement-address"><div><small>APPROVED REPLACEMENT WALLET — CONNECT THIS EXACT ADDRESS</small><b>{detail.ticket.proposedWallet||'Not available'}</b></div><button type="button" className="pg-support-copy-wallet" onClick={()=>copyReplacementWallet(detail.ticket.proposedWallet)} disabled={!detail.ticket.proposedWallet}>Copy address</button></div><span>Ownership <b>{detail.ticket.newWalletVerifiedAt?'Verified':detail.ticket.status==='AWAITING_NEW_WALLET_VERIFICATION'?'Awaiting dedicated ownership signature':'Awaiting admin approval'}</b></span>{detail.ticket.status==='AWAITING_NEW_WALLET_VERIFICATION'&&<><div className={`pg-support-wallet-match ${!isConnected||!address?'is-idle':String(address).toLowerCase()===String(detail.ticket.proposedWallet||'').toLowerCase()?'is-match':'is-wrong'}`}>{!isConnected||!address?'Connect the exact approved replacement wallet shown above.':String(address).toLowerCase()===String(detail.ticket.proposedWallet||'').toLowerCase()?'Connected wallet matches the submitted replacement address.':`Wrong wallet connected: ${address}. Disconnect it and connect the submitted replacement wallet. PEERORBIT will not request a signature for this wallet.`}</div><button type="button" onClick={async()=>{setBusy(true);setError('');try{await verifyWalletTicket(detail.ticket)}catch(e){setError(e.shortMessage||e.message||'Wallet verification failed.')}finally{setBusy(false)}}} disabled={busy||!isConnected||!address||String(address).toLowerCase()!==String(detail.ticket.proposedWallet||'').toLowerCase()}>Connect &amp; verify approved wallet</button><small className="pg-support-wallet-instruction">Use this button in the ticket to create the dedicated wallet-change challenge. A normal Dashboard wallet signature does not complete this request.</small></>}</div>}
          {detail.attachments?.length>0&&<div className="pg-support-attachments"><small>ATTACHMENTS</small>{detail.attachments.map(a=><button key={a.id} type="button" onClick={()=>openAttachment(a.id)}>{a.fileName} · {sizeLabel(a.sizeBytes)}</button>)}</div>}
          <div className="pg-support-conversation"><small>CONVERSATION</small>{detail.messages?.map((m,i)=><div className={`pg-support-message ${m.sender_type.toLowerCase()}`} key={i}><b>{m.sender_type==='ADMIN'?'PEERORBIT Support':m.sender_type==='SYSTEM'?'System':'You'}</b><p>{m.message}</p><time>{fmt(m.created_at)}</time></div>)}</div>
          {detail.ticket.status!=='CLOSED'&&<form className="pg-support-reply" onSubmit={sendReply}><textarea rows={2} value={reply} onChange={e=>setReply(e.target.value)} placeholder="Write a reply…"/><button disabled={busy||!reply.trim()}>Send reply</button></form>}
        </div>}
      </div>
    </div>
  </section>;
}
