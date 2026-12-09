import {photoList,photoSlot,decodePhoto,MAX_PHOTOS} from './photos.mjs';

// Called only AFTER session verification and db.setActor in the Worker.
export async function customerServices({req,env,db,u,url,body,json,fail,cleanCode,validUuid,text}) {
 const route=url.pathname,method=req.method;
 if(!route.startsWith('/api/unknown-shipments')&&!route.startsWith('/api/delivery-requests'))return null;
 const internal=()=>{if(!['admin','staff','warehouse'].includes(u.role))fail(403,'الشحنات مجهولة المالك قائمة داخلية للموظفين فقط.')};
 const delivery=()=>{if(!['admin','staff','warehouse','customer'].includes(u.role))fail(403,'طلبات التوصيل للإدارة وموظفي الشحن والمخزن والزبون المعني فقط.')};
 const uuid=v=>{if(!validUuid(v))fail(400,'رقم العملية غير صالح.');return v.toLowerCase()};
 const expected=v=>{if(typeof v!=='string'||Number.isNaN(Date.parse(v)))fail(400,'حدّث القائمة قبل المتابعة.');return v};
 const optional=(v,max)=>v==null||v===''?'':text(v,max);
 const realTracking=v=>{const id=cleanCode(v);if(id==='LN-')fail(400,'أدخل رقم التتبع الحقيقي، وليس كودًا ناقصًا.');return id};
 // PostgREST may serialize a composite RPC result as a one-row array.
 const one=value=>{const r=Array.isArray(value)?value[0]:value;if(!r||typeof r!=='object')fail(503,'تعذّر تأكيد نتيجة الحفظ؛ حدّث القائمة قبل المحاولة.');return r};
 const unknownPublic=value=>{const row=one(value),n=photoList(row).length;const {photo_key,photo_bytes,photos,...rest}=row;return {...rest,hasPhoto:n>0,photoCount:n}};
 // Stable bounded pagination; client cannot supply arbitrary PostgREST filters.
 const page=(table,statuses)=>{
  const status=url.searchParams.get('status')||'',offset=Number(url.searchParams.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000||status&&!statuses.includes(status))fail(400,'فلتر القائمة غير صالح.');
  return table+'?order=created_at.desc,id&limit=51&offset='+offset+(status?'&status=eq.'+status:'');
 };
 const result=rows=>({rows:rows.slice(0,50),hasMore:rows.length>50});
 if(route==='/api/unknown-shipments/trips'){
  // The trips that have unknown-owner shipments, with how many each, for the trip tabs of the list.
  internal();if(method!=='GET')fail(405,'العملية غير مدعومة.');
  const status=url.searchParams.get('status')||'';if(status&&!['unresolved','linked'].includes(status))fail(400,'فلتر القائمة غير صالح.');
  const rows=await db('sb_unknown_shipments?select=intake_data&limit=20000'+(status?'&status=eq.'+status:''));
  const groups=new Map();for(const r of rows){const d=r.intake_data||{},trip=d.trip?String(d.trip):'',key=trip?trip+'|'+(d.mode||''):'';if(!groups.has(key))groups.set(key,{trip,mode:trip?String(d.mode||''):'',country:trip?String(d.country||''):'',count:0});groups.get(key).count++}
  return json({total:rows.length,groups:[...groups.values()]});
 }
 if(route==='/api/unknown-shipments'){
  internal();
  if(method==='GET'){
   // Search by tracking number: letters, digits and dashes only, so the value cannot add PostgREST filters.
   const q=String(url.searchParams.get('q')||'').trim().toUpperCase().replace(/\s+/g,'');
   if(q&&!/^[A-Z0-9-]{1,40}$/.test(q))fail(400,'رقم التتبع للبحث فيه حروف وأرقام وشرطة فقط.');
   // Trip filter (owner 2026-12-09: the list is split by trip). trip=none means rows registered without a trip.
   // A search looks in every trip, so the trip filter is ignored while searching.
   const trip=String(url.searchParams.get('trip')||''),mode=String(url.searchParams.get('mode')||'');
   if(trip&&trip!=='none'&&!/^[A-Za-z0-9-]{1,20}$/.test(trip)||mode&&!['جوي','بحري'].includes(mode))fail(400,'فلتر الرحلة غير صالح.');
   const byTrip=q||!trip?'':trip==='none'?'&intake_data->>trip=is.null':'&intake_data->>trip=eq.'+trip+(mode?'&intake_data->>mode=eq.'+encodeURIComponent(mode):'');
   const rows=await db(page('sb_unknown_shipments',['unresolved','linked'])+(q?'&tracking=ilike.*'+q+'*':'')+byTrip);return json({...result(rows),rows:rows.slice(0,50).map(unknownPublic)})}
  if(method==='POST'){
   const b=await body(req),description=text(b.description,600);
   if(description.length<3||typeof b.receivedOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.receivedOn)||Number.isNaN(Date.parse(b.receivedOn))||new Date(b.receivedOn).toISOString().slice(0,10)!==b.receivedOn)fail(400,'أدخل وصفًا وتاريخ استلام صحيحين.');
   const row=await db('rpc/sb_unknown_create','POST',{p_id:uuid(b.requestId),p_tracking:b.tracking?realTracking(b.tracking):null,p_description:description,p_received:b.receivedOn});
   return json(unknownPublic(row),201);
  }
 }
 const unknown=route.match(/^\/api\/unknown-shipments\/([0-9a-f-]+)\/(photo(?:\/[0-9]+)?|link)$/i);
 if(unknown){
  internal();const id=uuid(unknown[1]);
  if(unknown[2]==='link'&&method==='POST'){
   const b=await body(req),weight=Number(b.weight),confirmation=text(b.confirmation,600);
   if(b.confirmed!==true||confirmation.length<5||!Number.isFinite(weight)||weight<=0||weight>100000||!['كجم','متر مكعب'].includes(b.unit)||!['الصين','الإمارات','السعودية'].includes(b.country)||!['جوي','بحري'].includes(b.mode)||!Number.isInteger(b.step)||b.step<0||b.step>3)fail(400,'راجع بيانات الشحنة وأكد ملكية الزبون.');
   return json(await db('rpc/sb_unknown_link','POST',{p_id:id,p_expected:expected(b.updatedAt),p_data:{tracking:realTracking(b.tracking),customer:cleanCode(b.customer),trip:cleanCode(b.trip),country:b.country,mode:b.mode,weight,unit:b.unit,step:b.step,confirmed:true,confirmation}}));
  }
  if(unknown[2].startsWith('photo')){
   const slot=photoSlot('/'+unknown[2]);if(!slot)fail(404,'لا توجد صورة.');
   const [row]=await db('sb_unknown_shipments?id=eq.'+id);
   if(!row)fail(404,'الشحنة غير موجودة.');
   if(method==='GET'){
    const photo=photoList(row)[slot-1];
    if(!photo||!env.SHIPMENT_PHOTOS)fail(404,'لا توجد صورة.');
    const object=await env.SHIPMENT_PHOTOS.get(photo.key);if(!object)fail(404,'لا توجد صورة.');
    return new Response(object.body,{headers:{'Content-Type':object.httpMetadata?.contentType||'application/octet-stream','Cache-Control':'no-store'}});
   }
   if(method==='POST'){
    if(row.status!=='unresolved')fail(409,'تم ربط الشحنة؛ تُدار صورتها من الشحنات العادية.');
    if(!env.SHIPMENT_PHOTOS)fail(503,'تخزين الصور غير متاح الآن.');
    const b=await body(req),stamp=expected(b.updatedAt);
    if(stamp!==row.updated_at)fail(409,'تغيرت الشحنة؛ حدّث القائمة قبل رفع الصورة.');
    const count=photoList(row).length;if(slot>count+1)fail(400,count>=MAX_PHOTOS?'الحد الأقصى '+MAX_PHOTOS+' صور للشحنة.':'رقم الصورة غير صالح.');
    const img=decodePhoto(b.photo);if(img.error)fail(400,img.error);const bytes=img.bytes;
    const key='unknown/'+id+'/'+crypto.randomUUID();
    if(!await db('rpc/sb_reserve_photo','POST',{p_key:key,p_bytes:bytes.length}))fail(409,'وصل التخزين إلى الحد المتاح.');
    await env.SHIPMENT_PHOTOS.put(key,bytes,{httpMetadata:{contentType:img.type}});
    // Never delete an object on an uncertain DB response: it may already be referenced.
    return json(unknownPublic(await db('rpc/sb_unknown_photo_slot','POST',{p_id:id,p_slot:slot,p_key:key,p_bytes:bytes.length,p_expected:stamp})));
   }
  }
 }
 if(route==='/api/delivery-requests'){
  delivery();
  if(method==='GET'){
   const path=page('sb_delivery_requests',['pending','accepted','closed','cancelled']);
   return json(result(await db(path+(u.role==='customer'?'&customer_code=eq.'+encodeURIComponent(u.code):''))));
  }
  if(method==='POST'){
   if(u.role!=='customer')fail(403,'يُرسل طلب التوصيل من حساب الزبون نفسه.');
   const b=await body(req),phone=normalizePhone(b.phone),address=text(b.address,600),note=optional(b.note,300);
   if(!/^\+?[0-9]{8,15}$/.test(phone)||address.length<8)fail(400,'أدخل رقم هاتف صحيحًا وعنوانًا واضحًا يشمل المدينة والمنطقة.');
   if(!Array.isArray(b.ids)||b.ids.length<1||b.ids.length>100)fail(400,'اختر من 1 إلى 100 شحنة.');
   const ids=b.ids.map(realTracking);if(new Set(ids).size!==ids.length)fail(400,'قائمة الشحنات مكررة.');
   // Customer identity deliberately comes only from the authenticated DB actor.
   return json(one(await db('rpc/sb_delivery_create','POST',{p_id:uuid(b.requestId),p_ids:ids,p_phone:phone,p_address:address,p_note:note})),201);
  }
 }
 const request=route.match(/^\/api\/delivery-requests\/([0-9a-f-]+)$/i);
 if(request&&method==='PATCH'){
  delivery();const b=await body(req);
  if(!['accepted','closed','cancelled'].includes(b.status))fail(400,'حالة الطلب غير صالحة.');
  if(u.role==='customer'&&b.status!=='cancelled')fail(403,'يمكنك إلغاء طلبك قبل بدء التنسيق فقط.');
  return json(one(await db('rpc/sb_delivery_update','POST',{p_id:uuid(request[1]),p_status:b.status,p_note:u.role==='customer'?'':optional(b.note,600),p_expected:expected(b.updatedAt)})));
 }
 fail(404,'المسار غير موجود.');
}

export function normalizePhone(v){return typeof v==='string'?v.trim().replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.includes(c)?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[ ()-]/g,''):''}
