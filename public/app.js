const $ = id => document.getElementById(id);
let csrf = '', busy = false, state = null, selectedId = null, refreshing = false, pendingSubmit = null, detailNotice = "", eventSignature = "";
const labels = { validated:'Input validated', accepted:'Saved to SQLite', attempt_started:'Processing started', classified:'Lead classified', classification_reused:'Classification reused', mock_notified:'Mock follow-up recorded', completed:'Workflow completed', duplicate_ignored:'Duplicate detected', key_conflict:'Idempotency conflict', validation_rejected:'Invalid input rejected', retry_scheduled:'Retry scheduled', failed:'Workflow failed', worker_recovered:'Recovered after restart', demo_reset:'Demo data reset' };
const element = (tag, text, cls) => { const el = document.createElement(tag); if(text !== undefined) el.textContent=text; if(cls)el.className=cls; return el; };
const badge = (text, cls) => element('span', text, `badge ${cls || text.toLowerCase()}`);
const statusLabels = {queued:'Queued',running:'Running',retrying:'Retry scheduled',completed:'Completed',failed:'Failed'};
const eventTone = kind => ({retry_scheduled:'issue',failed:'error',validation_rejected:'error',key_conflict:'error',duplicate_ignored:'duplicate',completed:'success'})[kind] || '';
const time = value => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
const announce = (message, error = false) => { $('banner').textContent=message; $('banner').className=`banner${error?' error':''}`; $('banner').hidden=false; };
function controls(disabled) { busy=disabled; for (const id of ['run-demo','empty-demo','submit-lead','reset-demo']) $(id).disabled=disabled; }
async function connect() { const response=await fetch('/api/session'); if(!response.ok)throw Error('Cannot establish local session.'); const config=await response.json(); csrf=config.csrf; $('provider-mode').textContent=config.mode; $('config-warning').textContent=config.warning; $('config-warning').hidden=!config.warning; }
async function api(path, {method='GET', body, key} = {}, recover=true) {
  if(!csrf) await connect();
  let response;
  try { response=await fetch(path, {method, headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,...(key?{'Idempotency-Key':key}:{})}, ...(body!==undefined?{body:JSON.stringify(body)}:{})}); }
  catch { throw Error('Server unavailable. Keep the server running with npm run dev. Retry safely with the same form data.'); }
  if(response.status===401 && recover) { await connect(); return api(path,{method,body,key},false); }
  const data=await response.json();
  return {status:response.status, ...data};
}
function renderEvents() {
  if (!state) return;
  const issues=['validation_rejected','retry_scheduled','failed','key_conflict'];
  const events=(state?.events||[]).filter(e=>$('event-filter').value!=='issues'||issues.includes(e.kind));
  const signature=JSON.stringify([$('event-filter').value, events]);
  if (signature===eventSignature) return;
  eventSignature=signature;
  const list=element('ol',undefined,'activity-timeline');
  const nodes=events.map(e=>{
    const row=element('li',undefined,`event ${eventTone(e.kind)}`);
    row.append(element('span',undefined,'event-dot'));
    const content=element('div');content.append(element('strong',labels[e.kind]||e.kind));
    if(e.lead_id){const link=element('button',e.lead_id.slice(0,8),'event-link');link.onclick=()=>openDetail(e.lead_id);content.append(link);}
    content.append(element('p',e.detail||'Recorded workflow event.'));
    const timestamp=element('time',time(e.at));
    timestamp.dateTime=new Date(e.at).toISOString();
    row.append(content,timestamp);return row;
  });
  list.append(...nodes);
  const empty=element('p',$('event-filter').value==='issues'?'No errors or retries recorded.':'No events yet. Start with Run Demo.','muted');
  $('events').replaceChildren(nodes.length ? list : empty);
}
function render() {
  const counts=Object.fromEntries(state.counts.map(x=>[x.state,x.count]));
  $('total').textContent=state.counts.reduce((n,x)=>n+x.count,0); $('completed').textContent=counts.completed||0; $('failed').textContent=counts.failed||0; $('pending').textContent=(counts.queued||0)+(counts.running||0)+(counts.retrying||0);
  $('receipt-count').textContent=`${state.notifications} mock receipts · no live messages`;
  $('run-count').textContent=`${state.leads.length} shown · latest 100`;
  $('lead-loading').hidden=true;
  $('empty').hidden=state.leads.length>0;$('table-wrap').hidden=!state.leads.length;
  // Preserve keyboard focus across polling instead of replacing unchanged rows.
  const signature=JSON.stringify(state.leads);
  if($('runs').dataset.signature!==signature){
    $('runs').dataset.signature=signature;
    $('runs').replaceChildren(...state.leads.map(run=>{
      const row=element('tr');const name=element('td');const link=element('button',run.name,'lead-link');link.onclick=()=>openDetail(run.id);name.append(link,element('small',`${run.source} · ${run.id.slice(0,8)}`));
      const priority=element('td');priority.append(badge(run.priority));const status=element('td');status.append(badge(statusLabels[run.state] || run.state,run.state));
      if(run.state==='retrying')status.append(element('small',`Retry at ${time(run.next_at)}`));
      const action=element('td');const button=element('button','↗','detail-arrow');button.setAttribute('aria-label',`View ${run.name}`);button.onclick=()=>openDetail(run.id);action.append(button);
      row.setAttribute('role','row');
      const cells=[name,element('td',run.type),priority,status,element('td',`${run.attempts} / 3`),action];
      cells.forEach((cell,index)=>{
        cell.setAttribute('role','cell');
        const label=['','Type','Priority','Status','Attempts',''][index];
        if(label){
          const caption=element('span',label,'mobile-cell-label');
          caption.setAttribute('aria-hidden','true');
          cell.prepend(caption);
        }
      });
      row.append(...cells);return row;
    }));
  }
  renderEvents(); $('updated').textContent=`Updated ${time(Date.now())}`;
}
async function refresh() {
  if(refreshing)return;refreshing=true;
  try { const data=await api('/api/dashboard');if(data.status!==200)throw Error();state=data;render();$('offline').hidden=true;$('connection').textContent='● Local server connected';if(selectedId&&$('detail-dialog').open)await loadDetail(selectedId).catch(()=>{}); }
  catch { if(!state){$('lead-loading').textContent='Workflow data is temporarily unavailable.';$('events').textContent='Activity is temporarily unavailable.';} $('offline').hidden=false;$('connection').textContent='○ Reconnecting…'; }
  finally {refreshing=false;}
}
async function loadDetail(id) {
  const data=await api(`/api/leads/${id}`);
  if(selectedId!==id)return;
  if(data.status!==200){$('detail-content').replaceChildren(element('p','This lead no longer exists. It may have been cleared in another tab.'));return;}
  $('detail-title').textContent=data.name;
  const meta=element('div',undefined,'detail-meta');
  for(const [label,value] of [['Type',data.type],['Priority',data.priority],['Status',data.state],['Source',data.source],['Attempts',`${data.attempts} / 3`],['Follow-up',data.receipt?'Mock receipt saved':'Not delivered']]) {const field=element('div');field.append(element('small',label),label==='Status' ? badge(statusLabels[value] || value,value) : label==='Priority' ? badge(value) : element('strong',value));meta.append(field);}
  const message=element('p',`${data.lead.email}\n${data.lead.message}`,'detail-message');
  const timeline=element('ol',undefined,'timeline');
  for(const e of data.events){const item=element('li',undefined,eventTone(e.kind));const timestamp=element('time',time(e.at));timestamp.dateTime=new Date(e.at).toISOString();item.append(element('strong',labels[e.kind]||e.kind),timestamp,element('p',e.detail));timeline.append(item);}
  const notice=detailNotice ? [element('p',detailNotice,'detail-notice')] : [];
  $('detail-content').replaceChildren(...notice,meta,message,element('h3','Processing timeline'),timeline);
}
async function openDetail(id, notice = '') {selectedId=id;detailNotice=notice;$('detail-title').textContent='Lead details';$('detail-content').textContent='Loading timeline…';if(!$('detail-dialog').open)$('detail-dialog').showModal();try{await loadDetail(id);}catch{if(selectedId===id)$('detail-content').textContent='Cannot load details. Check the server connection.';}}
$('close-detail').onclick=()=>$('detail-dialog').close();$('detail-dialog').addEventListener('close',()=>{selectedId=null;});
$('event-filter').onchange=renderEvents;
$('lead-form').addEventListener('submit', async event=>{
  event.preventDefault();if(busy)return;controls(true);$('form-error').hidden=true;$('submit-lead').textContent='Submitting…';
  const data=Object.fromEntries(new FormData(event.target)); const serialized=JSON.stringify(data);
  if(!pendingSubmit||pendingSubmit.serialized!==serialized)pendingSubmit={serialized,key:crypto.randomUUID()};
  try {const result=await api('/api/leads',{method:'POST',body:data,key:pendingSubmit.key});
    if(result.status>=400){$('form-error').textContent=result.message||result.error;$('form-error').hidden=false;if(result.status<500)pendingSubmit=null;}
    else{
      const duplicate=result.duplicate ? 'Duplicate detected. Relay returned the existing lead and skipped a second mock notification.' : '';
      announce(duplicate || 'Lead accepted and saved. Open its details to follow the pipeline.');
      pendingSubmit=null;
      await openDetail(result.id,duplicate);
    }
    await refresh();
  }catch(error){$('form-error').textContent=error.message;$('form-error').hidden=false;}
  finally{controls(false);$('submit-lead').textContent='Submit Lead →';}
});
async function runDemo() {
  if(busy)return;controls(true);$('run-demo').textContent='Running…';
  const batch=crypto.randomUUID();const normal={name:'Demo Avery',email:'avery@example.com',source:'website',message:'Please share pricing for the demo service.',scenario:'success'};
  const cases=[
    ['Normal lead',normal,'normal',202],
    ['Urgent lead',{...normal,name:'Demo Morgan',email:'morgan@example.com',source:'referral',message:'Urgent: automate our API intake ASAP.'},'urgent',202],
    ['Duplicate',normal,'normal',200],
    ['Invalid input',{...normal,email:'not-an-email'},'invalid',400],
    ['Temporary notification error',{...normal,name:'Demo Taylor',email:'taylor@example.com',source:'campaign',message:'Please automate a synthetic follow-up.',scenario:'retry'},'retry',202],
    ['Permanent notification error',{...normal,name:'Demo Casey',email:'casey@example.com',source:'webhook',message:'I need help with a demo support request.',scenario:'failure'},'failure',202]
  ];
  try {
    let passed=0;
    for(const [label,body,suffix,expected] of cases){announce(`${label} · submitting through the local API…`);const result=await api('/api/leads',{method:'POST',body,key:`${batch}-${suffix}`});if(result.status!==expected)throw Error(`${label}: ${result.message||result.error||'unexpected response'}`);passed++;await refresh();}
    announce(`${passed}/6 API requests verified: 4 leads saved, 1 duplicate detected, 1 invalid input rejected. Follow the notification retry in Automation activity; the permanent-error example will remain failed.`);
  }catch(error){announce(`Demo stopped: ${error.message} Any accepted leads are still saved.`,true);}finally{controls(false);$('run-demo').textContent='▶  Run Demo';}
}
$('run-demo').onclick=runDemo;$('empty-demo').onclick=runDemo;
$('reset-demo').onclick=()=>$('reset-dialog').showModal();$('cancel-reset').onclick=()=>$('reset-dialog').close();
$('confirm-reset').onclick=async()=>{controls(true);$('confirm-reset').disabled=true;try{const result=await api('/api/reset',{method:'POST',body:{confirm:'reset-demo-data'}});if(result.status!==200)throw Error(result.message||result.error);$('reset-dialog').close();$('detail-dialog').close();pendingSubmit=null;announce('Demo data cleared. Run a fresh scenario or submit a new synthetic lead.');await refresh();}catch(error){$('reset-dialog').close();announce(error.message,true);}finally{controls(false);$('confirm-reset').disabled=false;}};
refresh();setInterval(refresh,1000);
