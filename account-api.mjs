import {normalizePhone} from './customer-services-api.mjs';
// What a customer edits about themself. It lives in its own table, so the company's name, phone and code never change.
export const publicProfile=p=>({displayName:p?.display_name||'',phone2:p?.phone2||''});
// The app must keep working if the table is not there yet.
export const loadProfile=async(db,code)=>publicProfile((await db('sb_customer_profiles?code=eq.'+encodeURIComponent(code)).catch(()=>[]))?.[0]);
export const loadProfiles=async db=>{const rows=await db('sb_customer_profiles?select=code,display_name,phone2&limit=10000').catch(()=>[]);return new Map((rows||[]).map(r=>[r.code,publicProfile(r)]))};

export async function customerAccount({req,db,u,url,body,json,fail,checkPassword,hashPassword,cleanPassword,newSession,firstTime=false}){
 const route=url.pathname;
 if(route!=='/api/me'&&route!=='/api/me/password')return null;
 if(u.role!=='customer')fail(403,'هذه الصفحة للزبائن فقط.');
 if(route==='/api/me'&&req.method==='PATCH'){
  const b=await body(req);
  if(typeof b.displayName!=='string'||typeof b.phone2!=='string')fail(400,'البيانات غير صالحة.');
  const displayName=b.displayName.trim().replace(/\s+/g,' '),phone2=normalizePhone(b.phone2);
  if(displayName.length>60)fail(400,'الاسم طويل. الحد 60 حرفًا.');
  if(phone2&&!/^\+?[0-9]{6,20}$/.test(phone2))fail(400,'أدخل رقم هاتف صحيح.');
  const values={display_name:displayName||null,phone2:phone2||null,updated_at:new Date().toISOString()};
  const updated=await db('sb_customer_profiles?code=eq.'+encodeURIComponent(u.code),'PATCH',values);
  if(!updated?.length)await db('sb_customer_profiles','POST',{code:u.code,...values});
  return json({ok:true,profile:publicProfile(values)});
 }
 if(route==='/api/me/password'&&req.method==='POST'){
  const b=await body(req);
  if(!await db('rpc/sb_login_attempt','POST',{p_key:'password:'+u.code}))fail(429,'محاولات كثيرة. انتظر دقيقة وأعد المحاولة.');
  // At the first login the customer has just typed the starting password.
  if(!firstTime&&(typeof b.current!=='string'||b.current.length>128||!checkPassword(b.current,u)))fail(400,'كلمة المرور الحالية غير صحيحة.');
  if(typeof b.password!=='string'||b.password.length>128)fail(400,'كلمة المرور من 8 إلى 128 حرفًا.');
  const next=cleanPassword(b.password);
  if(next.length<8)fail(400,'كلمة المرور من 8 إلى 128 حرفًا.');
  if(checkPassword(next,u))fail(400,'كلمة المرور الجديدة هي نفسها الحالية.');
  const changes=hashPassword(next);
  await db('sb_accounts?code=eq.'+encodeURIComponent(u.code)+'&role=eq.customer','PATCH',changes);
  // Sign out every other device; this one gets a new session.
  await db('sb_sessions?account_code=eq.'+encodeURIComponent(u.code),'DELETE');
  return json({ok:true},200,{'Set-Cookie':await newSession(u.code,changes.salt)});
 }
 fail(405,'الطلب غير مدعوم.');
}
