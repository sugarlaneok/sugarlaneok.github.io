/* The custom order form on /book/. app.js calls SLOrderForm.open() and hands it the back office address.
   Requests go to receiveSiteForm_ in apps-script/Custom.gs, which reads the same labels the Tally form used. */
(function(){
'use strict';
/* =====================================================================
   THE FORM IS THIS LIST. To add a question, add one line.
   ask   what the customer reads         send  the name Laney's system looks for (don't change these)
   type  text email tel date long seg one many select photos check
   req   must be answered                when  only shows if this is true
   sec   starts a new white box with this title (the questions after it go in the same box)
   card  which group inside that box     wide  always takes the full row
   cols  buttons per row on a phone      show  shorter button text: [name, small line]
   split [how many come first, heading for the rest]
   ===================================================================== */
const has = x => (val('items')||[]).includes(x);
const cakey = () => has('Custom cake')||has('Wedding cake');
const popDozens = () => { const v=val('popsQty'); return !v?0:/^More/.test(v)?13:+v; };
const popMax = () => Math.max(1,Math.min(6,Math.floor(popDozens()/2)));   // 2 dozen per flavor
const upTo = (from,to) => [...Array(to-from+1)].map((_,i)=>String(i+from)).concat(`More than ${to} (let's talk)`);
const WALMART = '<a href="https://maps.apple/p/CvwBp5KZyTdTFZ" target="_blank" rel="noopener">Walmart Neighborhood Market, 3571 W Rock Creek Rd, Norman</a>';

const REAL = [
 {id:'name', sec:'Your info', ask:'Your name', type:'text', req:1, ph:'First and last name', auto:'name'},
 {id:'email', ask:'Email', type:'email', req:1, ph:'you@email.com', auto:'email'},
 {id:'phone', ask:'Phone number', type:'tel', req:1, ph:'(405) 555-0123', auto:'tel'},
 {id:'reach', ask:'Best way to reach you?', type:'seg', req:1, opts:['Text','Call','Email']},
 {id:'items', sec:'Your order', ask:'What would you like?', note:'pick all that apply', type:'many', req:1, wide:1,
   hint:()=>FROM[came].item&&val('items').length<2?'Need more than one thing? Tap everything you’d like.':'',
   opts:['Decorated sugar cookies','Custom cake','Cake pops','Wedding cake','Cupcakes','Cookie cake','Something else']},

 {id:'cookiesQty', card:'Order details', ask:'Cookies: how many dozen?', send:'Decorated cookies: how many dozen?', type:'select', req:1, when:()=>has('Decorated sugar cookies'), opts:upTo(1,10)},
 {id:'cupcakesQty', card:'Order details', ask:'Cupcakes: how many dozen?', type:'select', req:1, when:()=>has('Cupcakes'), opts:upTo(1,10)},
 {id:'guests', card:'Order details', ask:'Wedding cake: guest count?', send:'Wedding cake: about how many guests?', type:'select', req:1, when:()=>has('Wedding cake'), opts:['Under 50 guests','50–100 guests','100–150 guests','150+ guests']},
 {id:'popsQty', card:'Order details', ask:'Cake pops: how many dozen?', send:'Cake pops: how many dozen? (2 dozen minimum per flavor)', type:'select', req:1, when:()=>has('Cake pops'), opts:upTo(2,12), hint:'2 dozen minimum per flavor'},
 {id:'popsFlavor', card:'Order details', ask:'Cake pop flavors', type:'many', req:1, wide:1, cols:3, when:()=>has('Cake pops')&&popDozens()>0, max:popMax,
   note:()=>popMax()===1?'pick 1':'pick up to '+popMax(), opts:['Vanilla','Chocolate','Funfetti','Red velvet','Snickerdoodle','Strawberry','Lemon']},

 {id:'size', card:'Cake details', ask:'Cake size and shape', type:'one', req:1, wide:1, when:()=>has('Custom cake'), cols:3,
   show:[['6" round','from $60'],['8" round','from $75'],['8" heart','from $80'],['8" star','from $80'],['Two-tier 8"+6"','from $150'],['Sheet cake','quoted by size']],
   opts:['6" round – from $60','8" round – from $75','8" heart – from $80','8" star – from $80','Two-tier, 8" + 6" – from $150','Sheet cake – quoted by size']},
 {id:'flavor', card:'Cake details', ask:'Cake flavor', type:'one', req:1, wide:1, when:()=>cakey()||has('Cupcakes'), cols:3,
   split:[6,'Specialty flavors, +$10'], show:[,,,,,,['Cookies & cream'],['Carrot cake'],['German chocolate'],['Italian cream']],
   hint:'German chocolate comes with coconut pecan filling.',
   opts:['Vanilla','Chocolate','Funfetti','Lemon','Red velvet','Strawberry','Cookies & cream (specialty, +$10)','Carrot cake (specialty, +$10)','German chocolate with coconut pecan filling (specialty, +$10)','Italian cream (specialty, +$10)']},
 {id:'butter', card:'Cake details', ask:'Buttercream flavor', send:'Buttercream flavor (all cakes use Swiss meringue buttercream)', type:'one', req:1, wide:1, when:()=>cakey()||has('Cupcakes'),
   cols:2, show:[['Vanilla'],['Chocolate'],['Cream cheese'],['Lemon']],
   hint:'All are Swiss meringue buttercream, white or colored. Chocolate only comes in chocolate color.', opts:['Vanilla (colored or white)','Chocolate (chocolate color only)','Cream cheese (colored or white)','Lemon (colored or white)']},
 {id:'pudding', card:'Cake details', ask:'Whipped pudding filling?', cols:2, show:[['No','matching buttercream'],['Yes','+$5']], send:'Add a whipped pudding filling? (+$5)', type:'one', req:1, wide:1, when:cakey,
   opts:['No, filled with buttercream that matches your icing','Yes, add a pudding filling']},
 {id:'puddingFlavor', card:'Cake details', ask:'Pudding flavor', type:'one', req:1, wide:1, when:()=>cakey()&&/^Yes/.test(val('pudding')||''),
   cols:3, opts:['Vanilla','Chocolate','Strawberry','Lemon','Cream cheese','Peanut butter','Cookies and cream']},

 {id:'date', sec:'Date and pickup', ask:'When do you need your order?', type:'date', req:1, warn:dateWarning},
 {id:'pickup', ask:'Pickup or delivery?', type:'seg', req:1, opts:['Pickup','Delivery'],
   sendAs:{Pickup:'Pickup (Walmart Neighborhood Market, Norman)',Delivery:"Delivery (fee added at Sugar Lane's discretion)"},
   hint:()=>val('pickup')==='Delivery'?'A delivery fee may be added at Sugar Lane’s discretion.':'Pickup is at the '+WALMART+'.'},
 {id:'theme', sec:'Design', ask:'Theme and colors', type:'long', req:1, ph:'e.g. pink and gold, butterflies'},
 {id:'words', ask:'Names, ages or words to include', type:'long', ph:'e.g. Happy 5th Birthday, Emma'},
 {id:'photos', ask:'Inspiration photos', note:'up to 8', type:'photos'},
 {id:'notes', ask:'Anything else we should know?', type:'long', ph:'Servings, allergies, questions…'},
 {id:'heard', sec:'Almost done', ask:'How did you hear about us?', type:'select', req:1, other:'Where did you find us?', opts:['Instagram','Facebook','Google','Friend or family','Pop-up event',"I've ordered before",'Other']},
 {id:'loop', ask:'Stay in the loop', type:'check', text:'Email me when seasonal presales open, plus occasional specials and deals. Unsubscribe anytime.'},
];

/* The "Want to add anything?" box above the send button: cake pops and cakes only.
   ask = the questions that open right there when they tap Add.  not = don't offer it to people already getting one of these.
   above = if they already picked one of these, that question stays in its normal box (it's shared). */
const ADD = {
 'Cake pops':{price:'from $25 a dozen, 2 dozen minimum',img:'tile-pops-sm.webp',ask:['popsQty','popsFlavor']},
 'Custom cake':{price:'from $60',img:'tile-cake-heart-sm.webp',ask:['size','flavor','butter','pudding','puddingFlavor'],not:['Wedding cake','Cookie cake'],
   above:{flavor:['Cupcakes','Wedding cake'],butter:['Cupcakes','Wedding cake'],pudding:['Wedding cake'],puddingFlavor:['Wedding cake']}},
};

/* The same ?for= links the site uses today: which page they came from, and what gets ticked for them. */
const FROM = {
 '':{name:'Order form link (no page)'}, cookies:{name:'Decorated Cookies page',from:'cookies',item:'Decorated sugar cookies'},
 cake:{name:'Cakes page',from:'cakes',item:'Custom cake'}, vintage:{name:'Vintage cakes page',from:'vintage-cakes',item:'Custom cake'}, cakepops:{name:'Cake Pops page',from:'cake-pops',item:'Cake pops'},
 cupcakes:{name:'Cupcakes page',from:'cupcakes',item:'Cupcakes'}, wedding:{name:'Wedding cakes page',from:'wedding-cakes',item:'Wedding cake'},
 weddingcookies:{name:'Wedding cookies page',from:'weddings',item:'Decorated sugar cookies'},
 graduation:{name:'Graduation page',from:'graduation',item:'Decorated sugar cookies'}, business:{name:'Business gifts page',from:'business',item:'Decorated sugar cookies'},
 shower:{name:'Showers page',from:'showers'},
};

let root, opt = {}, fields = REAL, photos = [], came = '', booked = [], added = [], reqId, sending = false;
const $ = (s,r=root)=>r.querySelector(s), $$=(s,r=root)=>[...r.querySelectorAll(s)];
const esc = t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const call = v=>typeof v==='function'?v():v;
const box = id=>$(`[data-id="${id}"]`);
const visible = f=>!f.when||!!f.when();
const MAX = {text:120,email:120,tel:30,long:2000};

function val(id){
 const f=fields.find(x=>x.id===id), b=box(id); if(!f||!b) return '';
 if(f.type==='many') return $$('input:checked',b).map(i=>i.value);
 if(f.type==='seg'||f.type==='one') return ($('input:checked',b)||{}).value||'';
 if(f.type==='check') return $('input',b).checked;
 if(f.type==='photos') return photos;
 return $('.in',b).value.trim();
}

function control(f){
 const n=`name="${f.id}" id="i-${f.id}" aria-describedby="e-${f.id}"${f.req?' aria-required="true"':''}${MAX[f.type]?` maxlength="${MAX[f.type]}"`:''}`, picks=(t)=>`<div class="pick ${f.cols?'c'+f.cols:''}">${f.opts.map((o,k)=>{
   const short=(f.show||[])[k], head=f.split&&f.split[0]===k?`<b class="more">${esc(f.split[1])}</b>`:'', odd=f.split&&k>=f.split[0]?' class="half"':'';
   const m=o.match(/^(.*?)(\s\(specialty, (\+\$\d+)\)|\s–\s.*|\s\((?:colored|chocolate).*\))$/);
   const show=short?esc(short[0])+(short[1]?' <em>'+esc(short[1])+'</em>':''):m?esc(m[1])+' <em>'+esc(m[3]||m[2].replace(/^\s–\s|^\s\(|\)$/g,''))+'</em>':esc(o);
   return head+`<label${odd}><input type="${t}" name="${f.id}" value="${esc(o)}"><span>${show}</span></label>`}).join('')}</div>`;
 switch(f.type){
  case 'many': return picks('checkbox');
  case 'seg': case 'one': return picks('radio');
  case 'long': return `<textarea class="in" ${n} rows="1" placeholder="${esc(f.ph||'')}"></textarea>`;
  case 'select': return `<select class="in" ${n}><option value="">Choose one</option>${f.opts.map(o=>`<option>${esc(o)}</option>`).join('')}</select>`+
    (f.other?`<input class="in other" type="text" id="i-${f.id}-other" maxlength="100" aria-label="${esc(f.other)}" placeholder="${esc(f.other)}" hidden>`:'');
  case 'photos': return `<div class="drop">＋ Add photos<input type="file" ${n} multiple accept="image/*,.heic,.heif,.pdf"></div><div class="thumbs"></div>`;
  case 'check': return `<label class="opt"><input type="checkbox" ${n}>${esc(f.text)}</label>`;
  default: return `<input class="in" type="${f.type}" ${n} placeholder="${esc(f.ph||'')}" ${f.auto?`autocomplete="${f.auto}"`:''} ${f.type==='date'?`min="${iso(new Date())}"`:''}>`;
 }
}
function fieldHtml(f){
 const group=['many','seg','one'].includes(f.type), t=group?'fieldset':'div';
 const label=f.type==='check'?'':`<${group?'legend':'label'} class="q" ${group?'':`for="i-${f.id}"`}>${f.card?'<b class="num" aria-hidden="true"></b>':''}${esc(f.ask)}${f.req?' <i title="Required">*</i>':''} <small data-note></small></${group?'legend':'label'}>`;
 return `<${t} class="f ${f.type==='seg'?'yn':''}" data-id="${f.id}">${label}${control(f)}<div class="hint" hidden></div><div class="warn" hidden></div><div class="msg" id="e-${f.id}" role="alert" hidden></div></${t}>`;
}

function render(){
 added=[];
 const top=`<details class="prices"><summary>See starting prices</summary><div class="pcols">
  <div><img loading="lazy" src="/images/form-cookies.webp" alt="Decorated sugar cookies"><b>Decorated sugar cookies</b><ul><li>Per dozen, 1 dozen minimum</li><li>Standard (a few colors, lettering or simple shapes): from $65</li><li>Detailed (hand-painting, many colors or custom shapes): from $85</li></ul></div>
  <div><img loading="lazy" src="/images/form-cakes.webp" alt="Custom cakes"><b>Custom cakes</b><ul><li>6" round: from $60</li><li>8" round: from $75</li><li>Heart or star: from $80</li><li>Two-tier (8" + 6"): from $150</li><li>Whipped pudding filling: +$5</li><li>Wedding cakes and cookie cakes: quoted by design</li></ul></div>
  <div><img loading="lazy" src="/images/form-pops.webp" alt="Cake pops"><b>Cake pops and cupcakes</b><ul><li>Cake pops: from $25 per dozen (2 dozen minimum per flavor)</li><li>Cupcakes: from $35 per dozen</li></ul></div>
  </div><p class="hint">Your final quote depends on the design.</p></details>`;
 let html='', open='';
 fields.forEach(f=>{
  if((f.card||'')!==open){ if(open) html+='</div></div>'; if(f.card) html+=`<div class="card" data-card="${esc(f.card)}"><h3>${esc(f.card)} <span class="prog" aria-live="polite"></span></h3><div class="grid">`; open=f.card||''; }
  if(f.sec) html+=`${html?'</div></section>':''}<section class="sec"><h2>${esc(f.sec)}</h2><div class="grid">`;
  html+=fieldHtml(f);
 });
 html+=(open?'</div></div>':'')+'</div></section>';
 root.innerHTML=`${top}<form novalidate>${html}<section class="sec card add" hidden><h2>Want to add anything? <span class="prog" aria-live="polite"></span></h2><p class="lead">Made to match and ready at the same time. It all goes on one quote.</p><div class="offers"></div><div class="grid"></div></section><div class="end"><div class="hp" aria-hidden="true"><input type="text" name="sl_extra" tabindex="-1" autocomplete="off"></div><p class="sum" role="alert" hidden></p><div class="fail" role="alert" hidden></div><button class="send" type="submit">Send my request</button><p class="fine"><b>Free to send.</b> No payment until you approve your quote. <span><a href="/terms/" target="_blank" rel="noopener">Refunds and terms</a> &middot; <a href="/privacy/" target="_blank" rel="noopener">Privacy policy</a></span></p></div></form>`;
 if(FROM[came].item) $$('input',box('items')).find(i=>i.value===FROM[came].item).checked=true;
 $('form').addEventListener('input',changed); $('form').addEventListener('change',changed);
 $('form').addEventListener('submit',submit);
 $('form').addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.matches('input:not([type=checkbox]):not([type=radio])')) e.preventDefault(); }); // Enter in a box shouldn't send a half-filled form
 $('.offers').addEventListener('click',e=>{ const b=e.target.closest('[data-add]'); if(!b) return; const n=b.dataset.add, on=!has(n);
  $$('input',box('items')).find(i=>i.value===n).checked=on; added=added.filter(x=>x!==n).concat(on?n:[]); changed({target:box('items')}); });
 wirePhotos(); restore(); update();
}

/* Show the right questions, keep the limits, and pair the half-width boxes so there is never a hole. */
function grow(x){ x.style.height='auto'; x.style.height=Math.max(48,x.scrollHeight)+'px'; }
function offers(){
 added=added.filter(has);
 const list=Object.keys(ADD).filter(n=>added.includes(n)||!has(n)&&!(ADD[n].not||[]).some(has));
 $('.add').hidden=!val('items').length||!list.length;
 const o=$('.offers'), key=list.map(n=>n+added.includes(n)).join();
 if(o.dataset.key!==key){ const at=o.contains(document.activeElement)&&document.activeElement.dataset.add; o.dataset.key=key;
  o.innerHTML=list.map(n=>{ const on=added.includes(n); return `<div class="offer${on?' on':''}"><img src="/images/${ADD[n].img}" alt="" loading="lazy"><div><b>${esc(n)}</b><span>${esc(ADD[n].price)}</span></div><button type="button" data-add="${esc(n)}" aria-pressed="${on}" aria-label="Add ${esc(n.toLowerCase())}">${on?'Added ✓':'+ Add'}</button></div>`; }).join('');
  if(at){ const b=$(`[data-add="${at}"]`,o); if(b) b.focus({preventScroll:true}); } }
 // Something added here gets its questions here too; everything else stays in its own box.
 const here=id=>added.some(n=>ADD[n].ask.includes(id)&&!((ADD[n].above||{})[id]||[]).some(has));
 const cards=fields.filter(f=>f.card), home=f=>$(here(f.id)?'.add .grid':`[data-card="${f.card}"] .grid`);
 if(cards.some(f=>box(f.id).parentNode!==home(f))) cards.forEach(f=>home(f).append(box(f.id)));
}
function update(){
 offers();
 fields.forEach(f=>{
  const b=box(f.id), on=visible(f); b.hidden=!on; if(!on) return;
  if(f.max){ const m=f.max(), all=$$('input',b); all.filter(i=>i.checked).slice(m).forEach(i=>i.checked=false);
   const full=all.filter(i=>i.checked).length>=m; all.forEach(i=>i.disabled=full&&!i.checked&&m>1); }
  const note=$('[data-note]',b); if(note) note.textContent=f.note?'('+call(f.note)+')':'';
  const h=$('.hint',b), hv=call(f.hint); h.hidden=!hv; if(hv&&h.innerHTML!==hv) h.innerHTML=hv;
  const w=$('.warn',b), wv=f.warn?f.warn():''; w.hidden=!wv; w.textContent=wv||'';
  if(f.other){ $('.other',b).hidden=val(f.id)!=='Other'; }
 });
 $$('.card').forEach(c=>{
  const on=$$('.f',c).filter(x=>!x.hidden), ok=on.filter((x,i)=>{ const d=!problem(fields.find(f=>f.id===x.dataset.id));
   x.classList.toggle('ok',d); const n=$('.num',x), s=d?'✓':String(i+1); if(n.textContent!==s) n.textContent=s; return d; }).length;
  const p=$('.prog',c); if(c.matches('.add')) p.hidden=!on.length; else c.hidden=!on.length;
  const s=ok===on.length?'All answered ✓':`${ok} of ${on.length} answered`;
  p.classList.toggle('all',ok===on.length); if(p.textContent!==s) p.textContent=s; });
 $$('.grid').forEach(g=>{
  let left=null;
  [...g.children].forEach(c=>{ if(c.hidden) return; const f=fields.find(x=>x.id===c.dataset.id);
   if(!f||f.wide){ if(left) left.classList.add('full'); left=null; if(f) c.classList.add('full'); return; }
   c.classList.remove('full'); left=left?null:c; });
  if(left) left.classList.add('full');
 });
}
function changed(e){
 if(e.target.tagName==='TEXTAREA') grow(e.target);
 const b=e.target.closest('[data-id]'); if(!b) return; const f=fields.find(x=>x.id===b.dataset.id);
 if(f.max&&f.max()===1&&e.target.checked) $$('input',b).forEach(i=>{if(i!==e.target)i.checked=false});  // one flavor: act like a single choice
 update(); if(b.classList.contains('err')) showErr(f,problem(f));
 if(!$('form .err')) $('.sum').hidden=true;
 remember();
}

const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function dateWarning(){
 const v=val('date'); if(!v) return ''; const days=Math.round((new Date(v+'T12:00')-new Date(iso(new Date())+'T12:00'))/864e5);
 if(days<0) return '';
 if(booked.includes(v)) return 'That week is currently full. You can still send this, and we’ll let you know if a spot opens up or suggest another date.';
 return days<14?'That’s less than 2 weeks away. You can still send this. If we can fit it in, your quote may include a rush fee.':'';
}
function problem(f){
 if(!visible(f)) return ''; const v=val(f.id), none=Array.isArray(v)?!v.length:!v;
 if(f.req&&none) return ({many:'Please pick at least one.',one:'Please pick one.',seg:'Please pick one.',select:'Please choose one.',date:'Please pick a date.'})[f.type]||'Please fill this in.';
 if(none) return '';
 if(f.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'That email doesn’t look right.';
 if(f.type==='tel'){ const d=v.replace(/\D/g,''); if(d.length<10||d.length>15) return 'Please enter a full phone number with area code.'; }
 if(f.type==='date'&&v<iso(new Date())) return 'That date has already passed.';
 return '';
}
function showErr(f,t){ const b=box(f.id); b.classList.toggle('err',!!t); const m=$('.msg',b); m.hidden=!t; m.textContent=t||'';
 $$('input,select,textarea',b).forEach(i=>{ if(t) i.setAttribute('aria-invalid','true'); else i.removeAttribute('aria-invalid'); }); }

/* ---------- keep what they typed if the phone reloads the page (this tab only; photos can't be kept) ---------- */
const KEEP='sugarlane-custom-form';
function newId(){ const a=new Uint8Array(12); crypto.getRandomValues(a); return Date.now().toString(36)+'-'+[...a].map(x=>x.toString(16).padStart(2,'0')).join(''); }
function remember(){ try{ const v={}; fields.forEach(f=>{ if(f.type!=='photos') v[f.id]=val(f.id); }); sessionStorage.setItem(KEEP,JSON.stringify({v,other:$('.other').value,added,came,id:reqId,tried})); }catch(e){} }
function restore(){
 let s; try{ s=JSON.parse(sessionStorage.getItem(KEEP)); }catch(e){} if(!s||!s.v) return;
 if(s.id){ reqId=s.id; tried=s.tried||''; }
 for(let pass=0;pass<2;pass++){ added=s.added||[]; fields.forEach(f=>{ const v=s.v[f.id], b=box(f.id); if(v===undefined||v===''||f.type==='photos') return;
  if(f.type==='many') $$('input',b).forEach(i=>{ i.checked=v.includes(i.value)||(s.came!==came&&i.checked); }); // same link: exactly what they had. A different product's link: keep that product ticked too
  else if(f.type==='seg'||f.type==='one') $$('input',b).forEach(i=>{ i.checked=i.value===v; });
  else if(f.type==='check') $('input',b).checked=!!v;
  else $('.in',b).value=v;
  if(pass) update(); }); }
 $('.other').value=s.other||'';
 $$('textarea').forEach(grow);
}

/* ---------- photos: shrunk on the phone before sending, so they go quickly ---------- */
const PHOTO_MAX=8, TOTAL_MAX=24e6, TYPES={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',heic:'image/heic',heif:'image/heif',pdf:'application/pdf'};
const typeOf=p=>Object.values(TYPES).includes(p.type)?p.type:TYPES[(p.name.split('.').pop()||'').toLowerCase()]||p.type;
const read=blob=>new Promise((ok,no)=>{ const r=new FileReader(); r.onload=()=>ok(String(r.result).split(',')[1]||''); r.onerror=()=>no(r.error); r.readAsDataURL(blob); });
function picture(file){ return new Promise((ok,no)=>{ const i=new Image(), u=URL.createObjectURL(file); i.onload=()=>{ URL.revokeObjectURL(u); i.naturalWidth?ok(i):no(); }; i.onerror=()=>{ URL.revokeObjectURL(u); no(); }; i.src=u; }); }
async function shrink(file){
 const type=typeOf(file);
 if(type!=='application/pdf'&&type!=='image/gif') try{
  const i=await picture(file), k=Math.min(1,2000/Math.max(i.naturalWidth,i.naturalHeight)), c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(i.naturalWidth*k)); c.height=Math.max(1,Math.round(i.naturalHeight*k));
  const x=c.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(i,0,0,c.width,c.height);
  const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.85));
  if(b&&b.size>500) return {type:'image/jpeg',size:b.size,data:await read(b)};
 }catch(e){ /* the browser can't open it (HEIC on some computers): send it as it is */ }
 if(!Object.values(TYPES).includes(type)) throw new Error('kind');
 if(file.size>10*1048576) throw new Error('big');
 return {type,size:file.size,data:await read(file)};
}
function wirePhotos(){
 const b=box('photos'), inp=$('input',b), drop=$('.drop',b), f=fields.find(x=>x.id==='photos');
 const draw=()=>{ $('.thumbs',b).innerHTML=photos.map((p,i)=>`<div class="${p.out?'':'busy'}">${p.url?`<img src="${p.url}" alt="${esc(p.name)}">`:`<span class="file">${esc((p.name.split('.').pop()||'file').slice(0,4).toUpperCase())}</span>`}<button type="button" data-rm="${i}" aria-label="Remove ${esc(p.name)}">×</button></div>`).join('');
  $$('.thumbs img',b).forEach((im,i)=>{ im.onerror=()=>{ const s=document.createElement('span'); s.className='file'; s.textContent='Photo'; im.replaceWith(s); }; }); };
 const add=list=>{ const said=new Set(), room=PHOTO_MAX-photos.length, files=[...list]; if(files.length>room) said.add(`You can add up to ${PHOTO_MAX} photos. Email any extras to sugarlaneok@gmail.com.`);
  const tell=()=>showErr(f,[...said].join(' ')); tell(); inp.value='';
  files.slice(0,Math.max(0,room)).forEach(file=>{
   const p={name:file.name||'photo',url:typeOf(file)==='application/pdf'?'':URL.createObjectURL(file),out:null}; photos.push(p);
   p.ready=shrink(file).then(o=>{ if(photos.reduce((n,x)=>n+(x.out?x.out.size:0),0)+o.size>TOTAL_MAX) throw new Error('total'); p.out=o; },e=>{ throw e; }).catch(e=>{
    if(photos.includes(p)) photos.splice(photos.indexOf(p),1);
    said.add(e.message==='big'?p.name+' is too big. Please send a smaller one.':e.message==='total'?'Those photos are too big to send together. Email the rest to sugarlaneok@gmail.com.':p.name+' isn’t a photo we can open. Please try a JPG or PNG.'); tell(); }).then(draw); });
  draw(); };
 inp.addEventListener('change',e=>{e.stopPropagation();add(inp.files)});
 ['dragover','dragleave','drop'].forEach(k=>drop.addEventListener(k,e=>{e.preventDefault();drop.classList.toggle('over',k==='dragover');if(k==='drop')add(e.dataTransfer.files)}));
 b.addEventListener('click',e=>{const i=e.target.dataset.rm;if(i!==undefined&&!sending){const p=photos.splice(+i,1)[0];if(p&&p.url)URL.revokeObjectURL(p.url);showErr(f,'');draw()}});
 draw();
}

/* ---------- sending ---------- */
let tried='';
function submit(e){
 e.preventDefault(); if(sending) return; let first=null,count=0;
 fields.forEach(f=>{ if(f.type==='photos') return; const p=problem(f);showErr(f,p);if(p){count++;first=first||f}});
 const s=$('.sum'); s.hidden=!count; s.textContent=count?`${count} ${count===1?'question still needs an answer':'questions still need an answer'}. ${count===1?'It’s':'They’re'} marked in red above.`:'';
 if(first){ box(first.id).scrollIntoView({block:'center',behavior:'smooth'}); const i=$('input,select,textarea',box(first.id)); if(i) i.focus({preventScroll:true}); return; }
 send();
}
async function post(body){
 const ctrl=new AbortController(), t=setTimeout(()=>ctrl.abort(),120000);
 try{ const r=await fetch(opt.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body,signal:ctrl.signal}); return await r.json(); } // text/plain: Apps Script can't answer a preflight
 finally{ clearTimeout(t); }
}
async function send(){
 const b=$('.send'), fail=$('.fail'), a=answers(), sig=JSON.stringify(a);
 if(tried&&tried!==sig) reqId=newId();   // they changed something after a failed try: that's a new request
 tried=sig; remember(); sending=true; fail.hidden=true; b.disabled=true; b.textContent=photos.length?'Sending your request and photos…':'Sending your request…';
 let res=null;
 try{
  await Promise.all(photos.map(p=>p.ready));
  const body=JSON.stringify({action:'customRequest',id:reqId,hp:$('[name=sl_extra]').value,fields:a,photos:photos.filter(p=>p.out).map(p=>({type:p.out.type,data:p.out.data}))});
  for(let i=0;i<2&&!(res&&(res.ok||res.say));i++){ // the same id is only saved once, so trying again is safe
   if(i) await new Promise(r=>setTimeout(r,1500));
   try{ res=await post(body); }catch(e){ res=null; if(e.name==='AbortError') break; }
  }
 }catch(e){ res=null; }
 sending=false;
 if(res&&res.ok){ sent(val('email')); return; }
 b.disabled=false; b.textContent='Try again';
 fail.hidden=false; fail.innerHTML=`<b>Your request didn’t send.</b>${esc(res&&res.say?res.error:navigator.onLine===false?'It looks like you’re offline. Everything you typed is still here, so try again once you’re back online.':'Everything you typed is still here. Please try again in a minute.'+(photos.length?' If it keeps happening, remove the photos and email them to us instead.':''))}${res&&res.say?'':' Or email us at <a href="mailto:sugarlaneok@gmail.com">sugarlaneok@gmail.com</a>.'}`;
 fail.scrollIntoView({block:'center',behavior:'smooth'});
}
function sent(email){
 try{ sessionStorage.removeItem(KEEP); }catch(e){}
 photos.forEach(p=>p.url&&URL.revokeObjectURL(p.url)); photos=[]; tried=''; reqId=newId();
 root.innerHTML=`<div class="sent" role="status"><h2 tabindex="-1">Thanks, we got your request!</h2><p>We’ll email you a quote within 48 hours. You can pay right from it, and your date is held once it’s paid.</p><p>A copy is on its way to <b>${esc(email)}</b>. If you don’t see it, check your spam folder or email us at sugarlaneok@gmail.com.</p></div>`;
 root.scrollIntoView({block:'start'}); $('h2').focus({preventScroll:true});
 if(opt.onSent) opt.onSent(added);
}

/* The answers in the same shape today's form sends them, so Laney's system needs no changes to read them. */
function answers(){
 const a=[];
 fields.filter(visible).forEach(f=>{
  let v=val(f.id); const label=f.send||f.ask;
  if(f.id==='popsFlavor') return v.forEach((x,i)=>a.push({label:'Cake pop flavor #'+(i+1)+(i?' (optional)':''),value:x}));
  if(f.type==='photos') return; if(Array.isArray(v)) v=v.join(', ');
  if(f.sendAs) v=f.sendAs[v]||v;
  if(f.type==='check') v=v?f.text:'';
  if(f.other&&v==='Other'){ a.push({label,value:'Other'}); v=$('.other',box(f.id)).value.trim(); }
  if(v) a.push({label,value:v});
 });
 if(added.length) a.push({label:'Added at the end of the form',value:added.join(', ')}); // goes in Laney's notes
 if(FROM[came].from) a.push({label:'from',value:FROM[came].from});
 return a;
}

window.SLOrderForm={
 /** el: where the form goes. o: { url, came: the ?for= value, booked: full days, onSent } */
 open(el,o){ root=el; opt=o; came=FROM[o.came]?o.came:''; booked=o.booked||[]; reqId=reqId||newId(); sending=false; render(); },
 booked(days){ booked=days||[]; if(root&&$('form')&&!sending) update(); }
};
})();
