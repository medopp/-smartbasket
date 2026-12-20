import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto'; const accountingBridgePublicKey='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvktsleaF8w2f4TgZzdtzEa9Mvk9aHfGfUPGQZmn3KMuNpmeBZQqb1EVZ9UJznK7qao47FJheBNtJdUWXH6KnBYmT1YUUZ1sPTmCvcrc9eoHST6twe1s3lhnf3NVBkY3JMk+up+wJkc+oBIoHEpAkLT+L26Oa672emsWF3Xi/H8CUfuOVnJvEbaVr9ef4f6XmPeR3ZnGBoyh/1z6XCm40WqpLEhR5gI2eHO8cU4cEWTY97iFwcseaXrfWscG8EBNE6rWxHgJkIbrDsrUANKhnVkmYNUB74XnxFLTgE2tWoszsnrFXootlN5WDBcsuXY4rCBWvVlvaHoW3Iawt7Y7ZLwIDAQAB';


import {Buffer} from 'node:buffer';
import {customerServices} from './customer-services-api.mjs';
import {photoList,photoColumns,photoSlot,withPhoto,decodePhoto,MAX_PHOTOS} from './photos.mjs';
import {customerAccount,loadProfile,loadProfiles} from './account-api.mjs';

const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const digest=s=>createHash('sha256').update(s).digest('hex');
const cleanCode=v=>{const s=String(v??'').trim().toUpperCase();if(!/^[A-Z0-9-]{2,64}$/.test(s))fail(400,'الكود أو رقم التتبع غير صالح.');return s};
// Phones send Arabic digits, invisible direction marks (copied from WhatsApp) and trailing spaces.
const invisibleMarks=/[​-‏‪-‮⁦-⁩﻿ ]/g;
const latinDigits=v=>String(v??'').replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-0x6F0));
// Login code: Arabic digits, spaces and a bare number ("252" = LN-0252) are accepted.
const loginCode=v=>{const s=latinDigits(String(v??'').replace(invisibleMarks,'')).replace(/\s+/g,'').toUpperCase();return /^[0-9]{1,6}$/.test(s)?'LN-'+s.padStart(4,'0'):cleanCode(s)};
const passwordSpellings=p=>{const clean=latinDigits(p.replace(invisibleMarks,'')).trim(),arabic=p.replace(/[0-9]/g,d=>String.fromCharCode(0x660+Number(d)));return [...new Set([p,clean,arabic])].filter(x=>x.length>0)};
const cleanPassword=p=>latinDigits(p.replace(invisibleMarks,'')).trim();
const checkPassword=(p,u)=>{const stored=Buffer.from(u.password_hash,'hex');return passwordSpellings(p).some(x=>{const c=scryptSync(x,u.salt,64);return c.length===stored.length&&timingSafeEqual(c,stored)})};
// What a rejected or rescued password looked like (never the password itself), to see why phones fail.
const passwordShape=p=>({length:[...p].length,arabicDigits:/[٠-٩۰-۹]/.test(p),edgeSpace:p!==p.trim(),invisible:/[​-‏‪-‮⁦-⁩﻿ ]/.test(p),nonAscii:/[^\x20-\x7E]/.test(p),hasUpper:/[A-Z]/.test(p)});
const text=(v,max=100)=>{if(typeof v!=='string'||!v.trim()||v.length>max)fail(400,'أكمل البيانات المطلوبة.');return v.trim()};
const countries=['الصين','الإمارات','السعودية'];
const modes=['جوي','بحري'];
const states=['وصلت إلى مخزن المنشأ','غادرت المخزن','وصلت إلى ليبيا','جاهزة للاستلام','تم التسليم'];
const publicUser=u=>({code:u.code,name:u.name,role:u.role,active:u.active,phone:u.phone,whatsappOptIn:!!u.whatsapp_opt_in});
const publicTrip=t=>({code:t.trip_code,country:t.country,mode:t.mode,date:t.arrival_date||'لم يُحدد',step:Number(t.step||0),status:states[Number(t.step||0)]||states[0]});
const passwordHash=p=>{if(typeof p!=='string'||p.length<8||p.length>128)fail(400,'كلمة المرور من 8 إلى 128 حرفًا.');const salt=randomBytes(16).toString('hex');return {salt,password_hash:scryptSync(p,salt,64).toString('hex')}};
// Accounts opened with the shared starting password carry this salt mark until the customer picks their own password.
const firstPasswordHash=p=>{passwordHash(p);const salt='new-'+randomBytes(14).toString('hex');return {salt,password_hash:scryptSync(p,salt,64).toString('hex')}};
const mustChangePassword=u=>u.role==='customer'&&String(u.salt).startsWith('new-');
const cookie=(token,seconds=28800)=>`salla_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${seconds}`;
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}});
const filter=(table,values)=>table+'?'+Object.entries(values).map(([key,value])=>key+'=eq.'+encodeURIComponent(value)).join('&');
const validDate=(value,required=false)=>{if(value===undefined||value===null||value===''){if(required)fail(400,'أدخل تاريخ الوصول.');return null}if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)||Number.isNaN(Date.parse(value)))fail(400,'التاريخ غير صالح.');return value};

async function body(req){
 const reader=req.body?.getReader();let size=0,chunks=[];
 if(!reader)return {};
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>7100000){await reader.cancel();fail(413,'الملف كبير جدًا.')}chunks.push(value)}
 try{return JSON.parse(Buffer.concat(chunks).toString()||'{}')}catch{fail(400,'بيانات غير صالحة.')}
}

export function database(env){let actor='',batchId='';const db=async(path,method='GET',data)=>{
 if(!env.SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY)fail(503,'الخدمة قيد التجهيز.');
 const r=await fetch(env.SUPABASE_URL+'/rest/v1/'+path,{method,headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Type':'application/json',Prefer:method==='POST'&&path.startsWith('sb_rates')?'resolution=merge-duplicates,return=representation':'return=representation',...(actor?{'x-sb-actor':actor,'x-sb-batch':batchId,'x-sb-whatsapp':env.WHATSAPP_ENABLED==='true'&&env.WHATSAPP_TOKEN&&env.WHATSAPP_PHONE_NUMBER_ID&&env.WHATSAPP_TEMPLATE?'enabled':'disabled'}:{})},body:data===undefined?undefined:JSON.stringify(data)});
 if(!r.ok){const problem=await r.json().catch(()=>({}));if(problem.code==='P0001'&&String(problem.message).startsWith('SB:'))fail(409,problem.message.slice(3));if(r.status===409)fail(409,'هذا الكود أو رقم التتبع مستخدم بالفعل أو مرتبط بسجل محفوظ.');throw Error('Database operation failed: '+r.status)}
 const value=await r.text();return value?JSON.parse(value):null;
 };db.setActor=code=>{actor=code;batchId=crypto.randomUUID()};return db;}

async function allRows(db,path){const out=[];for(let offset=0;offset<100000;offset+=1000){const rows=await db(path+(path.includes('?')?'&':'?')+'limit=1000&offset='+offset);out.push(...rows);if(rows.length<1000)return out;}fail(503,'البيانات كبيرة جدًا لهذا العرض. تواصل مع الإدارة.');}
const trackingCodePattern=/^LN-[A-Z0-9-]{1,32}$/i;
// Resolve both the public tracking code and the older internal account code.
async function customerAliases(db,requested){
 const wanted=String(requested||'').trim().toUpperCase();
 const rows=await allRows(db,'sb_accounts?select=code,name&role=eq.customer');
 const aliases=new Set([wanted]);
 for(const row of rows){
  const code=String(row.code||'').trim().toUpperCase();
  const name=String(row.name||'').trim().toUpperCase();
  if(code===wanted||name===wanted){if(code)aliases.add(code);if(name&&trackingCodePattern.test(name))aliases.add(name);}
 }
 return [...aliases].filter(value=>trackingCodePattern.test(value));
}
const trackingCustomerCode=row=>{
 const name=String(row?.name||'').trim().toUpperCase();
 return trackingCodePattern.test(name)?name:cleanCode(row?.code||'');
};
// Maps every shipment customer_code alias to the active customer it belongs to,
// matching the per-customer alias rules of /api/integration/shipments.
async function integrationCustomerOwners(db){
 const all=await allRows(db,'sb_accounts?select=code,name,active&role=eq.customer');
 const owners=new Map();
 for(const row of all.filter(r=>r.active!==false)){
  const owner={code:trackingCustomerCode(row),name:String(row.name||row.code)};
  for(const other of all){
   const code=String(other.code||'').trim().toUpperCase(),name=String(other.name||'').trim().toUpperCase();
   if(code!==owner.code&&name!==owner.code)continue;
   if(code&&!owners.has(code))owners.set(code,owner);
   if(name&&trackingCodePattern.test(name)&&!owners.has(name))owners.set(name,owner);
  }
  if(!owners.has(owner.code))owners.set(owner.code,owner);
 }
 return owners;
}
const currencies=['USD','LYD','CNY','AED','SAR'];
const validUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// Read-only bridge for the accounting site. The private signing key stays in
// the accounting site's secret store; this public key is safe to ship here.

const base64Bytes=v=>Buffer.from(String(v||''),'base64');
async function verifyAccountingBridge(req,customer,trip,country,mode=''){
 const stamp=req.headers.get('X-SmartCart-Timestamp')||'',signature=req.headers.get('X-SmartCart-Signature')||'';
 const seconds=Number(stamp);
 if(!/^\d{10,13}$/.test(stamp)||!Number.isFinite(seconds)||Math.abs(Date.now()/1000-(stamp.length===13?seconds/1000:seconds))>300||!signature)return false;
 const payload=mode?`${stamp}.${customer}.${trip}.${country}.${mode}`:`${stamp}.${customer}.${trip}.${country}`;
 return verifyWithAccountingKeys(signature,payload);
}
// Verifies requests signed by the accounting system on Cloudflare.
async function verifyWithAccountingKeys(signature,payload){
 for(const pem of [accountingBridgePublicKey]){
  try{
   const key=await globalThis.crypto.subtle.importKey('spki',base64Bytes(pem),{name:'RSA-PSS',hash:'SHA-256'},false,['verify']);
   if(await globalThis.crypto.subtle.verify({name:'RSA-PSS',saltLength:32},key,base64Bytes(signature),new TextEncoder().encode(payload)))return true;
  }catch{}
 }
 return false;
}
async function verifyAccountingBridgePayload(req,payload){
 const stamp=req.headers.get('X-SmartCart-Timestamp')||'',signature=req.headers.get('X-SmartCart-Signature')||'';
 const seconds=Number(stamp);
 if(!/^\d{10,13}$/.test(stamp)||!Number.isFinite(seconds)||Math.abs(Date.now()/1000-(stamp.length===13?seconds/1000:seconds))>300||!signature)return false;
 return verifyWithAccountingKeys(signature,`${stamp}.${payload}`);
}

async function getTrip(db,trip,country,mode){const [row]=await db(filter('sb_trips',{trip_code:trip,country,mode}));return row}

function shipmentValues(db,b,old){
 return (async()=>{
  const id=b.id===undefined?(old?.id||''):cleanCode(b.id);
  const customer=b.customer===undefined?(old?.customer_code||''):cleanCode(b.customer);
  if(id==='LN-'||customer==='LN-')fail(400,'أكمل كود الزبون ورقم التتبع.');
  const country=b.country===undefined?(old?.country||''):b.country;
  const mode=b.mode===undefined?(old?.mode||''):b.mode;
  const weight=Number(b.weight===undefined?old?.weight:b.weight);
  const unit=b.unit===undefined?(old?.unit||''):b.unit;
  const tripValue=b.trip===undefined?(old?.trip||'لم تُحدد'):b.trip;
  const trip=tripValue==='لم تُحدد'?'لم تُحدد':cleanCode(tripValue);
  const step=b.step===undefined?old?.step:b.step;
  if(!countries.includes(country)||!modes.includes(mode))fail(400,'الدولة أو نوع الشحن غير صالح.');
   if(!Number.isFinite(weight)||weight<=0||!['كجم','متر مكعب'].includes(unit))fail(400,'الوزن أو الحجم غير صالح.');
  if(step!==undefined&&(!Number.isInteger(step)||step<0||step>4))fail(400,'حالة غير صالحة.');
  const [customerRow]=await db('sb_accounts?code=eq.'+encodeURIComponent(customer)+'&role=eq.customer');
  if(!customerRow)fail(400,'اختر زبونًا صحيحًا.');
  let shipDate=b.date===undefined?(old?.ship_date||null):validDate(b.date);
  if(trip!=='لم تُحدد'){
   const tripRow=await getTrip(db,trip,country,mode);
   if(!tripRow)fail(400,'اختر رحلة محفوظة من قائمة الرحلات.');
   if(Number(tripRow.step)>0&&(!old||old.trip!==trip||old.country!==country||old.mode!==mode))fail(400,'لا يمكن إضافة شحنة إلى رحلة غادرت المخزن.');
   shipDate=tripRow.arrival_date||null;
  }
  // Real scale weight when the shipment is charged by volume; weight then holds the volumetric weight. Sent only when set, so older clients never touch it.
  let actual;if(b.actualWeight!==undefined){if(b.actualWeight===null||b.actualWeight===''){if(old?.actual_weight!=null)actual=null}else{actual=Number(b.actualWeight);if(!Number.isFinite(actual)||actual<=0)fail(400,'الوزن الفعلي غير صالح.')}}
  return {id,customer_code:customer,country,mode,weight,unit,trip,...(actual===undefined?{}:{actual_weight:actual}),category:b.category===undefined?(old?.category||'عام'):text(b.category,80),ship_date:shipDate,...(step===undefined?{}:{step})};
 })();
}

function importRow(r){
 if(!r||!['create','update','unknown'].includes(r.action))fail(400,'قرار الاستيراد غير صالح.');
 const id=cleanCode(r.id),customer=cleanCode(r.customer);
 if(id==='LN-'||!Number.isFinite(Number(r.weight))||Number(r.weight)<=0||Number(r.weight)>100000||!['كجم','متر مكعب'].includes(r.unit))fail(400,'أكمل الأكواد والأوزان.');
 if(r.action==='unknown'&&customer!=='LN-')fail(400,'كود الزبون الكامل لا يُحوّل إلى المجهولة.');
 if(r.action==='update'&&(customer==='LN-'||!r.updatedAt||Number.isNaN(Date.parse(r.updatedAt))))fail(400,'أعد مراجعة الشحنة الموجودة.');
 return {id,customer,weight:Number(r.weight),unit:r.unit,category:text(r.category||'عام',80),action:customer==='LN-'?'unknown':r.action,updatedAt:r.updatedAt||null};
}

export async function handle(req,env){
 const url=new URL(req.url),route=url.pathname,method=req.method,db=database(env);
 if(!['GET','HEAD'].includes(method)){
  if(req.headers.get('Origin')!==url.origin)fail(403,'مصدر الطلب غير مسموح.');
  if(!req.headers.get('Content-Type')?.startsWith('application/json'))fail(415,'صيغة الطلب غير صالحة.');
 }
 if(route==='/api/integration/shipments'&&method==='GET'){
  const customer=cleanCode(url.searchParams.get('customer')),trip=cleanCode(url.searchParams.get('trip')),country=url.searchParams.get('country')||'',mode=url.searchParams.get('mode')||'';
  if(!countries.includes(country)|| (mode && !modes.includes(mode)) || !(await verifyAccountingBridge(req,customer,trip,country,mode)))fail(401,'طلب الربط غير مصادق عليه.');
  const aliases=await customerAliases(db,customer);
  const rows=(await Promise.all(aliases.map(async alias=>{
   let path='sb_shipments?select=id,customer_code,country,mode,weight,unit,trip,category,ship_date,step,updated_at&customer_code=ilike.'+encodeURIComponent(alias)+'&trip=ilike.'+encodeURIComponent(trip)+'&country=eq.'+encodeURIComponent(country);
   if(mode)path+='&mode=eq.'+encodeURIComponent(mode);
   path+='&order=id';
   return allRows(db,path);
  }))).flat();
  const uniqueRows=[...new Map(rows.map(row=>[String(row.id),row])).values()];
  return json({customer,trip,country,mode:mode||null,readOnly:true,shipments:uniqueRows.map(s=>({tracking:s.id,customer:s.customer_code,country:s.country,mode:s.mode,weight:Number(s.weight),unit:s.unit,category:s.category||'عام',shipDate:s.ship_date||null,step:Number(s.step||0),status:states[Number(s.step||0)]||states[0],updatedAt:s.updated_at}))});
 }
 if(route==='/api/integration/trips'&&method==='GET'){
  const customer=cleanCode(url.searchParams.get('customer'));
  if(!(await verifyAccountingBridgePayload(req,'trips.'+customer)))fail(401,'طلب الربط غير مصادق عليه.');
  const aliases=await customerAliases(db,customer);
  const [rows,tripRows]=await Promise.all([
   // Read the customer's shipment rows first and filter the placeholder trip
   // value in JavaScript. This keeps old rows visible even when their trip
   // value uses a legacy label or contains different casing.
   Promise.all(aliases.map(alias=>allRows(db,'sb_shipments?select=trip,country,mode&customer_code=ilike.'+encodeURIComponent(alias)+'&order=trip,country,mode'))).then(groups=>groups.flat()),
   allRows(db,'sb_trips?select=trip_code,country,mode,arrival_date,step&order=trip_code,country,mode')
  ]);
  const normalizeTrip=value=>{
   const raw=String(value||'').trim().toUpperCase();
   const tokens=raw.match(/[A-Z0-9]+(?:-[A-Z0-9]+)*/g)||[];
   return (tokens.find(token=>/\d/.test(token))||tokens.at(-1)||raw).trim();
  };
  const tripByCode=new Map(tripRows.map(row=>[normalizeTrip(row.trip_code),row]));
  const unique=new Map();
  for(const row of rows){
   const rawTrip=String(row.trip||'').trim();
   if(!rawTrip||rawTrip==='لم تُحدد')continue;
   const code=normalizeTrip(rawTrip),canonical=tripByCode.get(code);
   if(!code)continue;
   const country=countries.includes(row.country)?row.country:(countries.includes(canonical?.country)?canonical.country:'');
   const mode=modes.includes(row.mode)?row.mode:(modes.includes(canonical?.mode)?canonical.mode:'');
   // Keep the trip visible even if a legacy shipment is missing source/mode;
   // the accounting form can then complete those fields manually.
   const key=[code,country,mode].join('|');
   if(!unique.has(key))unique.set(key,{code,country,mode,date:canonical?.arrival_date||'لم يُحدد',step:Number(canonical?.step||0)});
  }
  return json({customer,readOnly:true,trips:[...unique.values()]});
 }
 // Bulk reads for the accounting system: one request per screen instead of one per customer,
 // which keeps it under the Workers free-plan subrequest limit.
 if(route==='/api/integration/trip-shipments'&&method==='GET'){
  const trip=cleanCode(url.searchParams.get('trip'));
  if(!trip||!(await verifyAccountingBridgePayload(req,'trip-shipments.'+trip)))fail(401,'طلب الربط غير مصادق عليه.');
  const [owners,rows]=await Promise.all([integrationCustomerOwners(db),allRows(db,'sb_shipments?select=id,customer_code,country,mode,weight,unit,trip,category,ship_date,step,updated_at&trip=ilike.'+encodeURIComponent(trip)+'&order=id')]);
  const groups=new Map();
  for(const s of rows){
   const owner=owners.get(String(s.customer_code||'').trim().toUpperCase());
   if(!owner||!countries.includes(s.country))continue;
   const key=owner.code+'|'+s.country;
   if(!groups.has(key))groups.set(key,{code:owner.code,name:owner.name,country:s.country,shipments:[]});
   groups.get(key).shipments.push({tracking:s.id,customer:s.customer_code,country:s.country,mode:s.mode,weight:Number(s.weight),unit:s.unit,category:s.category||'عام',shipDate:s.ship_date||null,step:Number(s.step||0),status:states[Number(s.step||0)]||states[0],updatedAt:s.updated_at});
  }
  return json({trip,readOnly:true,customers:[...groups.values()]});
 }
 if(route==='/api/integration/trips-index'&&method==='GET'){
  if(!(await verifyAccountingBridgePayload(req,'trips-index')))fail(401,'طلب الربط غير مصادق عليه.');
  const [owners,rows,tripRows]=await Promise.all([integrationCustomerOwners(db),allRows(db,'sb_shipments?select=customer_code,trip,country,mode&order=trip,country,mode'),allRows(db,'sb_trips?select=trip_code,country,mode,arrival_date,step&order=trip_code,country,mode')]);
  const normalizeTrip=value=>{
   const raw=String(value||'').trim().toUpperCase();
   const tokens=raw.match(/[A-Z0-9]+(?:-[A-Z0-9]+)*/g)||[];
   return (tokens.find(token=>/\d/.test(token))||tokens.at(-1)||raw).trim();
  };
  const tripByCode=new Map(tripRows.map(row=>[normalizeTrip(row.trip_code),row]));
  const unique=new Map();
  for(const row of rows){
   const owner=owners.get(String(row.customer_code||'').trim().toUpperCase());
   const rawTrip=String(row.trip||'').trim();
   if(!owner||!rawTrip||rawTrip==='لم تُحدد')continue;
   const code=normalizeTrip(rawTrip),canonical=tripByCode.get(code);
   if(!code)continue;
   const country=countries.includes(row.country)?row.country:(countries.includes(canonical?.country)?canonical.country:'');
   const mode=modes.includes(row.mode)?row.mode:(modes.includes(canonical?.mode)?canonical.mode:'');
   const key=[code,country,mode].join('|');
   if(!unique.has(key))unique.set(key,{code,country,mode,date:canonical?.arrival_date||'لم يُحدد',step:Number(canonical?.step||0),customerCodes:[]});
   const trip=unique.get(key);
   if(!trip.customerCodes.includes(owner.code))trip.customerCodes.push(owner.code);
  }
  return json({readOnly:true,trips:[...unique.values()]});
 }
 if(route==='/api/integration/customers'&&method==='GET'){
  if(!(await verifyAccountingBridgePayload(req,'customers')))fail(401,'طلب الربط غير مصادق عليه.');
  const rows=await allRows(db,'sb_accounts?select=code,name&role=eq.customer&active=eq.true&order=code');
  return json({readOnly:true,customers:rows.map(row=>({code:trackingCustomerCode(row),name:String(row.name||row.code),accountingCode:cleanCode(row.code)}))});
 }
 // Accounting opens the tracking account of a new customer. An existing account is never changed.
 if(route==='/api/integration/customers'&&method==='POST'){
  const b=await body(req),fields=[b.code,b.name,b.phone,b.password];
  if(fields.some(x=>typeof x!=='string')||!(await verifyAccountingBridgePayload(req,'customer-create.'+digest(JSON.stringify(fields)))))fail(401,'طلب الربط غير مصادق عليه.');
  const code=cleanCode(b.code),name=text(b.name),phone=b.phone.trim();
  if(code==='LN-'||!trackingCodePattern.test(code))fail(400,'كود الزبون غير صالح.');
  if(!/^[+]?[0-9 ()-]{6,25}$/.test(phone))fail(400,'أدخل رقم هاتف صحيح.');
  const secret=firstPasswordHash(b.password);
  const taken=[...await db('sb_accounts?select=code&code=eq.'+encodeURIComponent(code)),...await db('sb_accounts?select=code&role=eq.customer&name=ilike.'+encodeURIComponent(code))];
  if(taken.length)return json({ok:true,created:false});
  db.setActor('ACCOUNTING');
  try{await db('sb_accounts','POST',{code,name,role:'customer',phone,...secret})}catch(e){if(e.status===409)return json({ok:true,created:false});throw e}
  return json({ok:true,created:true},201);
 }
 if(route==='/api/bootstrap'&&method==='GET')return json({needsSetup:false,requiresSetupKey:true});
 if(route==='/api/setup')fail(403,'إنشاء الحسابات متاح من الإدارة فقط.');
 if(route==='/api/login'&&method==='POST'){
  const b=await body(req),code=loginCode(b.code);
  for(const key of ['ip:'+digest(req.headers.get('CF-Connecting-IP')||'unknown'),'account:'+code])if(!await db('rpc/sb_login_attempt','POST',{p_key:key}))fail(429,'محاولات كثيرة. انتظر دقيقة وأعد المحاولة.');
  if(typeof b.password!=='string'||b.password.length>128)fail(401,'الكود أو كلمة المرور غير صحيحة.');
  let [u]=await db('sb_accounts?code=eq.'+encodeURIComponent(code));
  // Customers know their public LN code; older accounts keep it in the name field.
  if(!u&&trackingCodePattern.test(code)){const byName=await db('sb_accounts?role=eq.customer&name=eq.'+encodeURIComponent(code));if(byName.length===1)u=byName[0];}
  const stored=Buffer.from(u?.password_hash||'00'.repeat(64),'hex');
  const matched=passwordSpellings(b.password).findIndex(p=>{const c=scryptSync(p,u?.salt||'invalid-account',64);return c.length===stored.length&&timingSafeEqual(c,stored)});
  const device=(req.headers.get('User-Agent')||'').match(/iPhone|iPad|Android|Windows|Macintosh/)?.[0]||'other';
  const note=(action,data)=>db('sb_audit','POST',{actor:code,entity:'login',entity_id:code,action,after_data:{...data,typedCode:String(b.code??'').slice(0,40),device}}).catch(()=>{});
  if(!u||!u.active||matched<0){await note('LOGIN_FAILED',{reason:!u?'no_account':!u.active?'inactive':'wrong_password',...passwordShape(b.password)});fail(401,'الكود أو كلمة المرور غير صحيحة.');}
  if(matched>0||u.code!==String(b.code??''))await note('LOGIN_RESCUED',{variant:['same','cleaned','arabic_digits'][matched],...passwordShape(b.password)});
  const token=randomBytes(32).toString('hex');
  await db('sb_sessions?expires_at=lt.'+encodeURIComponent(new Date().toISOString()),'DELETE');
  await db('sb_sessions','POST',{token_hash:digest(token),account_code:u.code,account_salt:u.salt,expires_at:new Date(Date.now()+28800000).toISOString()});
  return json(publicUser(u),200,{'Set-Cookie':cookie(token)});
 }
 if(route.startsWith('/api/')){
  const token=(req.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('salla_session='))?.slice(14)||'';
  if(!/^[a-f0-9]{64}$/.test(token))fail(401,'سجّل الدخول للمتابعة.');
  const [session]=await db('sb_sessions?token_hash=eq.'+digest(token)+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString()));
  const [u]=session?await db('sb_accounts?code=eq.'+encodeURIComponent(session.account_code)):[];
  if(!u?.active||u.salt!==session.account_salt)fail(401,'سجّل الدخول للمتابعة.');
  db.setActor(u.code);
  if(mustChangePassword(u)){
   if(route==='/api/state'&&method==='GET')return json({user:{code:u.code,name:u.name,role:u.role,mustChangePassword:true},users:[],trips:[],shipments:[]});
   if(!['/api/me/password','/api/logout'].includes(route))fail(403,'غيّر كلمة المرور أولًا.');
  }
  const serviceResponse=await customerServices({req,env,db,u,url,body,json,fail,cleanCode,validUuid,text});
  if(serviceResponse)return serviceResponse;
  const newSession=async(code,salt)=>{const fresh=randomBytes(32).toString('hex');await db('sb_sessions','POST',{token_hash:digest(fresh),account_code:code,account_salt:salt,expires_at:new Date(Date.now()+28800000).toISOString()});return cookie(fresh)};
  const accountResponse=await customerAccount({req,db,u,url,body,json,fail,checkPassword,hashPassword:passwordHash,cleanPassword,newSession,firstTime:mustChangePassword(u)});
  if(accountResponse)return accountResponse;
  const admin=()=>{if(u.role!=='admin')fail(403,'هذه العملية للإدارة فقط.')};
  const manager=()=>{if(!['admin','staff','warehouse'].includes(u.role))fail(403,'هذه العملية للإدارة وموظفي الشحن فقط.')};
  const accountant=()=>{if(!['admin','accountant'].includes(u.role))fail(403,'هذه العملية للإدارة والمحاسب فقط.')};
  if(route==='/api/logout'&&method==='POST'){await db('sb_sessions?token_hash=eq.'+digest(token),'DELETE');return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
  if(route==='/api/state'&&method==='GET'){
   const users=u.role==='customer'?[publicUser(u)]:(await allRows(db,'sb_accounts?select=code,name,role,active,phone,whatsapp_opt_in&order=code'+(u.role!=='admin'?'&role=eq.customer':''))).map(publicUser);
   const me=publicUser(u);
   if(u.role==='customer')me.profile=await loadProfile(db,u.code);
   else if(['admin','staff'].includes(u.role)){const profiles=await loadProfiles(db);users.forEach(x=>{if(profiles.has(x.code))x.profile=profiles.get(x.code)})}
   const rows=await allRows(db,'sb_shipments?order=created_at.desc,id'+(u.role==='customer'?'&customer_code=ilike.'+encodeURIComponent(u.code):''));
   const trips=u.role==='customer'?[]:await allRows(db,'sb_trips?order=created_at.desc,trip_code,country,mode');
   const counts=new Map();rows.forEach(s=>{const key=[s.trip,s.country,s.mode].join('|');counts.set(key,(counts.get(key)||0)+1)});
   return json({user:me,users,trips:trips.map(t=>({...publicTrip(t),shipmentCount:counts.get([t.trip_code,t.country,t.mode].join('|'))||0})),shipments:rows.map(s=>({id:s.id,customer:s.customer_code,country:s.country,mode:s.mode,weight:s.weight+' '+s.unit,weightValue:Number(s.weight),actualWeight:s.actual_weight==null?null:Number(s.actual_weight),unit:s.unit,trip:s.trip,date:s.ship_date||'لم يُحدد',step:Number(s.step),status:states[Number(s.step)]||states[0],...(n=>({photoCount:n,hasPhoto:n>0,hasPhoto2:n>1}))(photoList(s).length),category:s.category||'عام',updatedAt:s.updated_at}))});
  }
  if(route==='/api/users'&&method==='POST'){
   const b=await body(req);
   if(u.role!=='admin'&&!(u.role==='warehouse'&&b.role==='customer'))fail(403,'موظف المخزن يمكنه إضافة زبائن فقط؛ إدارة حسابات الموظفين للمدير.');
   const code=cleanCode(b.code),name=text(b.name),phone=String(b.phone||'').trim();
   if(code==='LN-')fail(400,'أدخل كود زبون كاملًا؛ LN- مخصص للشحنات مجهولة المالك.');
   if(!['customer','staff','warehouse','accountant'].includes(b.role))fail(400,'نوع الحساب غير صالح.');
   if((b.role==='customer'&&!phone)||(phone&&!/^\+?[0-9 ()-]{6,25}$/.test(phone)))fail(400,'أدخل رقم هاتف صحيح.');
   await db('sb_accounts','POST',{code,name,role:b.role,phone,...passwordHash(b.password)});return json({ok:true},201);
  }
  if(route.startsWith('/api/users/')&&method==='PATCH'){
   admin();const code=cleanCode(decodeURIComponent(route.slice(11))),b=await body(req),[target]=await db('sb_accounts?code=eq.'+encodeURIComponent(code));
   if(!target)fail(404,'الحساب غير موجود.');if(target.role==='admin')fail(400,'لا يمكن تعديل حساب الإدارة من هذه الشاشة.');
   let changes;if(b.password!==undefined)changes=passwordHash(b.password);else if(typeof b.active==='boolean')changes={active:b.active};else if(typeof b.name==='string'||b.phone!==undefined){const name=b.name===undefined?target.name:text(b.name,100),phone=b.phone===undefined?String(target.phone||'').trim():String(b.phone||'').trim();if(target.role==='customer'&&!phone)fail(400,'أدخل رقم هاتف صحيح للزبون.');if(phone&&!/^\+?[0-9 ()-]{6,25}$/.test(phone))fail(400,'أدخل رقم هاتف صحيح.');changes={name,phone}}else if(['staff','warehouse','accountant'].includes(b.role)&&target.role!=='customer')changes={role:b.role};else fail(400,'التعديل غير صالح.');
   await db('sb_accounts?code=eq.'+encodeURIComponent(code),'PATCH',changes);await db('sb_sessions?account_code=eq.'+encodeURIComponent(code),'DELETE');return json({ok:true});
  }
  if(route==='/api/trips'&&method==='POST'){
   manager();const b=await body(req),trip=cleanCode(b.trip||b.code),country=b.country,mode=b.mode,date=validDate(b.date,true);
   if(!countries.includes(country)||!modes.includes(mode))fail(400,'الدولة أو نوع الشحن غير صالح.');
   await db('sb_trips','POST',{trip_code:trip,country,mode,arrival_date:date,step:0});return json({ok:true},201);
  }
  if(route==='/api/shipments'&&method==='POST'){
   manager();const b=await body(req);
   if(cleanCode(b.customer)==='LN-'){
    const row=importRow({...b,action:'unknown'});
    const result=await db('rpc/sb_import_with_unknowns','POST',{p_rows:[row],p_trip:cleanCode(b.trip),p_country:b.country,p_mode:b.mode});
    const unknown=result.unknownRows[0];
    return json({ok:true,unknown:true,id:unknown.id,updatedAt:unknown.updatedAt,existing:result.unknownExisting>0},201);
   }
   const values=await shipmentValues(db,b);
   if(values.trip==='لم تُحدد')fail(400,'اختر رحلة محفوظة قبل إضافة الشحنة.');
   await db('sb_shipments','POST',values);return json({ok:true},201);
  }
  if(route==='/api/trips/status'&&method==='PATCH'){
   manager();const b=await body(req),trip=cleanCode(b.trip),country=b.country,mode=b.mode;
   if(!countries.includes(country)||!modes.includes(mode))fail(400,'اختر رحلة ودولة ونوع شحن صالحين.');
   if(!Number.isInteger(b.step)||b.step<0||b.step>4)fail(400,'حالة غير صالحة.');
   const date=b.date===undefined?null:validDate(b.date);
   const tripRow=await getTrip(db,trip,country,mode);if(!tripRow)fail(404,'الرحلة غير موجودة.');
   const updatedCount=await db('rpc/sb_trip_update','POST',{p_trip:trip,p_country:country,p_mode:mode,p_step:b.step,p_date:date});
   return json({ok:true,updatedCount});
  }
  if(route==='/api/trips/code'&&method==='PATCH'){
   admin();const b=await body(req),trip=cleanCode(b.trip),newTrip=cleanCode(b.newTrip),country=b.country,mode=b.mode;
   if(!countries.includes(country)||!modes.includes(mode))fail(400,'اختر رحلة ودولة ونوع شحن صالحين.');
   if(trip===newTrip)fail(400,'الرقم الجديد نفس رقم الرحلة الحالي.');
   const old=await getTrip(db,trip,country,mode);if(!old)fail(404,'الرحلة غير موجودة.');
   if(await getTrip(db,newTrip,country,mode))fail(409,'فيه رحلة بنفس الرقم والدولة ونوع الشحن.');
   // Create the new trip, move every record to it, then drop the old one; undo on failure.
   const {id:_id,...copy}=old;await db('sb_trips','POST',{...copy,trip_code:newTrip});
   const where=code=>'trip=eq.'+encodeURIComponent(code)+'&country=eq.'+encodeURIComponent(country)+'&mode=eq.'+encodeURIComponent(mode);
   const move=async(from,to)=>{
    // Notifications move first so the shipment trigger updates them instead of sending new WhatsApp messages.
    await db('sb_notifications?'+where(from),'PATCH',{trip:to});
    await db('sb_reconciliations?'+where(from),'PATCH',{trip:to});
    return await db('sb_shipments?'+where(from),'PATCH',{trip:to});
   };
   try{
    const moved=await move(trip,newTrip);
    await db(filter('sb_trips',{trip_code:trip,country,mode}),'DELETE');
    return json({ok:true,movedCount:(moved||[]).length});
   }catch(error){
    await move(newTrip,trip).catch(()=>{});await db(filter('sb_trips',{trip_code:newTrip,country,mode}),'DELETE').catch(()=>{});
    throw error;
   }
  }
  if(route==='/api/shipments/import'&&method==='POST'){
   manager();const b=await body(req);if(!Array.isArray(b.rows)||b.rows.length<1||b.rows.length>1000)fail(400,'اختر من 1 إلى 1000 شحنة.');
   const rows=b.rows.map(importRow);
   if(new Set(rows.map(r=>r.id)).size!==rows.length)fail(400,'شحنات مكررة داخل الدفعة.');
   return json(await db('rpc/sb_import_with_unknowns','POST',{p_rows:rows,p_trip:cleanCode(b.trip),p_country:b.country,p_mode:b.mode}));
  }
  if(route==='/api/shipments/bulk'&&method==='POST'){
   manager();const b=await body(req);if(!['transfer','status'].includes(b.kind)||!Array.isArray(b.ids)||b.ids.length<1||b.ids.length>1000)fail(400,'اختيار غير صالح.');
   const rows=b.ids.map(r=>{if(!r.updatedAt||Number.isNaN(Date.parse(r.updatedAt)))fail(400,'حدّث البيانات قبل التعديل.');return {id:cleanCode(r.id),updatedAt:r.updatedAt}});
   return json(await db('rpc/sb_operations_batch','POST',{p_kind:b.kind,p_rows:rows,p_trip:b.kind==='transfer'?cleanCode(b.trip):null,p_country:b.country||null,p_mode:b.mode||null,p_step:b.kind==='status'?b.step:null}));
  }
  if(route==='/api/audit'&&method==='GET'){
   admin();const before=url.searchParams.get('before');if(before&&!/^\d+$/.test(before))fail(400,'مؤشر غير صالح.');
   return json(await db('sb_audit?order=id.desc&limit=100'+(before?'&id=lt.'+before:'')+(url.searchParams.get('entity')?'&entity_id=eq.'+encodeURIComponent(cleanCode(url.searchParams.get('entity'))):'')));
  }
  if(route==='/api/reconciliations'&&method==='GET'){
   if(u.role==='customer')fail(403,'تقارير المخزن للموظفين فقط.');const trip=cleanCode(url.searchParams.get('trip')),country=url.searchParams.get('country'),mode=url.searchParams.get('mode');return json(await db(filter('sb_reconciliations',{trip,country,mode})+'&order=created_at.desc&limit=5'));
  }
  if(route==='/api/reconciliations'&&method==='POST'){
   manager();const b=await body(req);if(!Array.isArray(b.scanned)||b.scanned.length<1||b.scanned.length>2000)fail(400,'قائمة المسح غير صالحة.');return json(await db('rpc/sb_save_reconciliation','POST',{p_trip:cleanCode(b.trip),p_country:b.country,p_mode:b.mode,p_scanned:[...new Set(b.scanned.map(cleanCode))]}),201);
  }
  if(route==='/api/notifications'&&method==='GET'){
   return json(await db('sb_notifications?order=updated_at.desc&limit=200'+(u.role==='customer'?'&customer_code=ilike.'+encodeURIComponent(u.code):'')));
  }
  if(route==='/api/notifications/read'&&method==='POST'){
   if(u.role!=='customer')fail(403,'تأكيد القراءة من حساب الزبون نفسه.');
   const b=await body(req);if(!validUuid(b.id))fail(400,'إشعار غير صالح.');const query='sb_notifications?id=eq.'+b.id+(u.role==='customer'?'&customer_code=ilike.'+encodeURIComponent(u.code):'');await db(query,'PATCH',{read_at:new Date().toISOString()});return json({ok:true});
  }
  if(route==='/api/notifications/consent'&&method==='POST'){
   if(u.role!=='customer')fail(403,'موافقة الإشعارات من حساب الزبون نفسه.');const b=await body(req);if(typeof b.enabled!=='boolean')fail(400,'اختيار غير صالح.');await db(filter('sb_accounts',{code:u.code}),'PATCH',{whatsapp_opt_in:b.enabled});return json({ok:true});
  }
  if(route==='/api/billing'&&method==='GET'){
   if(!['admin','accountant','customer'].includes(u.role))fail(403,'هذه البيانات للمحاسب والإدارة والزبون المعني فقط.');
   const invoices=await allRows(db,'sb_invoices?order=number.desc'+(u.role==='customer'?'&customer_code=ilike.'+encodeURIComponent(u.code):''));
   const payments=await allRows(db,'sb_payments?select=*,sb_invoices!inner(customer_code)&order=created_at,id'+(u.role==='customer'?'&sb_invoices.customer_code=ilike.'+encodeURIComponent(u.code):''));
   return json({invoices,payments:payments.map(({sb_invoices,...p})=>p),rates:u.role==='customer'?[]:await allRows(db,'sb_rates?order=country,mode,category'),billed:invoices.flatMap(i=>i.lines.map(l=>l.id))});
  }
  if(route==='/api/billing/rates'&&method==='POST'){
   accountant();const b=await body(req),rate=Number(b.rate);if(!countries.includes(b.country)||!modes.includes(b.mode)||!currencies.includes(b.currency)||!['كجم','متر مكعب'].includes(b.unit)||!Number.isFinite(rate)||rate<=0||rate>1000000)fail(400,'أدخل سعرًا ووحدة وعملة صحيحة.');
   await db('sb_rates?on_conflict=country,mode,category','POST',{country:b.country,mode:b.mode,category:text(b.category,80),unit:b.unit,currency:b.currency,rate,updated_at:new Date().toISOString()});return json({ok:true});
  }
  if(route==='/api/billing/invoices'&&method==='POST'){
   accountant();const b=await body(req);if(!validUuid(b.requestId)||!Array.isArray(b.ids)||b.ids.length<1||b.ids.length>1000||!currencies.includes(b.currency)||!currencies.includes(b.settlementCurrency)||!Number.isFinite(Number(b.exchangeRate))||Number(b.exchangeRate)<=0||Number(b.exchangeRate)>1000000)fail(400,'بيانات الفاتورة غير صالحة.');
   const ids=b.ids.map(r=>{if(!r.updatedAt||!r.rateUpdatedAt||Number.isNaN(Date.parse(r.updatedAt))||Number.isNaN(Date.parse(r.rateUpdatedAt)))fail(400,'راجع الشحنات والأسعار أولًا.');return {id:cleanCode(r.id),updatedAt:r.updatedAt,rateUpdatedAt:r.rateUpdatedAt}});
   return json(await db('rpc/sb_issue_invoice','POST',{p_customer:cleanCode(b.customer),p_ids:ids,p_currency:b.currency,p_settlement_currency:b.settlementCurrency,p_exchange_rate:Number(b.exchangeRate),p_request:b.requestId}),201);
  }
  if(route==='/api/billing/payments'&&method==='POST'){
   accountant();const b=await body(req),amount=Number(b.amount);if(!validUuid(b.id)||!validUuid(b.invoice)||!Number.isFinite(amount)||amount<=0)fail(400,'المبلغ أو الفاتورة غير صالح.');return json(await db('rpc/sb_record_payment','POST',{p_id:b.id,p_invoice:b.invoice,p_amount:amount,p_note:String(b.note||'').trim().slice(0,250)}),201);
  }
  if(route==='/api/whatsapp/status'&&method==='GET'){
   admin();return json({enabled:env.WHATSAPP_ENABLED==='true',configured:!!(env.WHATSAPP_TOKEN&&env.WHATSAPP_PHONE_NUMBER_ID&&env.WHATSAPP_TEMPLATE&&env.WHATSAPP_GRAPH_VERSION),sender:'+218920591247',template:env.WHATSAPP_TEMPLATE||null});
  }
  const match=route.match(/^\/api\/shipments\/([A-Za-z0-9-]+)(\/photo2|\/photo(?:\/[0-9]+)?)?$/);
  if(match){
   const oldId=cleanCode(decodeURIComponent(match[1])),[s]=await db('sb_shipments?id=eq.'+encodeURIComponent(oldId));
   if(!s||(u.role==='customer'&&s.customer_code!==u.code))fail(404,'الشحنة غير موجودة.');
   const slot=match[2]?photoSlot(match[2]):0;
   if(match[2]&&!slot)fail(404,'لا توجد صورة.');
   if(match[2]&&method==='GET'){
    const photo=photoList(s)[slot-1];if(!photo)fail(404,'لا توجد صورة.');const object=await env.SHIPMENT_PHOTOS.get(photo.key);if(!object)fail(404,'لا توجد صورة.');
    return new Response(object.body,{headers:{'Content-Type':object.httpMetadata?.contentType||'application/octet-stream','Cache-Control':'no-store'}});
   }
   manager();
   if(!match[2]&&method==='PATCH'){
    const b=await body(req),values=await shipmentValues(db,b,s);await db('sb_shipments?id=eq.'+encodeURIComponent(oldId),'PATCH',values);return json({ok:true});
   }
   if(!match[2]&&method==='DELETE'){
    if(!['admin','staff'].includes(u.role))fail(403,'حذف الشحنات للإدارة والموظف المسؤول فقط.');
    await db('sb_shipments?id=eq.'+encodeURIComponent(oldId),'DELETE');return json({ok:true});
   }
   if(match[2]&&method==='DELETE'){
    // Takes the photo off the shipment; the stored file is kept, like a replaced photo.
    const list=photoList(s);if(!list[slot-1])fail(404,'لا توجد صورة.');list.splice(slot-1,1);
    await db('sb_shipments?id=eq.'+encodeURIComponent(s.id),'PATCH',photoColumns(list,{second:true}));return json({ok:true,photoCount:list.length});
   }
   if(match[2]&&method==='POST'){
    if(!env.SHIPMENT_PHOTOS)fail(503,'تخزين الصور قيد التجهيز.');
    const list=photoList(s);if(slot>list.length+1)fail(400,list.length>=MAX_PHOTOS?'الحد الأقصى '+MAX_PHOTOS+' صور للشحنة.':'رقم الصورة غير صالح.');
    const b=await body(req),img=decodePhoto(b.photo);if(img.error)fail(400,img.error);
    const key='shipments/'+s.id+'/'+randomBytes(24).toString('hex');
    if(!await db('rpc/sb_reserve_photo','POST',{p_key:key,p_bytes:img.bytes.length}))fail(409,'وصل التخزين إلى الحد المتاح. تواصل مع الإدارة.');
    await env.SHIPMENT_PHOTOS.put(key,img.bytes,{httpMetadata:{contentType:img.type}});
    const next=withPhoto(list,slot,{key,bytes:img.bytes.length});
    await db('sb_shipments?id=eq.'+encodeURIComponent(s.id),'PATCH',photoColumns(next,{second:true}));
    return json({ok:true,photoCount:next.length});
   }
  }
  fail(404,'المسار غير موجود.');
 }
 const allowed=['/','/index.html','/live-client.js','/operations.mjs','/ops-core.mjs','/operations.css','/customer-services.mjs','/customer-services.css','/import-worker.js','/vendor/xlsx.full.min.js','/vendor/SHEETJS-LICENSE.txt','/vendor/zxing-browser.min.js','/vendor/ZXING-LICENSE.txt','/manifest.webmanifest','/sw.js','/offline.html','/offline','/icon-192.svg','/icon-512.svg','/icon-192.png','/icon-512.png','/icon-maskable-512.png','/privacy.html','/delete-account.html','/privacy','/delete-account','/.well-known/assetlinks.json','/salla-logo-final.png','/login-scene.css','/app-theme.css','/logo-3d.webp','/logo-3d-edge.webp'];
 if(!allowed.includes(route)||!['GET','HEAD'].includes(method))fail(404,'الصفحة غير موجودة.');
 return env.ASSETS.fetch(req);
}

export default {async fetch(req,env){let response;try{response=await handle(req,env)}catch(e){response=json({error:e.status?e.message:'تعذّر إكمال العملية.'},e.status||500)}
 const r=new Response(response.body,response);r.headers.set('X-Content-Type-Options','nosniff');r.headers.set('X-Frame-Options','DENY');r.headers.set('Referrer-Policy','no-referrer');r.headers.set('Cache-Control','no-store');r.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");return r;
 }};
