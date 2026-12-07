import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openStore,addCreator } from '../src/store.js';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { resolveProfile } from '../src/resolve-profile.js';
import { parseProfile } from '../src/platforms.js';
import { syncCreator } from '../src/sync.js';
const owner='UCabcdefghijklmnopqrstuv';
const cfg=config({DEMO_MODE:'false',USER_IMPORTS_ONLY:'true',DISABLE_SNAPCHAT_IMPORTS:'true',AI_FILTER_ENABLED:'true',YOUTUBE_API_KEY:'fixture',YOUTUBE_REQUESTS_PER_DAY:'1'});
const ready={state:'ready',message:''};
const metadata=async()=>({items:[{snippet:{channelId:owner,channelTitle:'Example Islamic Creator'}}]});
function shared(db,id){db.prepare('INSERT INTO worker_state(key,value) VALUES(?,?)').run('user-import:'+id,'1');}
async function server(t){const db=openStore(':memory:');const s=createApp(db,cfg).listen(0,'127.0.0.1');await once(s,'listening');t.after(async()=>{await new Promise(r=>s.close(r));db.close()});const base='http://127.0.0.1:'+s.address().port;return{db,base};}
test('a second video from a quota-paused creator returns already added with the same creator and history checkpoint',async t=>{
 const {db,base}=await server(t);db.prepare('INSERT INTO youtube_calls VALUES(?)').run(Date.now());
 const original=globalThis.fetch;globalThis.fetch=async(url,options)=>{
  const u=new URL(typeof url==='string'?url:url.url);
  if(u.hostname==='www.googleapis.com'){
   assert.equal(u.pathname,'/youtube/v3/videos');assert.ok(['video000001','video000002'].includes(u.searchParams.get('id')));
   return new Response(JSON.stringify(await metadata()),{status:200,headers:{'Content-Type':'application/json'}});
  }
  return original(url,options);
 };t.after(()=>{globalThis.fetch=original});
 const token=await original(base+'/api/sessions',{method:'POST'}).then(r=>r.json()).then(x=>x.token);
 const submit=async(url)=>{const r=await original(base+'/api/creators',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({url})});return{status:r.status,data:await r.json()};};
 const first=await submit('https://youtu.be/video000001?si=one');assert.equal(first.status,201);assert.equal(first.data.created,true);assert.equal(first.data.creator.name,'Example Islamic Creator');assert.equal(first.data.creator.state,'waiting_quota');
 db.prepare('INSERT INTO backfills VALUES(?,?)').run(first.data.creator.id,'unfinished-history-page');
 const second=await submit('https://www.youtube.com/shorts/video000002?si=two');assert.equal(second.status,200);assert.equal(second.data.created,false);assert.equal(second.data.creator.id,first.data.creator.id);assert.match(second.data.message,/^This creator is already added\./);assert.match(second.data.message,/full available public video history/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,1);assert.equal(db.prepare('SELECT cursor FROM backfills WHERE creator_id=?').get(first.data.creator.id).cursor,'unfinished-history-page');assert.equal(db.prepare('SELECT remote_id FROM creators').get().remote_id,owner);
});
test('a video share resolves to the same existing username-based channel using its stable channel ID',async()=>{
 const db=openStore(':memory:');const existing=addCreator(db,parseProfile('https://youtube.com/@teacher'),ready).creator;db.prepare('UPDATE creators SET remote_id=? WHERE id=?').run(owner,existing.id);shared(db,existing.id);db.prepare('INSERT INTO backfills VALUES(?,?)').run(existing.id,'keep-this-cursor');
 const profile=await resolveProfile('https://youtu.be/video000001',cfg,metadata);const result=addCreator(db,profile,ready);
 assert.equal(result.created,false);assert.equal(result.creator.id,existing.id);assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,1);assert.equal(db.prepare('SELECT cursor FROM backfills').get().cursor,'keep-this-cursor');db.close();
});
test('legacy channel-ID records gain their known identity and creator name without becoming new channels',async()=>{
 const db=openStore(':memory:');const existing=addCreator(db,parseProfile('https://youtube.com/channel/'+owner),ready).creator;db.prepare("UPDATE creators SET remote_id=NULL,name=handle,state='waiting_quota' WHERE id=?").run(existing.id);
 const result=addCreator(db,await resolveProfile('https://youtube.com/watch?v=video000002',cfg,metadata),ready);
 assert.equal(result.created,false);assert.equal(result.creator.id,existing.id);assert.equal(result.creator.remote_id,owner);assert.equal(result.creator.name,'Example Islamic Creator');assert.equal(result.creator.state,'waiting_quota');db.close();
});
test('two videos from one creator import the full channel history rather than only the submitted clips',async()=>{
 const db=openStore(':memory:');const first=addCreator(db,await resolveProfile('https://youtu.be/video000001',cfg,metadata),ready);shared(db,first.creator.id);
 const source=async(c,_cfg,{cursor})=>{assert.equal(c.remote_id,owner);const offset=Number(cursor||0);return {remoteId:owner,name:'Example Islamic Creator',videos:Array.from({length:Math.min(50,130-offset)},(_,i)=>{const n=offset+i,id=n===73?'video000001':n===111?'video000002':'archive'+String(n).padStart(4,'0');return{platform:'youtube',remoteId:id,title:'Public lesson '+n,url:'https://youtube.com/watch?v='+id,publishedAt:Date.now()}}),nextCursor:offset+50<130?String(offset+50):null};};
 await syncCreator(db,cfg,first.creator.id,source,{firstPageOnly:true});const cursor=db.prepare('SELECT cursor FROM backfills').get().cursor;
 const second=addCreator(db,await resolveProfile('https://youtube.com/shorts/video000002',cfg,metadata),ready);assert.equal(second.created,false);assert.equal(second.creator.id,first.creator.id);assert.equal(db.prepare('SELECT cursor FROM backfills').get().cursor,cursor);
 while(db.prepare('SELECT cursor FROM backfills').get().cursor!=='done')await syncCreator(db,cfg,first.creator.id,source);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,130);assert.equal(db.prepare("SELECT COUNT(*) n FROM videos WHERE remote_id IN ('video000001','video000002')").get().n,2);db.close();
});
test('different channels with the same display name are never merged',async()=>{
 const db=openStore(':memory:');const ids=[owner,'UC0123456789012345678901'];for(const id of ids){const p=await resolveProfile('https://youtu.be/video000001',cfg,async()=>({items:[{snippet:{channelId:id,channelTitle:'Same public name'}}]}));assert.equal(addCreator(db,p,ready).created,true);}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,2);db.close();
});
test('a second TikTok video recognizes its existing username even while creator authorization is required',async t=>{
 const {db,base}=await server(t);const token=await fetch(base+'/api/sessions',{method:'POST'}).then(r=>r.json()).then(x=>x.token);
 const submit=async(id)=>{const r=await fetch(base+'/api/creators',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({url:'https://www.tiktok.com/@teacher/video/'+id})});return{status:r.status,data:await r.json()};};
 const first=await submit('1234567'),second=await submit('7654321');assert.equal(first.status,201);assert.equal(second.status,200);assert.equal(second.data.created,false);assert.equal(second.data.creator.id,first.data.creator.id);assert.match(second.data.message,/already added/);assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,1);
});
