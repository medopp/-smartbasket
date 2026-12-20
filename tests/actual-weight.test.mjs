import test from 'node:test';import assert from 'node:assert/strict';import worker from '../_worker.js';
// Real weight next to volumetric weight: stored only when sent, never cleared by clients that leave the field empty.
const env={SUPABASE_URL:'https://database.test',SUPABASE_SERVICE_ROLE_KEY:'TEST-ONLY',ASSETS:{fetch:async()=>new Response('asset')}};
let calls=[],oldActual=null;
globalThis.fetch=async(url,opts={})=>{const u=new URL(url);calls.push({path:u.pathname+u.search,method:opts.method,body:opts.body&&JSON.parse(opts.body)});let value=[];
 if(u.pathname.endsWith('/sb_sessions'))value=[{account_code:'TEST-ADMIN',account_salt:'salt'}];
 else if(u.pathname.endsWith('/sb_accounts'))value=[{code:'TEST-ADMIN',name:'Test',active:true,role:u.search.includes('role=eq.customer')?'customer':'admin',salt:'salt',password_hash:'X',phone:'+218900000000'}];
 else if(u.pathname.endsWith('/sb_trips'))value=[{trip_code:'122',country:'الصين',mode:'جوي',step:0,arrival_date:'2026-12-30'}];
 else if(u.pathname.endsWith('/sb_shipments'))value=[{id:'TRACK-1',customer_code:'LN-0001',country:'الصين',mode:'جوي',weight:3.12,unit:'كجم',trip:'122',step:0,ship_date:'2026-12-30',photos:[],actual_weight:oldActual,category:'عادية',updated_at:'2026-12-20T00:00:00Z'}];
 return Response.json(value)};
const req=(path,method='GET',data)=>new Request('https://app.test'+path,{method,headers:{Cookie:'salla_session='+'a'.repeat(64),Origin:'https://app.test','Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify(data||{})});
const write=()=>calls.find(c=>c.method==='POST'&&c.path.endsWith('/sb_shipments')||c.method==='PATCH'&&c.path.includes('/sb_shipments'));
const base={id:'TRACK-2',customer:'LN-0001',country:'الصين',mode:'جوي',weight:'3.12',unit:'كجم',trip:'122',category:'عادية'};
test('new shipment stores the real weight beside the volumetric weight',async()=>{calls=[];const r=await worker.fetch(req('/api/shipments','POST',{...base,actualWeight:'0.82'}),env);assert.equal(r.status,201);const w=write();assert.equal(w.body.weight,3.12);assert.equal(w.body.actual_weight,0.82)});
test('an empty real weight is not written, so the column is untouched',async()=>{calls=[];const r=await worker.fetch(req('/api/shipments','POST',{...base,actualWeight:''}),env);assert.equal(r.status,201);assert.ok(!('actual_weight' in write().body));calls=[];await worker.fetch(req('/api/shipments','POST',base),env);assert.ok(!('actual_weight' in write().body))});
test('a bad real weight is refused',async()=>{calls=[];const r=await worker.fetch(req('/api/shipments','POST',{...base,actualWeight:'-1'}),env);assert.equal(r.status,400)});
test('state returns actualWeight for each shipment',async()=>{oldActual=0.82;const r=await worker.fetch(req('/api/state'),env);const j=await r.json();assert.equal(j.shipments[0].actualWeight,0.82);assert.equal(j.shipments[0].weightValue,3.12);oldActual=null});
