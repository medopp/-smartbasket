import test from 'node:test';import assert from 'node:assert/strict';import worker from '../_worker.js';
const env={SUPABASE_URL:'https://database.test',SUPABASE_SERVICE_ROLE_KEY:'TEST-ONLY',ASSETS:{fetch:async()=>new Response('asset')}};
let role='admin',calls=[];const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,opts={})=>{const u=new URL(url);assert.equal(u.origin,'https://database.test');calls.push({path:u.pathname+u.search,method:opts.method,body:opts.body&&JSON.parse(opts.body),headers:opts.headers});let value=[];
 if(u.pathname.endsWith('/sb_sessions'))value=[{account_code:'TEST-USER',account_salt:'salt'}];
 else if(u.pathname.endsWith('/sb_accounts'))value=[{code:'TEST-USER',name:'Test',active:true,role,salt:'salt',password_hash:'SECRET',phone:'+218900000000'}];
 else if(u.pathname.endsWith('/sb_shipments'))value=[{id:'TRACK-1',customer_code:'OTHER-USER',country:'الصين',mode:'جوي',weight:1,unit:'كجم',trip:'110',step:0,ship_date:'2026-09-23',photo_key:null,updated_at:'2026-09-11T20:00:00Z'}];
 else if(u.pathname.endsWith('/sb_operations_batch')||u.pathname.endsWith('/sb_import_with_unknowns'))value={created:1,updated:0,batchId:'TEST',unknownCreated:1,unknownExisting:0,unknownRows:[{id:'00000000-0000-4000-8000-000000000001',updatedAt:'2026-09-13T00:00:00Z'}]};
 return Response.json(value);
};
const req=(path,method='GET',data,origin='https://app.test')=>new Request('https://app.test'+path,{method,headers:{Cookie:'salla_session='+'a'.repeat(64),Origin:origin,'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify(data||{})});
const run=async(r,newRole='admin')=>{role=newRole;calls=[];return worker.fetch(r,env)};
test('CSRF: cross-origin write rejected before database access',async()=>{const r=await run(req('/api/shipments/import','POST',{},'https://evil.test'));assert.equal(r.status,403);assert.equal(calls.length,0)});
test('unauthenticated read rejected',async()=>{const r=await run(new Request('https://app.test/api/state'));assert.equal(r.status,401)});
test('customer cannot view another shipment image',async()=>assert.equal((await run(req('/api/shipments/TRACK-1/photo'),'customer')).status,404));
test('customer cannot import or read audit',async()=>{assert.equal((await run(req('/api/shipments/import','POST',{}),'customer')).status,403);assert.equal((await run(req('/api/audit'),'customer')).status,403)});
test('warehouse cannot delete shipments or change rates',async()=>{assert.equal((await run(req('/api/shipments/TRACK-1','DELETE',{}),'warehouse')).status,403);assert.equal((await run(req('/api/billing/rates','POST',{}),'warehouse')).status,403)});
test('accountant cannot edit shipments; staff cannot read money',async()=>{assert.equal((await run(req('/api/shipments/TRACK-1','PATCH',{step:1}),'accountant')).status,403);assert.equal((await run(req('/api/billing'),'staff')).status,403)});
test('customer billing reads are scoped server-side',async()=>{const r=await run(req('/api/billing'),'customer');assert.equal(r.status,200);assert.ok(calls.find(c=>c.path.includes('sb_invoices?')).path.includes('customer_code=ilike.TEST-USER'));assert.ok(calls.find(c=>c.path.includes('sb_payments?')).path.includes('sb_invoices.customer_code=ilike.TEST-USER'));assert.ok(!calls.some(c=>c.path.includes('sb_rates')))});
test('invalid and duplicate import rows rejected before transaction',async()=>{const b={trip:'110',country:'الصين',mode:'جوي',rows:[{id:'LN-',customer:'LN-',weight:1,unit:'كجم',action:'create'}]};assert.equal((await run(req('/api/shipments/import','POST',b))).status,400);b.rows[0].id='A100';b.rows.push(b.rows[0]);assert.equal((await run(req('/api/shipments/import','POST',b))).status,400);assert.ok(!calls.some(c=>c.path.includes('sb_import_with_unknowns')))});
test('placeholder import automatically routes even for older create clients',async()=>{const r=await run(req('/api/shipments/import','POST',{trip:'110',country:'الصين',mode:'جوي',rows:[{id:'A100',customer:'ln-',weight:1,unit:'كجم',action:'create'},{id:'A101',customer:'LN-0144',weight:2,unit:'كجم',action:'create'}]}));assert.equal(r.status,200);const writes=calls.filter(c=>c.method==='POST');assert.equal(writes.length,1);assert.ok(writes[0].path.endsWith('/sb_import_with_unknowns'));assert.equal(writes[0].body.p_rows[0].action,'unknown');assert.equal(writes[0].body.p_rows[1].action,'create')});
test('manual LN- creation returns internal photo destination; customer cannot use it',async()=>{const b={id:'MANUAL100',customer:'LN-',weight:'1.5',unit:'كجم',trip:'110',country:'الصين',mode:'جوي'};let r=await run(req('/api/shipments','POST',b));assert.equal(r.status,201);const value=await r.json();assert.equal(value.unknown,true);assert.equal(value.existing,false);assert.ok(value.id&&value.updatedAt);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal((await run(req('/api/shipments','POST',b),'customer')).status,403)});
test('cannot route complete codes to unknown or use placeholder for an ownership update',async()=>{for(const [customer,action] of [['LN-0144','unknown'],['LN-','update']]){const r=await run(req('/api/shipments/import','POST',{trip:'110',country:'الصين',mode:'جوي',rows:[{id:'A100',customer,action,weight:1,unit:'كجم',updatedAt:'2026-09-13'}]}));assert.equal(r.status,400);assert.ok(!calls.some(c=>c.method==='POST'))}});
test('validated import uses single transaction and authenticated actor',async()=>{const r=await run(req('/api/shipments/import','POST',{trip:'110',country:'الصين',mode:'جوي',rows:[{id:'A100',customer:'LN-0144',weight:1,unit:'كجم',action:'create'}]}));assert.equal(r.status,200);const writes=calls.filter(c=>c.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].headers['x-sb-actor'],'TEST-USER');assert.equal(writes[0].headers['x-sb-whatsapp'],'disabled')});
test('consent changes only the authenticated customer',async()=>{assert.equal((await run(req('/api/notifications/consent','POST',{enabled:true,code:'OTHER'}),'customer')).status,200);assert.ok(calls.find(c=>c.method==='PATCH').path.endsWith('code=eq.TEST-USER'))});
test('SQL, setup documents, and dispatcher code are not public assets',async()=>{for(const p of ['/db/operations.sql','/whatsapp/worker.mjs','/tests/database-rollback.sql'])assert.equal((await run(req(p))).status,404)});
test('offline page is served at both addresses (Pages redirects .html to the bare one)',async()=>{for(const p of ['/offline.html','/offline'])assert.equal((await run(req(p))).status,200)});
test('app ships self-hosted parser and scanner assets',async()=>{for(const p of ['/operations.mjs','/vendor/xlsx.full.min.js','/vendor/zxing-browser.min.js'])assert.equal((await run(req(p))).status,200)});
test('only the admin renames a trip; notifications move before shipments and the old trip goes last',async()=>{
 const b={trip:'110',country:'الصين',mode:'جوي',newTrip:'111'};
 for(const r of ['warehouse','staff','customer'])assert.equal((await run(req('/api/trips/code','PATCH',b),r)).status,403);
 const base=globalThis.fetch;
 globalThis.fetch=async(url,opts={})=>{const u=new URL(url);if(u.pathname.endsWith('/sb_trips')&&(opts.method||'GET')==='GET'){calls.push({path:u.pathname+u.search,method:'GET'});return Response.json(u.search.includes('trip_code=eq.110')?[{id:7,trip_code:'110',country:'الصين',mode:'جوي',arrival_date:'2026-11-01',step:2}]:[])}return base(url,opts)};
 try{
  assert.equal((await run(req('/api/trips/code','PATCH',{...b,newTrip:'110'}))).status,400);
  const r=await run(req('/api/trips/code','PATCH',b));assert.equal(r.status,200);assert.equal((await r.json()).movedCount,1);
  const writes=calls.filter(c=>c.method!=='GET').map(c=>c.method+' '+c.path.split('?')[0].split('/').pop());
  assert.deepEqual(writes,['POST sb_trips','PATCH sb_notifications','PATCH sb_reconciliations','PATCH sb_shipments','DELETE sb_trips']);
  const created=calls.find(c=>c.method==='POST').body;assert.equal(created.trip_code,'111');assert.equal(created.step,2);assert.equal(created.id,undefined);
  assert.ok(calls.find(c=>c.method==='PATCH'&&c.path.includes('sb_shipments')).path.includes('trip=eq.110'));
  assert.ok(calls.find(c=>c.method==='DELETE').path.includes('trip_code=eq.110'));
 }finally{globalThis.fetch=base}
});
test.after(()=>{globalThis.fetch=originalFetch});
test('login accepts Arabic digits, a trailing space and a bare customer number',async()=>{
 const {scryptSync}=await import('node:crypto');const hash=scryptSync('pass1234','salt',64).toString('hex');
 const base=globalThis.fetch;let seen=[],posts=[];
 globalThis.fetch=async(url,opts={})=>{const u=new URL(url);seen.push(u.pathname+u.search);if(u.pathname.endsWith('/sb_audit')){posts.push(JSON.parse(opts.body));return Response.json([])}if(u.pathname.endsWith('/sb_accounts'))return Response.json(u.search.includes('code=eq.LN-0252')?[{code:'LN-0252',name:'x',role:'customer',active:true,salt:'salt',password_hash:hash}]:[]);if(u.pathname.endsWith('/sb_login_attempt'))return Response.json(true);return Response.json([])};
 try{
  const login=(code,password)=>worker.fetch(new Request('https://app.test/api/login',{method:'POST',headers:{Origin:'https://app.test','Content-Type':'application/json'},body:JSON.stringify({code,password})}),env);
  for(const [code,pw] of [['LN-0252','pass1234'],['٢٥٢','pass١٢٣٤'],['ln-0252 ','pass1234 '],['252','pass1234'],['LN-0252','‏pass1234']])assert.equal((await login(code,pw)).status,200,code+' / '+pw);
  assert.ok(seen.some(p=>p.includes('sb_sessions')));seen=[];const r=await login('252','pass٩٩٩٩');assert.equal(r.status,401);
  const failed=posts.find(p=>p.action==='LOGIN_FAILED');assert.equal(failed.after_data.reason,'wrong_password');assert.equal(failed.after_data.arabicDigits,true);assert.ok(!JSON.stringify(failed).includes('٩٩٩٩'));
  assert.ok(posts.some(p=>p.action==='LOGIN_RESCUED'&&p.after_data.variant==='cleaned'));
 }finally{globalThis.fetch=base}
});
test('second photo: customer cannot view another shipment second photo; missing second photo is 404',async()=>{assert.equal((await run(req('/api/shipments/TRACK-1/photo2'),'customer')).status,404);assert.equal((await run(req('/api/shipments/TRACK-1/photo2'))).status,404)});
test('second photo upload is for managers only and writes photo2 columns, not the first photo',async()=>{assert.equal((await run(req('/api/shipments/TRACK-1/photo2','POST',{photo:'x'}),'customer')).status,404);const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(8)]);const put=[];const e2={...env,SHIPMENT_PHOTOS:{put:async k=>put.push(k)}};role='admin';calls=[];const r=await worker.fetch(req('/api/shipments/TRACK-1/photo2','POST',{photo:'data:image/png;base64,'+png.toString('base64')}),e2);assert.equal(r.status,200);const patch=calls.find(c=>c.method==='PATCH');assert.ok(patch.body.photo2_key&&!('photo_key' in patch.body));assert.equal(put.length,1)});
