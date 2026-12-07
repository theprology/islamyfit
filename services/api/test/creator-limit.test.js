import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openStore } from '../src/store.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
async function server(t,env={}){
 const db=openStore(':memory:');const cfg=config({DEMO_MODE:'false',USER_IMPORTS_ONLY:'true',DISABLE_SNAPCHAT_IMPORTS:'true',...env});const s=createApp(db,cfg).listen(0,'127.0.0.1');await once(s,'listening');
 t.after(async()=>{await new Promise(r=>s.close(r));db.close()});const base='http://127.0.0.1:'+s.address().port;
 const session=()=>fetch(base+'/api/sessions',{method:'POST'}).then(r=>r.json()).then(x=>x.token);
 const submit=(token,url)=>fetch(base+'/api/creators',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({url})});return {db,session,submit};
}
test('one user can submit more than the former fifteen-channel hourly limit',async t=>{
 const {db,session,submit}=await server(t);const token=await session();for(let i=0;i<16;i++)assert.equal((await submit(token,'https://youtube.com/@bulk'+i)).status,201);assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,16);
});
test('guest submission limits are independent for users sharing one network and return a retry time',async t=>{
 const {session,submit}=await server(t,{CREATOR_SUBMISSIONS_PER_HOUR:'2',CREATOR_SUBMISSIONS_PER_IP_HOUR:'20'});const a=await session(),b=await session();
 for(const name of ['one','two'])assert.equal((await submit(a,'https://youtube.com/@'+name)).status,201);
 const blocked=await submit(a,'https://youtube.com/@three');assert.equal(blocked.status,429);const body=await blocked.json();assert.match(body.error,/2 channels per hour/);assert.ok(body.retryAfterSeconds>0&&body.retryAfterSeconds<=3600);assert.ok(blocked.headers.get('retry-after'));
 assert.equal((await submit(b,'https://youtube.com/@otheruser')).status,201);
});
test('unauthorized and failed submissions do not consume a valid guest hourly allowance',async t=>{
 const {session,submit}=await server(t,{CREATOR_SUBMISSIONS_PER_HOUR:'1',CREATOR_SUBMISSIONS_PER_IP_HOUR:'20'});const token=await session();
 assert.equal((await submit(null,'https://youtube.com/@unauthenticated')).status,401);assert.equal((await submit(token,'https://www.snapchat.com/@disabled')).status,400);
 assert.equal((await submit(token,'https://youtube.com/@valid')).status,201);assert.equal((await submit(token,'https://youtube.com/@overlimit')).status,429);
});
test('the network backstop still applies across newly created guest identities',async t=>{
 const {session,submit}=await server(t,{CREATOR_SUBMISSIONS_PER_HOUR:'10',CREATOR_SUBMISSIONS_PER_IP_HOUR:'2'});
 for(const name of ['first','second'])assert.equal((await submit(await session(),'https://youtube.com/@'+name)).status,201);
 const blocked=await submit(await session(),'https://youtube.com/@third');assert.equal(blocked.status,429);assert.match((await blocked.json()).error,/network/);
});
