const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Shows the real and volumetric weight side by side when the shipment is charged by volume.
const wt=s=>s.actualWeight!=null&&s.unit==='كجم'?esc('الوزن الفعلي '+s.actualWeight+' كجم · الوزن الحجمي '+s.weightValue+' كجم'):esc(s.weight);
const states=['وصلت إلى مخزن المنشأ','غادرت المخزن','وصلت إلى ليبيا','جاهزة للاستلام','تم التسليم'];
let state=null,setup=false;

async function api(path,method='GET',data){
 const r=await fetch('/api'+path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
 const result=await r.json();
 if(!r.ok){if(r.status===401&&path!=='/login'){state=null;$('workspace').hidden=true;$('auth').hidden=false;$('identity').textContent='مرحبًا بك';$('list').innerHTML='';if($('detail').open)$('detail').close()}throw Error(result.error||'تعذّر إكمال العملية.')}
 return result;
}

const countryTag=c=>{const f={'الصين':'cn','الإمارات':'ae','السعودية':'sa'}[c];return `<span class="cargo-tag"${f?` data-flag="${f}"`:''}>${esc(c)}</span>`};
const modeTag=(m,badge)=>{const w={'جوي':'air','بحري':'sea'}[m];return `<span class="${badge?'badge ':''}cargo-tag"${w?` data-way="${w}"`:''}>${esc(m)}</span>`};
Object.assign(window,{countryTag,modeTag});
function tripEta(rows){const d=[...new Set(rows.map(s=>s.date).filter(x=>/^[0-9-]{10}$/.test(x||"")))].sort();if(!d.length)d.push("لم يُحدد");return `<p class="trip-eta">الوصول المتوقع: <b>${d.length>1?`من <bdi dir="ltr">${esc(d[0])}</bdi> إلى <bdi dir="ltr">${esc(d.at(-1))}</bdi>`:`<bdi dir="ltr">${esc(d[0])}</bdi>`}</b></p>`}
function notice(message){$('notice').textContent=message}
function tab(name){['ship','ware','manage',...(window.SBOps?.tabs||[])].forEach(id=>{if(!$(id))return;$(id).hidden=id!==name;$(id+'-tab').classList.toggle('active',id===name)});window.SBOps?.opened(name)}
function filterShipments(){if(window.SBOps)return window.SBOps.filter(state);const q=$('search').value.trim().toUpperCase(),country=$('filter-country').value,mode=$('filter-mode').value;return state.shipments.filter(s=>s.id.includes(q)&&(!country||s.country===country)&&(!mode||s.mode===mode))}
const MAX_PHOTOS=5;
function photoCount(s){return Number.isInteger(s.photoCount)?s.photoCount:(s.hasPhoto?1:0)+(s.hasPhoto2?1:0)}
function photoUrl(s,n){return '/api/shipments/'+encodeURIComponent(s.id)+'/photo/'+n+'?v='+encodeURIComponent(s.updatedAt||'')}
function photo(s){const n=photoCount(s);if(!n)return '<p class="muted">لم تُضف صورة بعد</p>';return `<div class="shipment-photo count-${n}">${Array.from({length:n},(_,i)=>`<img src="${photoUrl(s,i+1)}" alt="صورة ${i+1} للشحنة ${esc(s.id)}" loading="lazy">`).join('')}</div>`}
function readPhoto(file){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type))return Promise.reject(Error('اختر صور JPG أو PNG أو WebP.'));
 if(file.size>5*1024*1024)return Promise.reject(Error('كل صورة لازم تكون أقل من 5 ميجابايت.'));
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('تعذّر قراءة الصورة.'));reader.readAsDataURL(file)});
}

function renderShipments(){
 const rows=filterShipments();
 if(state.user.role==='customer'){
  const groups=[];
  rows.forEach(s=>{let g=groups.find(x=>x.trip===s.trip&&x.country===s.country&&x.mode===s.mode);if(!g){g={trip:s.trip,country:s.country,mode:s.mode,rows:[]};groups.push(g)}g.rows.push(s)});
  $('list').innerHTML='';
  groups.forEach(g=>{
   const card=document.createElement('article');
   card.innerHTML=`<div class="row">${modeTag(g.mode,true)}${countryTag(g.country)}</div><h3>رحلة ${esc(g.trip)}</h3>${tripEta(g.rows)}<p class="muted">${g.rows.length} شحنة · اضغط لعرض الشحنات</p><button type="button" class="primary trip-open">عرض شحنات الرحلة</button>`;
   card.querySelector('.trip-open').onclick=()=>openCustomerTrip(g);$('list').appendChild(card);
  });
  if(!groups.length)$('list').innerHTML='<article>لا توجد رحلات أو شحنات تطابق الاختيار.</article>';
  return;
 }
 // Drawing every shipment at once froze the page, so admins see one card per trip and open one trip at a time.
 const trip=$('filter-trip')?.value||'',query=$('search').value.trim();
 if(!trip&&!query)return renderTripCards(rows);
 const view=JSON.stringify([trip,query,$('filter-country').value,$('filter-mode').value,$('filter-step')?.value]);
 if(view!==listView){listView=view;listLimit=LIST_PAGE}
 $('list').innerHTML='';
 if(trip){const bar=document.createElement('div');bar.className='trip-back';bar.innerHTML=`<button type="button">→ رجوع لكل الرحلات</button><h3>رحلة ${esc(JSON.parse(trip)[0])}</h3>`;bar.querySelector('button').onclick=()=>openTrip('');$('list').appendChild(bar)}
 rows.slice(0,listLimit).forEach(s=>{
  const card=document.createElement('article');
  card.innerHTML=`<div class="row"><span>${countryTag(s.country)} ← ليبيا · ${modeTag(s.mode)}</span><span class="badge">${esc(s.status)}</span></div><h3 dir="ltr" class="tracking-title">${esc(s.id)}</h3><p class="muted">الزبون: ${esc(s.customer)} · ${wt(s)} · التصنيف: ${esc(s.category||'عام')}</p>${photo(s)}<div class="progress"><span style="width:${s.step*25}%"></span></div><p>الرحلة: <b dir="ltr">${esc(s.trip)}</b> · الوصول المتوقع: ${esc(s.date)}</p><p><label>الحالة<select class="status">${states.map((x,i)=>`<option value="${i}" ${s.step===i?'selected':''}>${x}</option>`).join('')}</select></label></p><div class="shipment-actions"><button type="button" class="primary detail-button">تفاصيل الشحنة</button><button type="button" class="edit-button">تعديل</button><button type="button" class="danger delete-button">حذف الشحنة</button></div><div class="photo-uploads">${photoCount(s)<MAX_PHOTOS?`<label class="photo-upload">إضافة صور (${photoCount(s)}/${MAX_PHOTOS})<input class="photo-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="إضافة صور للشحنة"></label>`:`<span class="photo-upload photo-full">${MAX_PHOTOS}/${MAX_PHOTOS} صور</span>`}${photoCount(s)?'<button type="button" class="photo-manage">تغيير أو حذف صورة</button>':''}</div>`;
  card.querySelector('.detail-button').onclick=()=>details(s);
  card.querySelector('.edit-button').onclick=()=>openEditShipment(s);
  card.querySelector('.delete-button').onclick=()=>deleteShipment(s,card.querySelector('.delete-button'));
  card.querySelector('.status').onchange=async e=>{const old=s.step;e.target.disabled=true;try{await api('/shipments/'+encodeURIComponent(s.id),'PATCH',{step:Number(e.target.value)});await refresh();notice('تم تحديث حالة الشحنة.')}catch(error){e.target.value=String(old);notice(error.message)}finally{e.target.disabled=false}};
  card.querySelector('.photo-input')?.addEventListener('change',e=>upload(s,e.target));card.querySelector('.photo-manage')?.addEventListener('click',()=>managePhotos(s));$('list').appendChild(card);
 });
 if(!rows.length)$('list').insertAdjacentHTML('beforeend','<article>لا توجد شحنات تطابق الاختيار.</article>');
 if(rows.length>listLimit){const more=document.createElement('button');more.type='button';more.className='primary list-more';more.textContent=`عرض المزيد (باقي ${rows.length-listLimit})`;more.onclick=()=>{listLimit+=LIST_PAGE;renderShipments()};$('list').appendChild(more)}
 window.SBOps?.enhanceForms();
}

const LIST_PAGE=100;
let listView='',listLimit=LIST_PAGE;
// Same key as tripKey in ops-core.mjs: it is the value of the trip filter.
const shipmentTripKey=s=>JSON.stringify([s.trip,s.country,s.mode]);
function openTrip(key){const f=$('filter-trip');if(!f)return;f.value=key;renderShipments();$('result-count')?.scrollIntoView({block:'start'})}
function renderTripCards(rows){
 const groups=new Map();
 rows.forEach(s=>{const k=shipmentTripKey(s);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s)});
 // Latest arrival date first; trips without a date go last. Trip numbers only break ties, since each country numbers its own.
 const arrival=items=>items.map(x=>x.date).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')).sort().at(-1)||'';
 const list=[...groups].sort(([,a],[,b])=>arrival(b).localeCompare(arrival(a))||String(b[0].trip).localeCompare(String(a[0].trip),'en',{numeric:true}));
 $('list').innerHTML='';
 list.forEach(([key,items])=>{
  const s=items[0],card=document.createElement('article');card.className='trip-card';
  const steps=states.map((name,i)=>[name,items.filter(x=>x.step===i).length]).filter(x=>x[1]);
  card.innerHTML=`<div class="row"><span>${countryTag(s.country)} ← ليبيا</span>${modeTag(s.mode,true)}</div><h3>رحلة ${esc(s.trip||'بدون رقم')}</h3>${tripEta(items)}<p class="muted"><b>${items.length}</b> شحنة</p><p>${steps.map(([name,n])=>`<span class="badge">${esc(name)}: ${n}</span>`).join(' ')}</p><button type="button" class="primary trip-open">عرض شحنات الرحلة</button>`;
  card.querySelector('.trip-open').onclick=()=>openTrip(key);$('list').appendChild(card);
 });
 if(!list.length)$('list').innerHTML='<article>لا توجد شحنات تطابق الاختيار.</article>';
 window.SBOps?.enhanceForms();
}

function openCustomerTrip(group){
 const d=$('detail');
 d.innerHTML=`<div class="row"><h2>رحلة ${esc(group.trip)}</h2><button type="button" id="close-detail">إغلاق</button></div><p class="muted">${countryTag(group.country)} · ${modeTag(group.mode)} · ${group.rows.length} شحنة</p>${group.rows.map(s=>`<article class="shipment-summary"><div class="row"><h3 dir="ltr">${esc(s.id)}</h3><span class="badge">${esc(s.status)}</span></div><p>${wt(s)} · التصنيف: ${esc(s.category||'عام')} · الوصول المتوقع: ${esc(s.date)}</p>${photo(s)}<div class="progress"><span style="width:${s.step*25}%"></span></div></article>`).join('')}`;
 if(window.SBOps?.requestDelivery&&group.rows.some(s=>s.step!==4)){const b=document.createElement('button');b.type='button';b.className='primary';b.textContent='طلب توصيل شحنات الرحلة للبيت';b.onclick=()=>window.SBOps.requestDelivery(group.rows.filter(s=>s.step!==4).map(s=>s.id));d.querySelector('.muted').after(b)}
 d.querySelector('#close-detail').onclick=()=>d.close();d.showModal();
}

function details(s){
 const d=$('detail');
 d.innerHTML=`<div class="row"><h2 dir="ltr">${esc(s.id)}</h2><button type="button" id="close-detail">إغلاق</button></div>${photo(s)}<p>${wt(s)} · ${modeTag(s.mode)} · ${countryTag(s.country)}</p><p>التصنيف: ${esc(s.category||'عام')}</p><p>الرحلة: ${esc(s.trip)} · الوصول المتوقع: ${esc(s.date)}</p><ol>${states.map((x,i)=>`<li>${i<=s.step?'✓ ':''}${x}</li>`).join('')}</ol>`;
 d.querySelector('#close-detail').onclick=()=>d.close();d.showModal();
}

async function deleteShipment(s,button){
 if(!window.confirm(`هل تريد حذف الشحنة ${s.id} نهائيًا؟`))return;
 button.disabled=true;
 try{await api('/shipments/'+encodeURIComponent(s.id),'DELETE');await refresh();notice(`تم حذف الشحنة ${s.id}.`)}catch(error){notice(error.message);button.disabled=false}
}

async function upload(s,input){
 const room=MAX_PHOTOS-photoCount(s),files=[...input.files];if(!files.length)return;
 if(files.length>room){notice(room?'تقدر تزيد '+room+' صور بس لهذي الشحنة (الحد '+MAX_PHOTOS+').':'الشحنة فيها '+MAX_PHOTOS+' صور، هذا الحد.');input.value='';return}
 input.disabled=true;let saved=0;
 try{const images=await Promise.all(files.map(readPhoto));for(const image of images){await api('/shipments/'+encodeURIComponent(s.id)+'/photo/'+(photoCount(s)+saved+1),'POST',{photo:image});saved++}notice(saved>1?'تم حفظ '+saved+' صور.':'تم حفظ الصورة.')}
 catch(error){notice((saved?'تم حفظ '+saved+' صور، وتوقف الباقي: ':'')+(error.message||'تعذّر رفع الصورة.'))}
 finally{input.disabled=false;input.value='';await refresh()}
}
function managePhotos(s){
 const d=$('detail'),n=photoCount(s);
 d.innerHTML=`<div class="row"><h2>صور الشحنة <bdi dir="ltr">${esc(s.id)}</bdi></h2><button type="button" id="close-detail">إغلاق</button></div><div class="photo-manage-list">${Array.from({length:n},(_,i)=>`<figure><img src="${photoUrl(s,i+1)}" alt="صورة ${i+1}"><figcaption>صورة ${i+1}</figcaption><label class="photo-upload">تغيير<input type="file" data-replace="${i+1}" accept="image/jpeg,image/png,image/webp"></label><button type="button" class="danger" data-remove="${i+1}">حذف</button></figure>`).join('')}</div><p class="muted" role="status"></p>`;
 const status=d.querySelector('[role=status]'),busy=on=>d.querySelectorAll('input,button[data-remove]').forEach(x=>x.disabled=on);
 d.querySelector('#close-detail').onclick=()=>d.close();
 d.querySelectorAll('[data-replace]').forEach(i=>i.onchange=async()=>{const file=i.files[0];if(!file)return;busy(true);status.textContent='جاري الحفظ…';try{await api('/shipments/'+encodeURIComponent(s.id)+'/photo/'+i.dataset.replace,'POST',{photo:await readPhoto(file)});d.close();await refresh();notice('تم تغيير الصورة '+i.dataset.replace+'.')}catch(error){status.textContent=error.message;busy(false)}});
 d.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{if(!confirm('تحذف الصورة '+b.dataset.remove+' من الشحنة؟'))return;busy(true);status.textContent='جاري الحذف…';try{await api('/shipments/'+encodeURIComponent(s.id)+'/photo/'+b.dataset.remove,'DELETE');d.close();await refresh();notice('تم حذف الصورة '+b.dataset.remove+'.')}catch(error){status.textContent=error.message;busy(false)}});
 d.showModal();
}

function renderForms(){
 if(['customer','accountant'].includes(state.user.role)){$('forms').innerHTML='';$('users').innerHTML='';return}
 const customers=state.users.filter(c=>c.role==='customer');
 const trips=state.trips||[];
 $('forms').innerHTML=`${state.user.role==='admin'?`<form id="user-form"><h3>إضافة حساب</h3><label>نوع الحساب<select name="role"><option value="customer">زبون</option><option value="staff">موظف</option></select></label><label>الاسم<input name="name" required maxlength="100" placeholder="اكتب اسم الزبون أو الموظف"></label><label>رقم الهاتف<input name="phone" type="tel" dir="ltr" required maxlength="25" placeholder="مثال: +218912345678" autocomplete="tel"></label><label>الكود<input name="code" placeholder="LN-1000" required pattern="[A-Za-z0-9-]{2,64}" dir="ltr" maxlength="64"></label><label>كلمة المرور<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><button class="primary">حفظ الحساب</button><p role="status"></p></form>`:''}<form id="trip-form"><h3>إضافة رحلة</h3><p class="form-note">أنشئ الرحلة أولًا، وبعدها اربط بها شحنات الزبائن.</p><label>رقم الرحلة<input name="trip" required pattern="[A-Za-z0-9-]{2,64}" maxlength="64" dir="ltr" placeholder="مثال: 109"></label><label>الدولة<select name="country"><option>الصين</option><option>الإمارات</option><option>السعودية</option></select></label><label>نوع الشحن<select name="mode"><option>جوي</option><option>بحري</option></select></label><label>تاريخ الوصول المتوقع<input name="date" type="date" required></label><button class="primary">حفظ الرحلة</button><p role="status"></p></form><form id="shipment-form"><h3>إضافة شحنة</h3><p class="form-note">اختَر رحلة محفوظة؛ الكود LN- وحده يرسل الشحنة إلى المجهولة دون ربطها بزبون.</p><label>الزبون<select name="customer" required><option value="LN-">LN- · مجهولة المالك</option>${customers.map(c=>`<option value="${esc(c.code)}">${esc(c.code)} · ${esc(c.name)}</option>`).join('')}</select></label><label>رقم التتبع<input name="id" placeholder="اكتب رقم تتبع الشحنة" required pattern="[A-Za-z0-9-]{2,64}" dir="ltr" maxlength="64"></label><label>الدولة<select name="country"><option>الصين</option><option>الإمارات</option><option>السعودية</option></select></label><label>نوع الشحن<select name="mode"><option>جوي</option><option>بحري</option></select></label><label>الوزن / الحجم<input type="number" name="weight" required step="any" inputmode="decimal"></label><label>الوحدة<select name="unit"><option>كجم</option><option>متر مكعب</option></select></label><label>الرحلة<select name="trip" required>${trips.length?trips.map(t=>`<option value="${esc(t.code)}">${esc(t.code)} · ${esc(t.country)} · ${esc(t.mode)} · ${esc(t.date)}</option>`).join(''):'<option value="">أضف رحلة أولًا</option>'}</select></label><label>صور الشحنة (اختياري، حتى 5)<input name="photo" type="file" multiple accept="image/jpeg,image/png,image/webp"><small>JPG أو PNG أو WebP، كل صورة حتى 5 ميجابايت.</small></label><button class="primary" ${trips.length?'':'disabled'}>حفظ الشحنة</button><p role="status"></p></form>`;
 if(state.user.role==='warehouse'){
  const form=document.createElement('form');form.id='user-form';
  form.innerHTML='<h3>إضافة عميل جديد</h3><p class="form-note">إضافة حساب زبون فقط. تعديل الحسابات وصلاحيات الموظفين يبقى للمدير.</p><input type="hidden" name="role" value="customer"><label>اسم العميل<input name="name" required maxlength="100" autocomplete="name"></label><label>رقم الهاتف<input name="phone" type="tel" dir="ltr" required maxlength="25" placeholder="مثال: +218912345678" autocomplete="tel"></label><label>كود العميل<input name="code" placeholder="LN-1000" required pattern="[A-Za-z0-9-]{2,64}" dir="ltr" maxlength="64"></label><label>كلمة مرور العميل<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><button class="primary">إضافة العميل</button><p role="status"></p>';
  $('forms').prepend(form);
 }
 if($('user-form'))$('user-form').onsubmit=e=>submitJsonForm(e,'/users',state.user.role==='warehouse'?'تم إضافة العميل بنجاح.':'تم إنشاء الحساب.');
 $('trip-form').onsubmit=submitTrip;
 $('shipment-form').onsubmit=submitShipment;
 renderTripControls();
 if(state.user.role==='admin')renderTripRename();
 if(state.user.role==='warehouse')$('forms').prepend($('user-form'));
 renderUsers();
 let addCustomer=$('warehouse-add-customer');
 if(!addCustomer){addCustomer=document.createElement('button');addCustomer.id='warehouse-add-customer';addCustomer.type='button';addCustomer.className='primary';addCustomer.textContent='عميل جديد';$('greeting').parentElement.append(addCustomer);}
 addCustomer.hidden=state.user.role!=='warehouse';
 addCustomer.onclick=()=>{tab('manage');$('user-form')?.scrollIntoView({block:'start',behavior:'smooth'});$('user-form')?.elements.name.focus({preventScroll:true});};
}

function renderTripControls(){
 const trips=(state.trips||[]).filter(t=>t.shipmentCount>0);
 if(!trips.length)return;
 const box=document.createElement('form');box.id='trip-status-form';
 box.innerHTML=`<h3>تحديث رحلة كاملة</h3><p class="form-note">غيّر حالة كل شحنات الرحلة لنفس الدولة ونوع الشحن دفعة واحدة.</p><label>الرحلة<select name="group">${trips.map((t,i)=>`<option value="${i}">${esc(t.code)} · ${esc(t.country)} · ${esc(t.mode)} · ${t.shipmentCount} شحنة</option>`).join('')}</select></label><label>الحالة الجديدة<select name="step">${states.map((x,i)=>`<option value="${i}">${x}</option>`).join('')}</select></label><label>تاريخ الوصول المتوقع<input name="date" type="date"></label><p class="form-note" id="trip-count"></p><button class="primary">تحديث الشحنات</button><p role="status"></p>`;
 $('forms').prepend(box);
 const group=box.querySelector('[name=group]'),step=box.querySelector('[name=step]'),date=box.querySelector('[name=date]'),count=box.querySelector('#trip-count');
 const update=()=>{const t=trips[Number(group.value)];count.textContent=`سيتم تحديث ${t.shipmentCount} شحنة.`;step.value=String(t.step||0);date.value=/^\d{4}-\d{2}-\d{2}$/.test(t.date||'')?t.date:''};
 group.onchange=update;update();
 box.onsubmit=async e=>{e.preventDefault();const t=trips[Number(group.value)],button=box.querySelector('button'),feedback=box.querySelector('[role=status]');button.disabled=true;try{const data={trip:t.code,country:t.country,mode:t.mode,step:Number(step.value)};if(date.value)data.date=date.value;const result=await api('/trips/status','PATCH',data);await refresh();notice(`تم تحديث ${result.updatedCount} شحنة في الرحلة ${t.code}.`)}catch(error){feedback.textContent=error.message}finally{button.disabled=false}};
}

function renderTripRename(){
 const trips=state.trips||[];
 if(!trips.length)return;
 const box=document.createElement('form');box.id='trip-rename-form';
 box.innerHTML=`<h3>تعديل رقم الرحلة</h3><p class="form-note">يتغير رقم الرحلة، وكل شحناتها وتنبيهاتها وتقارير الجرد تمشي معاها للرقم الجديد.</p><label>الرحلة<select name="group">${trips.map((t,i)=>`<option value="${i}">${esc(t.code)} · ${esc(t.country)} · ${esc(t.mode)} · ${t.shipmentCount} شحنة</option>`).join('')}</select></label><label>الرقم الجديد<input name="newTrip" required dir="ltr" autocomplete="off" pattern="[A-Za-z0-9-]{2,64}"></label><button class="primary">حفظ الرقم الجديد</button><p role="status"></p>`;
 $('forms').prepend(box);
 box.onsubmit=async e=>{e.preventDefault();const t=trips[Number(box.elements.group.value)],newTrip=box.elements.newTrip.value.trim().toUpperCase(),button=box.querySelector('button'),feedback=box.querySelector('[role=status]');feedback.textContent='';
  if(!confirm(`تغيير رقم الرحلة ${t.code} (${t.country} · ${t.mode}) إلى ${newTrip}؟ سيتم نقل ${t.shipmentCount} شحنة.`))return;
  button.disabled=true;try{const result=await api('/trips/code','PATCH',{trip:t.code,country:t.country,mode:t.mode,newTrip});await refresh();notice(`تم تغيير الرحلة ${t.code} إلى ${newTrip} ونقل ${result.movedCount} شحنة.`)}catch(error){feedback.textContent=error.message}finally{button.disabled=false}};
}

async function submitTrip(e){
 e.preventDefault();const form=e.target,button=form.querySelector('button'),feedback=form.querySelector('[role=status]');button.disabled=true;feedback.textContent='';
 try{const data=Object.fromEntries(new FormData(form));await api('/trips','POST',data);form.reset();await refresh();tab('manage');notice('تم حفظ الرحلة. تقدر الآن تختارها عند إضافة الشحنات.')}catch(error){feedback.textContent=error.message}finally{button.disabled=false}
}

async function submitShipment(e){
 e.preventDefault();const form=e.target,button=form.querySelector('button'),feedback=form.querySelector('[role=status]');button.disabled=true;feedback.textContent='';let created=false;
 try{const files=[...(form.elements.photo?.files||[])];if(files.length>MAX_PHOTOS)throw Error('اختر '+MAX_PHOTOS+' صور على الأكثر.');const images=await Promise.all(files.map(readPhoto));
  const data=Object.fromEntries(new FormData(form));delete data.photo;
  const result=await api('/shipments','POST',data);created=true;const destination=result.unknown?'unknown':'ship';let saved=0;
  if(images.length&&!result.existing){try{let stamp=result.updatedAt;for(const image of images){if(result.unknown){const row=await api('/unknown-shipments/'+result.id+'/photo/'+(saved+1),'POST',{photo:image,updatedAt:stamp});stamp=row.updated_at}else await api('/shipments/'+encodeURIComponent(data.id.trim().toUpperCase())+'/photo/'+(saved+1),'POST',{photo:image});saved++}}catch(error){form.reset();await refresh();tab(destination);notice('تم حفظ الشحنة'+(saved?' و'+saved+' صور':'')+'، لكن باقي الصور ما تحفظتش: '+error.message);return}}
  form.reset();await refresh();tab(destination);notice(result.unknown?(result.existing?'الشحنة مسجلة بالمجهولة بالفعل؛ لم نكررها أو نغيّر صورها.':'تم تسجيل الشحنة في المجهولة بكود LN-'+(saved?' مع '+saved+' صور.':'.')):saved>1?'تم حفظ الشحنة و'+saved+' صور.':saved?'تم حفظ الشحنة وصورتها.':'تمت إضافة الشحنة.')}
 catch(error){if(created)notice('تم الحفظ، لكن تعذّر تحديث العرض. حدّث الصفحة.');else feedback.textContent=error.message}finally{button.disabled=false}
}

function openEditShipment(s){
 const d=$('detail'),customers=state.users.filter(c=>c.role==='customer'),trips=state.trips||[];
 d.innerHTML=`<form class="live-form" id="edit-shipment-form"><div class="row"><h2>تعديل الشحنة</h2><button type="button" id="cancel-edit">إغلاق</button></div><p class="muted" dir="ltr">${esc(s.id)}</p><label>الزبون<select name="customer">${customers.map(c=>`<option value="${esc(c.code)}" ${c.code===s.customer?'selected':''}>${esc(c.code)} · ${esc(c.name)}</option>`).join('')}</select></label><label>رقم التتبع<input name="id" value="${esc(s.id)}" required pattern="[A-Za-z0-9-]{2,64}" maxlength="64" dir="ltr"></label><label>الدولة<select name="country"><option ${s.country==='الصين'?'selected':''}>الصين</option><option ${s.country==='الإمارات'?'selected':''}>الإمارات</option><option ${s.country==='السعودية'?'selected':''}>السعودية</option></select></label><label>نوع الشحن<select name="mode"><option ${s.mode==='جوي'?'selected':''}>جوي</option><option ${s.mode==='بحري'?'selected':''}>بحري</option></select></label><label>الوزن / الحجم<input name="weight" type="number" value="${esc(s.weightValue)}" required step="any" inputmode="decimal"></label><label>الوحدة<select name="unit"><option ${s.unit==='كجم'?'selected':''}>كجم</option><option ${s.unit==='متر مكعب'?'selected':''}>متر مكعب</option></select></label><label>الرحلة<select name="trip"><option value="لم تُحدد" ${s.trip==='لم تُحدد'?'selected':''}>بدون رحلة</option>${trips.map(t=>`<option value="${esc(t.code)}" ${t.code===s.trip&&t.country===s.country&&t.mode===s.mode?'selected':''}>${esc(t.code)} · ${esc(t.country)} · ${esc(t.mode)} · ${esc(t.date)}</option>`).join('')}</select></label><p class="form-note">تاريخ الوصول يتبع الرحلة المختارة تلقائيًا.</p><p role="status"></p><button class="primary">حفظ التعديل</button></form>`;
 d.querySelector('#cancel-edit').onclick=()=>d.close();
 d.querySelector('#edit-shipment-form').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('button[type=submit]')||form.querySelector('.primary'),feedback=form.querySelector('[role=status]');button.disabled=true;try{const data=Object.fromEntries(new FormData(form));await api('/shipments/'+encodeURIComponent(s.id),'PATCH',data);d.close();await refresh();notice('تم تعديل الشحنة.')}catch(error){feedback.textContent=error.message;button.disabled=false}};
 window.SBOps?.enhanceForms();d.showModal();
}

function renderUsers(){
 $('users').innerHTML='';$('users-title').hidden=state.user.role!=='admin';
 if(state.user.role!=='admin')return;
 state.users.filter(c=>c.role!=='admin').forEach(c=>{const card=document.createElement('article');card.innerHTML='<div class="row"><span>'+esc(c.name)+' · <b dir="ltr">'+esc(c.code)+'</b><br><small>'+(({staff:'موظف مسؤول',warehouse:'موظف مخزن',accountant:'محاسب',customer:'زبون'}[c.role]||c.role))+' · '+(c.active?'نشط':'موقوف')+'</small><br><span dir="ltr">'+esc(c.phone||'')+'</span>'+(c.profile?.displayName?'<br><small>الاسم اللي كتبه الزبون: '+esc(c.profile.displayName)+'</small>':'')+(c.profile?.phone2?'<br><small>رقم ثاني من الزبون: <span dir="ltr">'+esc(c.profile.phone2)+'</span></small>':'')+'</span><div><button type="button" class="toggle">'+(c.active?'إيقاف':'تفعيل')+'</button> '+(c.role==='customer'?'<button type="button" class="edit-customer">تعديل البيانات</button> ':'')+'<button type="button" class="reset">تغيير كلمة المرور</button></div></div>';card.querySelector('.toggle').onclick=async()=>{try{await api('/users/'+encodeURIComponent(c.code),'PATCH',{active:!c.active});await refresh();notice('تم تحديث الحساب.')}catch(error){notice(error.message)}};card.querySelector('.reset').onclick=()=>resetPassword(c);card.querySelector('.edit-customer')?.addEventListener('click',()=>editCustomer(c));$('users').appendChild(card)});
}

function editCustomer(c){
 const d=$('detail');
 d.innerHTML='<form class="live-form" id="customer-form"><div class="row"><h2>تعديل بيانات العميل</h2><button type="button" id="cancel-customer">إغلاق</button></div><label>كود العميل (ثابت)<input value="'+esc(c.code)+'" dir="ltr" readonly></label><p class="form-note">الكود ثابت حتى لا تنقطع الشحنات والرحلات المرتبطة به.</p><label>اسم العميل<input name="name" required maxlength="100" value="'+esc(c.name)+'"></label><label>رقم الهاتف<input name="phone" type="tel" dir="ltr" required maxlength="25" value="'+esc(c.phone||'')+'"></label><p role="status"></p><button class="primary">حفظ التعديل</button></form>';
 d.querySelector('#cancel-customer').onclick=()=>d.close();
 d.querySelector('#customer-form').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('.primary'),feedback=form.querySelector('[role=status]');button.disabled=true;feedback.textContent='';try{const data=Object.fromEntries(new FormData(form));await api('/users/'+encodeURIComponent(c.code),'PATCH',{name:data.name,phone:data.phone});d.close();await refresh();notice('تم تعديل بيانات العميل مع بقاء الكود والرحلات والشحنات مرتبطة.')}catch(error){feedback.textContent=error.message;button.disabled=false}};
 d.showModal();
}

function openMyAccount(){
 const d=$('detail'),p=state.user.profile||{};
 d.innerHTML='<div class="row"><h2>حسابي</h2><button type="button" id="close-account">إغلاق</button></div><form class="live-form" id="profile-form"><label>اسمك<input name="displayName" maxlength="60" autocomplete="name" value="'+esc(p.displayName||'')+'"></label><label>رقم هاتف ثاني<input name="phone2" type="tel" dir="ltr" maxlength="25" autocomplete="tel" value="'+esc(p.phone2||'')+'"></label><p class="form-note">رقمك الأساسي عند الشركة: <span dir="ltr">'+esc(state.user.phone||'')+'</span><br>كودك وبياناتك المسجلة في الشركة لا تتغير.</p><p role="status"></p><button class="primary">حفظ الاسم والرقم</button></form><hr><form class="live-form" id="my-password-form"><h3>تغيير كلمة المرور</h3><input name="username" autocomplete="username" value="'+esc(state.user.code)+'" hidden><label>كلمة المرور الحالية<input name="current" type="password" required maxlength="128" autocomplete="current-password"></label><label>كلمة المرور الجديدة (8 أحرف أو أكثر)<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><label>أعد كتابة الجديدة<input name="again" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><p role="status"></p><button class="primary">تغيير كلمة المرور</button></form>';
 d.querySelector('#close-account').onclick=()=>d.close();
 const send=(id,work)=>{d.querySelector(id).onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('.primary'),feedback=form.querySelector('[role=status]');button.disabled=true;feedback.textContent='';try{feedback.textContent=await work(Object.fromEntries(new FormData(form)),form)}catch(error){feedback.textContent=error.message}finally{button.disabled=false}}};
 send('#profile-form',async data=>{await api('/me','PATCH',{displayName:data.displayName,phone2:data.phone2});await refresh();return 'تم الحفظ.'});
 send('#my-password-form',async(data,form)=>{if(data.password!==data.again)throw Error('كلمتا المرور غير متطابقتين.');await api('/me/password','POST',{current:data.current,password:data.password});form.reset();return 'تم تغيير كلمة المرور، وخرج حسابك من الأجهزة الأخرى.'});
 d.showModal();
}

// First login with the starting password: nothing else opens until the customer picks their own.
function openFirstPassword(){
 const d=$('detail');if(d.open)d.close();
 $('auth').hidden=true;$('workspace').hidden=true;$('identity').textContent=state.user.code;
 d.innerHTML='<form class="live-form" id="first-password-form"><h2>اختر كلمة مرور جديدة</h2><p class="form-note">هذا أول دخول لحسابك <b dir="ltr">'+esc(state.user.code)+'</b>. اختر كلمة مرور خاصة بك قبل المتابعة.</p><input name="username" autocomplete="username" value="'+esc(state.user.code)+'" hidden><label>كلمة المرور الجديدة<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><label>أعد كتابتها<input name="again" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><p role="status"></p><button class="primary">حفظ والدخول</button><button type="button" id="first-logout">خروج</button></form>';
 const form=d.querySelector('#first-password-form'),feedback=form.querySelector('[role=status]'),button=form.querySelector('.primary');
 const stay=e=>e.preventDefault(),blockEscape=e=>{if(e.key==='Escape')e.preventDefault()};
 d.addEventListener('cancel',stay);d.addEventListener('keydown',blockEscape);
 const leave=()=>{d.removeEventListener('cancel',stay);d.removeEventListener('keydown',blockEscape);if(d.open)d.close()};
 form.querySelector('#first-logout').onclick=async()=>{await api('/logout','POST',{}).catch(()=>{});location.reload()};
 form.onsubmit=async e=>{e.preventDefault();button.disabled=true;feedback.textContent='';try{const data=Object.fromEntries(new FormData(form));if(data.password!==data.again)throw Error('كلمتا المرور غير متطابقتين.');await api('/me/password','POST',{password:data.password});leave();await refresh();notice('تم حفظ كلمة المرور الجديدة.')}catch(error){feedback.textContent=error.message;button.disabled=false}};
 d.showModal();
}

function resetPassword(c){
 const d=$('detail');d.innerHTML=`<form class="live-form" id="password-form"><h2>تغيير كلمة المرور</h2><p dir="ltr">${esc(c.code)}</p><label>كلمة المرور الجديدة<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><p role="status"></p><button class="primary">حفظ</button><button type="button" id="cancel-password">إلغاء</button></form>`;d.querySelector('#cancel-password').onclick=()=>d.close();d.querySelector('#password-form').onsubmit=async e=>{e.preventDefault();const form=e.target;try{await api('/users/'+encodeURIComponent(c.code),'PATCH',Object.fromEntries(new FormData(form)));form.reset();d.close();notice('تم تغيير كلمة المرور وإنهاء جلسات الحساب السابقة.')}catch(error){form.querySelector('[role=status]').textContent=error.message}};d.showModal();
}

async function submitJsonForm(e,path,success){e.preventDefault();const form=e.target,button=form.querySelector('button'),feedback=form.querySelector('[role=status]');button.disabled=true;feedback.textContent='';try{await api(path,'POST',Object.fromEntries(new FormData(form)));form.reset();await refresh();tab('manage');notice(success)}catch(error){feedback.textContent=error.message}finally{button.disabled=false}}

function renderAddresses(){if(state.user.role==='customer')$('address-customer').innerHTML='';else{$('address-customer').innerHTML=`<label>عرض العنوان بكود الزبون <select id="address-code">${state.users.filter(c=>c.role==='customer'&&c.active).map(c=>`<option value="${esc(c.code)}">${esc(c.code)} · ${esc(c.name)}</option>`).join('')}</select></label>`;if($('address-code'))$('address-code').onchange=e=>{currentCustomer.code=e.target.value;renderWarehouses()}}if(currentCustomer.code)renderWarehouses();else $('warehouses').innerHTML='<article>أضف زبونًا لعرض العنوان بكوده.</article>'}
 async function refresh(){state=await api('/state');if(state.user.mustChangePassword)return openFirstPassword();$('auth').hidden=true;$('workspace').hidden=false;$('identity').textContent=(state.user.profile?.displayName||state.user.name)+' · '+state.user.code;$('my-account').hidden=state.user.role!=='customer';$('greeting').textContent=state.user.role==='customer'?'شحناتك، خطوة بخطوة':state.user.role==='staff'?'مساحة الموظف':'لوحة الإدارة';$('manage-tab').hidden=['customer','accountant'].includes(state.user.role);currentCustomer.code=state.user.role==='customer'?state.user.code:state.users.find(c=>c.role==='customer'&&c.active)?.code||'';window.SBOps?.sync();renderShipments();renderForms();renderAddresses();window.SBOps?.enhanceForms()}

if($('auth-form'))$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-submit').disabled=true;try{const data=Object.fromEntries(new FormData(e.target));if(setup){await api('/setup','POST',data);setup=false;$('setup-key').hidden=true;$('setup-name').hidden=true;$('setup-name').querySelector('input').required=false;$('auth-title').textContent='تسجيل الدخول';$('auth-submit').textContent='دخول'}await api('/login','POST',data);e.target.reset();$('auth-message').textContent='';await refresh();tab('ship')}catch(error){$('auth-message').textContent=error.message}finally{$('auth-submit').disabled=false}};
 if($('my-account'))$('my-account').onclick=openMyAccount;
 if($('logout'))$('logout').onclick=async()=>{try{await api('/logout','POST',{});location.reload()}catch(error){notice(error.message)}};
 ['ship','ware','manage'].forEach(name=>$(name+'-tab').onclick=()=>tab(name));
 ['search','filter-country','filter-mode'].forEach(id=>$(id).oninput=renderShipments);
 (async()=>{try{const b=await api('/bootstrap');setup=b.needsSetup;$('setup-key').hidden=!(setup&&b.requiresSetupKey);if(setup){$('auth-title').textContent='إنشاء حساب الإدارة لأول مرة';$('setup-name').hidden=false;$('setup-name').querySelector('input').required=true;$('auth-submit').textContent='إنشاء حساب الإدارة';return}try{await refresh()}catch{$('auth-message').textContent='أدخل كودك وكلمة المرور.'}}catch(error){$('auth-message').textContent=error.message}})();
 if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
 let installPrompt=null;window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;$('install-app').hidden=false});
 $('install-app').onclick=async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('install-app').hidden=true};
 window.addEventListener('appinstalled',()=>{$('install-app').hidden=true;installPrompt=null});
 import('/operations.mjs').then(mod=>{window.SBOps=mod;mod.init({getState:()=>state,api,refresh,esc,notice,tab,details,openEditShipment,renderShipments});if(state){mod.sync();renderShipments();mod.enhanceForms()}}).catch(()=>notice('تعذّر تحميل أدوات التشغيل. حدّث الصفحة وأعد المحاولة.'));
