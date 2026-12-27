// The owner console, in its own file.
//
// It used to live inside index.html, which meant every visitor downloaded 21 KB of code that only an admin can run.
// It is fetched by index.html the first time an admin opens #admin/<tab> and never before.
//
// It needs no bridge: this is a classic script in the same page, so the names it uses from the page - T, esc, api,
// toast, $, me, lang, CFG, loadMe, connect, day, route, hidePg, closeDash - are already in the global scope.
// Nothing here is a permission: every call behind these tabs re-reads the platform role from the database, so hiding
// a tab is a convenience and never a gate.
(function () {
/* ---------- the owner's console ----------
   Its own full-screen view, reached from the account sheet, with one tab open at a time: #admin/<tab>. Only the tab
   that is open asks for anything, so opening the console costs one request instead of the six the old dashboard made,
   and a tab that was never opened costs nothing. The server is still the only gate: every call behind these tabs
   re-reads the platform role from the database, so hiding a tab is a convenience and never a permission. */
const ADM_TABS=['overview','reports','money','users','companies','audit','funnel'];
let admTab=null,admData={},admPending=null,admUserQ='',admUserDetail=null,admAuditAction='',admAuditTarget='';

const admTabLabel=k=>T('admTab_'+k);
// A date alone is not enough for "when was this checked": two answers a day apart look identical.
const stamp=v=>v?new Date(v).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
const admRow=btn=>btn.closest('.mrow');
const admNoteOf=btn=>{const row=admRow(btn),i=row?row.querySelector('.rnote'):null;return ((i&&i.value)||'').replace(/\s+/g,' ').trim()};

// What each tab asks for. Nothing here runs until its tab is opened.
const ADM_LOAD={
 overview:()=>api('/api/my?what=admin-overview'),
 reports:async()=>{const [flagged,review,pending]=await Promise.all([api('/api/my?what=admin-flagged'),api('/api/my?what=admin-review'),api('/api/my?what=admin-pending')]);return {flagged,review,pending}},
 money:()=>api('/api/my?what=admin-payments'),
 users:()=>api('/api/my?what=admin-users'),
 audit:()=>api('/api/my?what=admin-audit'),
 companies:()=>api('/api/my?what=admin-companies'),
 funnel:()=>api('/api/my?what=admin-funnel')
};

function admShell(tab){
 const tabs=ADM_TABS.map(k=>`<button class="chip ${k===tab?'on':''}" role="tab" aria-selected="${k===tab}" data-admtab="${k}">${esc(admTabLabel(k))}</button>`).join('');
 return `<div class="pgbar"><button class="ib" id="admBack" aria-label="${esc(T('back'))}">${lang==='ar'?'→':'←'}</button><b>${esc(T('admConsole'))}</b></div>`
  +`<div class="dw"><div class="chips" role="tablist" aria-label="${esc(T('admConsole'))}" style="margin:0 0 16px">${tabs}</div><div id="admBody"><p class="note">${esc(T('loading'))}</p></div></div>`;
}

function closeAdm(){const el=$('adm');if(!el)return;el.classList.remove('on');el.innerHTML='';admTab=null;if(!window.curPg&&!$('dash').classList.contains('on'))document.body.style.overflow=''}
function admBack(){if(window._fromAdm)history.back();else{history.replaceState(null,'',location.pathname+location.search);route()}}

async function openAdmin(tab){
 if(!CFG.db)return toast(T('dbOff'));
 if(!user){await connect(false);if(!user)return admBack()}
 if(!me.profile)await loadMe();
 if(!me.admin){toast(T('admNo'));return admBack()}
 const t=ADM_TABS.includes(tab)?tab:'overview';
 admTab=t;
 const el=$('adm');el.classList.add('on');document.body.style.overflow='hidden';
 el.innerHTML=admShell(t);
 await renderAdm(t);
}

async function renderAdm(t){
 const body=$('admBody');if(!body)return;
 if(admData[t]===undefined){
  try{admData[t]=await ADM_LOAD[t]()}catch(e){body.innerHTML=`<p class="note">${esc(e.message||T('loadFail'))}</p>`;return}
 }
 if(admTab!==t)return;             // the person moved to another tab while this one loaded
 body.innerHTML=ADM_RENDER[t](admData[t]);
}

// The audit filters, as a query string. The cursor is whatever the server last returned.
function auditQuery(cursor){
 const p=[];
 if(admAuditAction)p.push('action='+encodeURIComponent(admAuditAction));
 if(admAuditTarget)p.push('target='+encodeURIComponent(admAuditTarget));
 if(cursor)p.push('cursor='+encodeURIComponent(cursor));
 return p.length?'&'+p.join('&'):'';
}

// A console tab left open overnight is yesterday's answer, and it looks exactly like a current one. When the page
// comes back, the open tab is re-asked from the server, not repainted from the cache it was painted from.
document.addEventListener('visibilitychange',function(){
 if(document.visibilityState!=='visible')return;
 if(!admTab||!$('adm'))return;
 admData[admTab]=undefined;
 admRefresh();
});

// Re-render the open tab: from the cache, or from the server when an action invalidated it.
async function admRefresh(){const el=$('adm');if(!el||!admTab)return;el.innerHTML=admShell(admTab);await renderAdm(admTab)}

// What is wrong right now. An incident is a record, not an action: the console shows it and the owner decides.
// Acknowledged is still red - someone has seen it, the thing is still broken.
function incidentsBlock(inc){
 const head=`<h3 class="serif" style="font-size:20px;margin:24px 0 10px">${esc(T('ovIncidents'))}</h3>`;
 // null means the table could not be read. That is not "none": it is a gap, and it says so.
 if(!inc) return head+`<p class="note">${esc(T('ovIncidentUnreadable'))}</p>`;
 const items=inc.items||[];
 // The heartbeat is a fact about the beacon, not about this list, so it is shown either way. Rendering it only when the
 // list was empty hid it on every database where something was already wrong - which is exactly when the owner needs
 // to know the beacon is still answering, and the only thing that makes the hand test's refresh step provable.
 const at=inc.last_beacon_at?stamp(inc.last_beacon_at):null;
 const heartbeat=`<p class="note">${at?esc(T('ovIncidentAsOf'))+' '+esc(at):esc(T('ovIncidentNever'))}</p>`;
 // An empty table is not a fact about the world: it is an empty table. Saying "nothing is wrong" from it is how the
 // console told the owner everything was fine next to a red bar over a cron that had never been configured.
 if(!items.length) return head+`<p class="note">${esc(T('ovIncidentNone'))}</p>`+heartbeat;

 const rows=items.map(i=>{
  const state=i.state==='acknowledged'?T('incAck'):T('incOpen');
  const when=day(i.last_raised_at)+(i.raised_count>1?' · ×'+i.raised_count:'')+(i.note?' · '+i.note:'');
  // The window is on the row so the owner can see when the acknowledgement lapses without reading the code. It is
  // not a promise of a message: nothing in this app sends one - no email, no push, no bot - so the bar and this page
  // are the only signals, and acknowledging changes nothing about either.
  const quiet=i.state==='acknowledged'&&i.rearm_after?' · '+T('incQuietUntil')+' '+stamp(i.rearm_after):'';
  const ack=i.state==='open'?`<button data-act="ackIncident" data-kind="${esc(i.kind)}" data-subject="${esc(i.subject)}">${esc(T('incAckBtn'))}</button>`:'';
  return `<div class="mrow"><div class="av">${i.state==='acknowledged'?'◐':'⚠'}</div><div style="flex:1"><b>${esc(i.kind)} · ${esc(i.subject)}</b><small>${esc(state+' · '+when+quiet)}</small></div>${ack}</div>`;
 }).join('');
 return head+rows+(inc.truncated?`<p class="note">${esc(T('ovIncidentTruncated'))}</p>`:'')+heartbeat;
}

// What the beacon cannot see. Stated in the owner's own languages, because a list of what is checked is half the
// picture and the missing half is where a surprise comes from.
function blindSpotsBlock(list){
 const head=`<h3 class="serif" style="font-size:20px;margin:24px 0 10px">${esc(T('ovBlind'))}</h3>`;
 if(!Array.isArray(list)||!list.length) return head+`<p class="note">${esc(T('admNoCounts'))}</p>`;
 const ar=(document.documentElement.lang||'en').slice(0,2)==='ar';
 const rows=list.map(b=>{
  const text=ar?(b.ar||b.en):b.en;
  const mark=b.detected_by?'✓':'?';
  const tail=b.detected_by?(' · '+T('ovDetectedBy')+' '+b.detected_by):(' · '+T('ovBlindDeclared'));
  return `<div class="mrow"><div class="av">${mark}</div><div style="flex:1"><b>${esc(String(b.class).replace(/_/g,' '))}</b><small>${esc(text+tail)}</small></div></div>`;
 }).join('');
 return head+rows;
}

// What this database is missing. The code degrades without these tables, which is why their absence must be said out
// loud here rather than discovered as "the bar never turns green".
function schemaBlock(sc){
 if(!sc) return '';
 const missing=Object.keys(sc).filter(k=>sc[k]===false);
 if(!missing.length) return '';
 return `<div class="mrow"><div class="av">⚠</div><div style="flex:1"><b>${esc(T('ovSchema'))}</b><small>${esc(missing.join(', '))}</small></div></div>`;
}

// The money invariants: eight counts that must all be zero. A count above zero is money in a state a human has to
// settle, and an unavailable check is not a zero - the fourth one compared a uuid to text and had never run.
function invBlock(inv){
 const head=`<h3 class="serif" style="font-size:20px;margin:24px 0 10px">${esc(T('ovChecks'))}</h3>`;
 if(!inv) return head+`<p class="note">${esc(T('admNoCounts'))}</p>`;
 const rows=Object.entries(inv.checks||{}).map(([name,c])=>{
  const bad=(c.count||0)>0;
  return `<div class="mrow"><div class="av">${bad?'⚠':'✓'}</div><div style="flex:1"><b>${esc(name.replace(/_/g,' '))}</b><small>${esc(String(c.count||0))}${bad&&(c.ids||[]).length?' · '+esc(c.ids.slice(0,3).join(', ')):''}</small></div></div>`;
 }).join('');
 const missed=(inv.unavailable_checks||[]).map(n=>`<div class="mrow"><div class="av">?</div><div style="flex:1"><b>${esc(n.replace(/_/g,' '))}</b><small>${esc(T('ovCheckUnavailable'))}</small></div></div>`).join('');
 return head+rows+missed+(rows||missed?'':`<p class="note">${esc(T('admNothing'))}</p>`);
}

// The jobs' heartbeat: when each one last finished. A cron that stopped running is invisible in every other number
// on this page, so it is stated in one line per job: last run, and the error when the last run failed.
function jobBlock(j){
 const head=`<h3 class="serif" style="font-size:20px;margin:24px 0 10px">${esc(T('ovJobs'))}</h3>`;
 if(!j||!j.available) return head+`<p class="note">${esc(T('admNoCounts'))}</p>`;
 // The label and the mark come from the job's STATE, not from the stored heartbeat: grace is not a tick, and a job
 // whose latest cron run failed is not a tick either.
 const rows=Object.entries(j.jobs||{}).map(([name,v])=>{
  const state=v.state||(v.never_ran?'never':(v.stale?'overdue':'ok'));
  // 'unknown' is what a job reads when the run log could not be read at all: not a tick, and not a guess from the
  // stored heartbeat.
  if(state==='unknown') return `<div class="mrow"><div class="av">?</div><div style="flex:1"><b>${esc(name)}</b><small>${esc(T('ovJobUnknown'))}</small></div></div>`;
  // A run dated in the future: the log answered, and the answer is a broken clock or a bad write.
  if(state==='future') return `<div class="mrow"><div class="av">⚠</div><div style="flex:1"><b>${esc(name)}</b><small>${esc(T('ovJobFuture'))}</small></div></div>`;
  const mark=state==='ok'?'✓':(state==='grace'?'·':'⚠');
  // jobHealth returns last_ok_at, not last_cron_at: reading a field the route never sends is how the console printed
  // "last ran Invalid Date" for a job whose cron runs had all failed.
  const at=v.last_ok_at||v.last_cron_at||null;
  const when=state==='never'?T('ovJobNever'):(at?T('ovJobOk')+' '+day(at)+(v.last_count!=null?' · '+v.last_count:''):T('ovJobNoDate'));
  const flag=state==='grace'?' · '+T('ovJobGrace'):(state==='ok'?'':' · '+T('ovJobStale'));
  const err=v.last_error?' · '+T('ovJobError')+': '+v.last_error:'';
  return `<div class="mrow"><div class="av">${mark}</div><div style="flex:1"><b>${esc(name)}</b><small>${esc(when+flag+err)}</small></div></div>`;
 }).join('');
 return head+(rows||`<p class="note">${esc(T('admNothing'))}</p>`);
}

const ADM_RENDER={
 // Activity: labelled counts, counted by the database. The window is stated, every number has a name, and the row of
 // "a + b + c" that meant nothing is gone.
 overview(d){
  const stKey=k=>T('admSt_'+k)||k;
  // A count that could not be read is null on the wire, and it renders as a gap with its own words - never as a zero.
  const NA=()=>`<small>${esc(T('ovUnreadable'))}</small>`;
  const chips=m=>{
   if(m===null||m===undefined)return NA();
   const e=Object.entries(m||{});
   return e.length?e.map(([k,v])=>`<span class="chip2">${esc(stKey(k))} ${esc(String(v))}</span>`).join(' '):`<small>0</small>`;
  };
  const stat=(icon,label,value)=>`<div class="mrow"><div class="av">${icon}</div><div style="flex:1"><b>${esc(label)}</b><small>${esc(value===null||value===undefined?T('ovUnreadable'):String(value))}</small></div></div>`;
  const t=d.totals||{};
  const dayRows=(d.per_day||[]).slice().reverse().map(x=>`<div class="mrow"><div class="av">📅</div><div style="flex:1"><b>${esc(x.day)}</b><small>${esc(T('ovAccounts'))} ${esc(String(x.accounts))} · ${esc(T('ovListings'))} ${esc(String(x.listings))}</small></div></div>`).join('');
  // When the checks were computed, next to the checks themselves. A number with no time on it is a claim about now.
  const checkedAt=(d.invariants&&d.invariants.checked_at)||(d.jobs&&d.jobs.checked_at)||null;
  // The build the page was served from, so "nothing changed" can be answered with a number instead of a guess. It is
  // the same string check-deploy.js compares against the repo.
  const build = (typeof document !== 'undefined' && document.body && document.body.dataset && document.body.dataset.build) || '';
  return `<h3 class="serif" style="font-size:24px;margin:0 0 6px">${esc(T('admOverview'))}</h3><p class="note" style="margin:0 0 14px">${esc(T('ovWindow'))}${checkedAt?' · '+esc(T('ovCheckedAt'))+' '+esc(stamp(checkedAt)):''}${build?' · build '+esc(build):''}</p>`
   +stat('👤',T('ovAccounts'),t.accounts||0)
   +stat('🏠',T('ovListings'),t.listings||0)
   +`<div class="mrow"><div class="av">π</div><div style="flex:1"><b>${esc(T('ovPayments'))}</b><small>${chips(d.payments_by_status)}</small></div></div>`
   +`<div class="mrow"><div class="av">🔖</div><div style="flex:1"><b>${esc(T('ovReservations'))}</b><small>${chips(d.reservations_by_status)}</small></div></div>`
   +stat('!',T('ovFlagged'),d.flagged_open||0)
   +stat('↩',T('ovRefunds'),d.refunds_due||0)
   +incidentsBlock(d.incidents)
   +blindSpotsBlock(d.blind_spots)
   +schemaBlock(d.schema)
   +invBlock(d.invariants)
   +jobBlock(d.jobs)
   +`<h3 class="serif" style="font-size:20px;margin:24px 0 10px">${esc(T('ovPerDay'))}</h3>`+(dayRows||`<p class="note">${esc(T('admNothing'))}</p>`);
 },
 reports(d){
  // A flagged listing is shown the way a person decides about it: its photos, the start of its description, its price,
  // its city, who posted it, and every report with its reason and date. The reporter is never identified - a report is
  // a signal about a listing. Thumbnails come from our own storage and only over https; anything else is dropped
  // rather than fetched.
  const thumb=u=>/^https:\/\/[^\s"'<>]+$/.test(String(u))&&!/\.\./.test(String(u))?`<img src="${esc(u)}" alt="" loading="lazy" style="width:72px;height:54px;object-fit:cover;border-radius:10px;border:1px solid var(--line)">`:'';
  const flagged=((d.flagged||{}).listings||[]).map(l=>{
   const reps=(l.reports||[]).map(r=>`<div class="loc">${esc(T('admSt_'+r.reason)||r.reason)} · ${esc(day(r.created_at))}${r.note?' · '+esc(r.note):''}</div>`).join('')||`<div class="loc">${esc(T('admNoReports'))}</div>`;
   const thumbs=(l.photos||[]).slice(0,3).map(thumb).join('');
   const desc=String(l.description||'').replace(/\s+/g,' ').trim();
   return `<div class="mrow rrow"><div class="av">!</div><div style="flex:1"><b>${esc(l.title)}</b>`
    +`<small>${esc(l.city||'')} · ${esc(String(l.price_pi))} π${l.owner?' · <bdi dir="ltr">@'+esc(l.owner)+'</bdi>':''}</small>`
    +(thumbs?`<div style="display:flex;gap:8px;margin:8px 0">${thumbs}</div>`:'')
    +(desc?`<div class="loc">${esc(desc.slice(0,140))}${desc.length>140?'…':''}</div>`:'')
    +`<div style="margin:6px 0">${reps}</div>`
    +`<input class="rnote" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"></div>`
    +`<div class="acts"><button data-aact="open" data-lid="${esc(l.id)}">${esc(T('admOpenListing'))}</button><button class="pri" data-aact="restore" data-lid="${esc(l.id)}">${esc(T('admRestore'))}</button><button class="dng" data-aact="ldelete" data-lid="${esc(l.id)}">${esc(T('admDelete'))}</button></div></div>`;
  }).join('');
  const review=((d.review||{}).listings||[]).map(l=>`<div class="mrow rrow"><div class="av">⚑</div><div style="flex:1"><b>${esc(l.title)}</b><small>${esc(l.city||'')} · ${esc(T('admReviewWhy'))}</small><input class="rnote" data-rid="${esc(l.id)}" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"></div><div class="acts"><button class="pri" data-aact="review" data-lid="${esc(l.id)}">${esc(T('admClear'))}</button></div></div>`).join('');
  // A listing whose fee never arrived: the same row as the flagged one, one decision, published without its fee.
  const pend=((d.pending||{}).listings||[]).map(l=>{
   const ph=(l.photos||[]).map(thumb).join('');
   const desc=String(l.description||'').replace(/\s+/g,' ').trim();
   return `<div class="mrow rrow"><div class="av">π</div><div style="flex:1"><b>${esc(l.title)}</b><small>${esc(l.city||'')} · ${esc(String(l.price_pi))} π${l.owner?' · <bdi dir="ltr">@'+esc(l.owner)+'</bdi>':''}</small>${ph?`<div style="display:flex;gap:8px;margin:8px 0">${ph}</div>`:''}${desc?`<div class="loc">${esc(desc.slice(0,140))}${desc.length>140?'…':''}</div>`:''}<input class="rnote" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"></div><div class="acts"><button class="pri" data-aact="publish" data-lid="${esc(l.id)}">${esc(T('admPublish'))}</button></div></div>`;
  }).join('');
  return `<h3 class="serif" style="font-size:24px;margin:0 0 12px">${esc(T('admFlagged'))}</h3>`+(flagged||`<p class="note">${esc(T('admNoFlagged'))}</p>`)
   +`<h3 class="serif" style="font-size:24px;margin:28px 0 12px">${esc(T('admReview'))}</h3>`+(review||`<p class="note">${esc(T('admReviewNone'))}</p>`)
   +`<h3 class="serif" style="font-size:24px;margin:28px 0 12px">${esc(T('admPending'))}</h3><p class="note" style="margin:0 0 12px">${esc(T('admPendingWhy'))}</p>`+(pend||`<p class="note">${esc(T('admPendingNone'))}</p>`);
 },
 users(d){
  const q=admUserQ||'';
  const head=`<h3 class="serif" style="font-size:24px;margin:0 0 12px">${esc(T('admTab_users'))}</h3>`
   +`<div class="addteam" style="display:flex;gap:8px;align-items:center"><input id="admUserQ" class="rnote" maxlength="80" value="${esc(q)}" placeholder="${esc(T('admUserSearchPh'))}" aria-label="${esc(T('admUserSearchPh'))}"><button class="ncb" data-aact="user-search" style="margin:0">${esc(T('admSearch'))}</button></div>`;
  const counts=(label,m)=>{
   const e=Object.entries(m||{});
   return `<div class="mrow"><div class="av">•</div><div style="flex:1"><b>${esc(label)}</b><small>${e.length?e.map(([k,v])=>`<span class="chip2">${esc(T('admSt_'+k)||k)} ${esc(String(v))}</span>`).join(' '):esc(T('admNoCounts'))}</small></div></div>`;
  };
  if(admUserDetail&&admUserDetail.user){
   const u=admUserDetail.user;
   return head+`<div class="mrow"><div class="av">👤</div><div style="flex:1"><b><bdi dir="ltr">@${esc(u.username||u.uid)}</bdi></b><small>${esc(T('admRole'))}: ${esc(u.role)}${u.company_name?' · '+esc(u.company_name):''} · ${esc(T('admJoined'))} ${esc(day(u.joined||''))}</small><div class="loc">${u.suspended?esc(T('admSuspendedOn'))+(u.suspended_at?' · '+esc(day(u.suspended_at)):''):esc(T('admNotSuspended'))}</div>${u.suspended_note?`<div class="loc">${esc(u.suspended_note)}</div>`:''}<input class="rnote" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"></div><div class="acts">${u.suspended?`<button class="pri" data-aact="unsuspend" data-uid="${esc(u.uid)}">${esc(T('admUnsuspend'))}</button>`:`<button class="dng" data-aact="suspend" data-uid="${esc(u.uid)}">${esc(T('admSuspend'))}</button>`}</div></div>`
    +counts(T('admListingsBy'),admUserDetail.listings)
    +counts(T('admResBy'),admUserDetail.reservations)
    +counts(T('admPayBy'),admUserDetail.payments)
    +counts(T('admRepBy'),admUserDetail.reports);
  }
  const rows=(d.results||[]).map(u=>`<button class="mrow" data-admuser="${esc(u.uid)}" style="width:100%;text-align:start;background:none;border:0;border-radius:0;border-bottom:1px solid var(--line)"><div class="av">👤</div><div style="flex:1"><b><bdi dir="ltr">@${esc(u.username||u.uid)}</bdi></b><small>${esc(u.role)}${u.company_name?' · '+esc(u.company_name):''}${u.suspended?' · '+esc(T('admSuspendedOn')):''}</small></div></button>`).join('');
  const note=q.length<3?`<p class="note">${esc(T('admUserMin'))}</p>`:(rows||`<p class="note">${esc(T('admUserNone'))}</p>`);
  return head+note;
 },
 money(d){
  const rows=(d.payments||[]).map(p=>{
   // The address is what the owner copies into Pi's own wallet app to send the Pi back, so it is isolated in its own
   // LTR run (bdi) even on an Arabic page, and it has a copy button: retyping 56 characters is how a refund goes to
   // the wrong account. The note and the optional txid live on the row they belong to.
   const stuck=p.stuck?`<span class="chip2">${esc(T('admStuck'))}</span> `:'';
   const addr=p.payer_address?`<div class="loc"><bdi dir="ltr">${esc(p.payer_address)}</bdi> <button class="ib" data-aact="copyaddr" data-addr="${esc(p.payer_address)}" aria-label="${esc(T('admCopy'))}" title="${esc(T('admCopy'))}">⧉</button></div>`:'';
   return `<div class="mrow rrow"><div class="av">π</div><div style="flex:1"><b>${esc(p.kind)} · ${esc(String(p.amount))} π</b><small>${stuck}${esc(p.status)} · ${esc(day(p.created_at))} · <bdi dir="ltr">@${esc(p.payer||p.uid||'')}</bdi></small>${p.listing_title?`<div class="loc">${esc(p.listing_title)}</div>`:''}${addr}<div class="loc">${esc(p.refund_note||p.note||'')}</div><input class="rnote" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"><input class="txi" maxlength="64" dir="ltr" placeholder="${esc(T('admTxidPh'))}" aria-label="${esc(T('admTxid'))}"></div><div class="acts">${p.status==='unapplied'?`<button class="pri" data-aact="retry" data-pid="${esc(p.pi_payment_id)}">${esc(T('admRetry'))}</button>`:''}${p.payer_address?`<button class="pri" data-aact="a2u" data-pid="${esc(p.pi_payment_id)}">${esc(T('admA2U'))}</button>`:''}<button class="pri" data-aact="refunded" data-pid="${esc(p.pi_payment_id)}">${esc(T('admRefunded'))}</button></div></div>`;
  }).join('');
  const mig=d.migrated===false?`<p class="note">${esc(T('admNoMig'))}</p>`:'';
  return `<h3 class="serif" style="font-size:24px;margin:0 0 12px">${esc(T('admPayments'))}</h3>`+mig+(rows||`<p class="note">${esc(T('admNoPayments'))}</p>`);
 },
 audit(d){
  // Read only: there is no edit and no delete here, and the table itself refuses both. Each row says who did what to
  // whom, when, and why - the target is a person or a listing when it can be resolved, never a bare id.
  const rows=(d.rows||[]).map(r=>`<div class="mrow"><div class="av">🕘</div><div style="flex:1"><b>${esc(T('admAct_'+String(r.action).replace(/-/g,'_'))||r.action)}</b><small><bdi dir="ltr">@${esc(r.admin)}</bdi> · ${esc(day(r.created_at))}${r.target_label?' · '+esc(r.target_label):''}</small>${r.note?`<div class="loc">${esc(r.note)}</div>`:''}</div></div>`).join('');
  const filters=`<div class="addteam" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input id="admAuditAction" class="rnote" maxlength="60" value="${esc(admAuditAction)}" placeholder="${esc(T('admAuditAction'))}" aria-label="${esc(T('admAuditAction'))}"><input id="admAuditTarget" class="rnote" maxlength="80" value="${esc(admAuditTarget)}" placeholder="${esc(T('admAuditTarget'))}" aria-label="${esc(T('admAuditTarget'))}"><button class="ncb" data-aact="audit-filter" style="margin:0">${esc(T('admSearch'))}</button></div>`;
  return `<h3 class="serif" style="font-size:24px;margin:0 0 12px">${esc(T('admTab_audit'))}</h3>`+filters+(rows||`<p class="note">${esc(T('admAuditNone'))}</p>`)
   +(d.next?`<button class="ncb" data-aact="audit-more" data-cursor="${esc(d.next)}">${esc(T('admAuditMore'))}</button>`:'');
 },
 companies(d){
  const rows=(d.companies||[]).map(c=>{
   const st=c.verified?`${esc(T('admVerified'))}${c.verified_at?' \u00b7 '+esc(day(c.verified_at)):''}`:esc(T('admNot'));
   // The note is asked for inside the confirmation step, so a decision cannot be taken without a reason beside it.
   if(admPending&&admPending.uid===c.uid)return `<div class="mrow rrow"><div class="av">🏢</div><div style="flex:1"><b>${esc(c.name||c.username)}</b><small><bdi dir="ltr">@${esc(c.username)}</bdi> \u00b7 ${st}</small><div class="addteam"><input class="rnote" maxlength="500" placeholder="${esc(T('admNotePh'))}" aria-label="${esc(T('admNotePh'))}"></div></div><div class="acts"><button class="pri" data-aact="go" data-uid="${esc(c.uid)}">${esc(T('admConfirm'))}</button><button data-aact="no">${esc(T('admCancel'))}</button></div></div>`;
   const acts=c.verified?`<button data-aact="unverify" data-uid="${esc(c.uid)}">${esc(T('admUnverify'))}</button>`
    :`<button class="pri" data-aact="verify" data-uid="${esc(c.uid)}">${esc(T('admVerify'))}</button>`;
   return `<div class="mrow"><div class="av">🏢</div><div style="flex:1"><b>${esc(c.name||c.username)}</b><small><bdi dir="ltr">@${esc(c.username)}</bdi> \u00b7 ${st}</small></div><div class="acts">${acts}</div></div>`;
  }).join('');
  const mig=d.migrated===false?`<p class="note">${esc(T('admNoMig'))}</p>`:'';
  return `<h3 class="serif" style="font-size:24px;margin:0 0 8px">${esc(T('admTitle'))}</h3><p class="note" style="margin:0 0 14px">${esc(T('admSub'))}</p>`+mig+(rows||`<p class="note">${esc(T('admNone'))}</p>`);
 },
 funnel(d){
  const rows=((d&&d.days)||[]).slice().reverse().map(dd=>`<div class="mrow"><div class="av">${esc(String(dd).slice(5))}</div><div style="flex:1"><b>${esc(dd)}</b><small dir="${lang==='ar'?'rtl':'ltr'}">${((d.names||[]).map(n=>{const c='<bdi>'+esc(String(((d.counts||{})[dd]||{})[n]||0))+'</bdi>',lab=esc(T('ev_'+n)||n);return '<span class="fpair">'+(lang==='ar'?c+lab:lab+c)+'</span>'}).join(' · '))}</small></div></div>`).join('');
  return `<h3 class="serif" style="font-size:24px;margin:0 0 12px">${esc(T('admFunnel'))}</h3>`+(rows||`<p class="note">${esc(T('admNothing'))}</p>`);
 }
};

/* Every button in the console, in one delegated handler. A decision needs its reason from its own row, and the
   destructive ones are two-step: the first press asks, the second acts, so a mis-tap on a phone changes nothing. */
function admBind(){
 const el=$('adm');if(!el)return;
 el.onclick=async e=>{
  if(e.target.closest('#admBack'))return admBack();
  const person=e.target.closest('[data-admuser]');
  if(person){
   try{admUserDetail=await api('/api/my?what=admin-users&uid='+encodeURIComponent(person.dataset.admuser));await admRefresh()}catch(err){toast(err.message||T('err'))}
   return;
  }
  const tabBtn=e.target.closest('[data-admtab]');
  const ackBtn=e.target.closest&&e.target.closest('[data-act="ackIncident"]');
  if(ackBtn){
   e.preventDefault();
   const body={kind:ackBtn.dataset.kind,subject:ackBtn.dataset.subject};
   try{await api('/api/my',{method:'POST',body:{action:'admin-incident-ack',...body}});admData[admTab]=undefined;await admRefresh();toast(T('admDone'))}catch(err){toast(err.message||T('err'))}
   return;
  }
  if(tabBtn){const t=tabBtn.dataset.admtab;if(t===admTab)return;admTab=t;admPending=null;el.innerHTML=admShell(t);return renderAdm(t)}
  const act=e.target.closest('[data-aact]');if(!act)return;
  const a=act.dataset.aact;
  if(a==='copyaddr'){
   // A refund address is copied, never retyped. The button says so in both languages, and a browser that refuses
   // the clipboard is told apart from a copy that worked.
   try{await navigator.clipboard.writeText(act.dataset.addr||'');act.textContent='✓';toast(T('admCopyOk'))}catch(err){toast(T('err'))}
   return;
  }
  if(a==='open'){location.hash='#p'+act.dataset.lid;return}   // in the app, never a new tab or another site
  if(a==='audit-filter'){
   const ai=$('admAuditAction'),ti=$('admAuditTarget');
   admAuditAction=((ai&&ai.value)||'').trim();admAuditTarget=((ti&&ti.value)||'').trim();
   try{admData.audit=await api('/api/my?what=admin-audit'+auditQuery());await admRefresh()}catch(err){toast(err.message||T('err'))}
   return;
  }
  if(a==='audit-more'){
   // the cursor is opaque: the page hands back exactly what the server gave it, and never builds one
   try{
    const next=await api('/api/my?what=admin-audit'+auditQuery(act.dataset.cursor));
    admData.audit={rows:[...(admData.audit.rows||[]),...(next.rows||[])],next:next.next};
    await admRefresh();
   }catch(err){toast(err.message||T('err'))}
   return;
  }
  if(a==='user-search'){
   const i=$('admUserQ');admUserQ=((i&&i.value)||'').trim();admUserDetail=null;
   try{admData.users=await api('/api/my?what=admin-users&q='+encodeURIComponent(admUserQ));await admRefresh()}catch(err){toast(err.message||T('err'))}
   return;
  }
  if(a==='suspend'||a==='unsuspend'){
   const why=admNoteOf(act);
   if(why.length<5)return toast(T('admNoteNeed'));
   if(act.dataset.armed!=='1'){
    act.dataset.armed='1';act.textContent=T('admAsk');
    setTimeout(()=>{if(act.isConnected){act.dataset.armed='';act.textContent=a==='suspend'?T('admSuspend'):T('admUnsuspend')}},6000);
    return;
   }
   try{
    await api('/api/my',{method:'POST',body:{action:a==='suspend'?'admin-user-suspend':'admin-user-unsuspend',uid:act.dataset.uid,note:why}});
    admUserDetail=await api('/api/my?what=admin-users&uid='+encodeURIComponent(act.dataset.uid));
    admData.users=await api('/api/my?what=admin-users&q='+encodeURIComponent(admUserQ));
    await admRefresh();toast(T('admDone'))
   }catch(err){toast(err.message||T('err'))}
   return;
  }
  if(a==='no'){admPending=null;return admRefresh()}
  if(a==='verify'||a==='unverify'){admPending={uid:act.dataset.uid,act:a};return admRefresh()}
  if(a==='go'){
   if(!admPending)return;
   const why=admNoteOf(act);
   if(why.length<5)return toast(T('admNoteNeed'));
   try{
    await api('/api/my',{method:'POST',body:{action:admPending.act==='verify'?'admin-company-verify':'admin-company-unverify',uid:admPending.uid,note:why}});
    admPending=null;admData.companies=undefined;await admRefresh();toast(T('admDone'))
   }catch(err){toast(err.message||T('err'))}
   return;
  }
  // Publishing without the fee is a decision with a reason and two taps, like the ones below it.
  if(a==='publish'){
   const why=admNoteOf(act);
   if(why.length<5)return toast(T('admNoteNeed'));
   if(act.dataset.armed!=='1'){act.dataset.armed='1';act.textContent=T('admAsk');setTimeout(()=>{if(act.isConnected){act.dataset.armed='';act.textContent=T('admPublish')}},6000);return}
   try{await api('/api/my',{method:'POST',body:{action:'admin-listing-publish',id:act.dataset.lid,note:why}});admData[admTab]=undefined;await admRefresh();toast(T('admDone'))}catch(err){toast(err.message||T('err'))}
   return;
  }
  if(a==='review'||a==='restore'||a==='ldelete'||a==='refunded'||a==='retry'||a==='a2u'){
   const why=admNoteOf(act);
   if(why.length<5)return toast(a==='review'?T('admClearNeed'):T('admNoteNeed'));
   if(act.dataset.armed!=='1'){
    act.dataset.armed='1';act.textContent=T('admAsk');
    setTimeout(()=>{if(act.isConnected){act.dataset.armed='';act.textContent=a==='review'?T('admClear'):a==='restore'?T('admRestore'):a==='ldelete'?T('admDelete'):a==='retry'?T('admRetry'):a==='a2u'?T('admA2U'):T('admRefunded')}},6000);
    return;
   }
   const lid=act.dataset.lid,pid=act.dataset.pid,row=admRow(act);
   const txi=a==='refunded'&&row?row.querySelector('.txi'):null,tx=((txi&&txi.value)||'').trim();
   const body=a==='restore'?{action:'admin-listing-restore',id:lid,note:why}
    :a==='ldelete'?{action:'admin-listing-delete',id:lid,note:why}
    :a==='review'?{action:'admin-review-clear',id:lid,note:why}
    :a==='retry'?{action:'admin-payment-retry',pi_payment_id:pid,note:why}
    :a==='a2u'?{action:'admin-payment-refund-a2u',pi_payment_id:pid,note:why}
    :{action:'admin-payment-refunded',pi_payment_id:pid,note:why,...(tx?{refund_txid:tx}:{})};
   try{await api('/api/my',{method:'POST',body});admData[admTab]=undefined;await admRefresh();toast(T('admDone'))}catch(err){toast(err.message||T('err'))}
  }
 };
}

// One guard for the writes a suspended account may not make. The server refuses them anyway - this only stops the
// person from filling in a form that will be refused, and says why in the page's own language.
// The console's own click handler, bound when this file loads (it used to be bound by index.html).
admBind();

// What index.html calls once this file has loaded.
window.__admOpen = openAdmin;
window.__admClose = closeAdm;
})();
