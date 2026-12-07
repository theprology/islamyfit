import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, saveVideo, hash, queueVideo } from '../src/store.js';
import { feedPage } from '../src/feed.js';
import { rememberSeen } from '../src/viewer-history.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { bannedSharedVideo } from '../src/shared-video.js';
import { unseenFeedItems, pruneRemovedFeed } from '../../../apps/mobile/src/lib/feed.ts';
const cfg=config({DEMO_MODE:'false',ADMIN_TOKEN:'fixture-only'});
function clip(i) { const remoteId='feedtest'+String(i).padStart(3,'0');return {platform:'youtube',remoteId,title:i%2?'Short reminder #shorts':'Full lecture',url:'https://www.youtube.com/watch?v='+remoteId,publishedAt:Date.now()}; }
function seed(db,count=24) { for(let i=0;i<count;i++)saveVideo(db,clip(i)); }
async function server(t) {
 const db=openStore(':memory:');seed(db);const s=createApp(db,cfg).listen(0,'127.0.0.1');await once(s,'listening');
 t.after(async()=>{await new Promise(r=>s.close(r));db.close()});
 const call=async(url,method='GET',body,token)=>{const r=await fetch('http://127.0.0.1:'+s.address().port+url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};};
 return {db,call};
}
test('new shuffles expose long videos and Shorts from the whole library and paginate without repeating',()=>{
 const db=openStore(':memory:');seed(db,80);const first=feedPage(db,cfg,{limit:12,shuffleSeed:'0123456789abcdef'});const second=feedPage(db,cfg,{limit:12,shuffleSeed:'fedcba9876543210'});
 assert.notDeepEqual(first.page.map(v=>v.source_key),second.page.map(v=>v.source_key));
 assert.ok(first.page.some(v=>!v.title.includes('#shorts')));assert.ok(first.page.some(v=>v.title.includes('#shorts')));
 let page=first,seen=new Set();
 do{for(const v of page.page){assert.equal(seen.has(v.source_key),false);seen.add(v.source_key)}if(!page.nextCursor)break;page=feedPage(db,cfg,{limit:12,cursor:page.nextCursor,watched:[...seen].map(k=>hash('watched:'+k))});}while(true);
 assert.equal(seen.size,80);db.close();
});
test('seen history survives restart and a metadata row being replaced, without excluding another viewer',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'feed-history-')),file=path.join(dir,'db.sqlite');let db=openStore(file);seed(db);
 for(const id of ['a','b'])db.prepare('INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)').run(id,hash(id),Date.now());
 const key=hash('watched:youtube:'+clip(0).remoteId);rememberSeen(db,'a',[key]);db.prepare('DELETE FROM videos WHERE source_key=?').run('youtube:'+clip(0).remoteId);saveVideo(db,clip(0));db.close();db=openStore(file);
 assert.equal(feedPage(db,cfg,{limit:30,sessionId:'a'}).page.some(v=>v.remote_id===clip(0).remoteId),false);
 assert.equal(feedPage(db,cfg,{limit:30,sessionId:'b'}).page.some(v=>v.remote_id===clip(0).remoteId),true);
 db.prepare('DELETE FROM sessions WHERE id=?').run('a');assert.equal(db.prepare('SELECT COUNT(*) n FROM viewer_seen').get().n,0);db.close();rmSync(dir,{recursive:true});
});
test('authenticated watch batches persist without replaying client history, and are viewer-specific',async t=>{
 const {call}=await server(t);const a=(await call('/api/sessions','POST')).data.token,b=(await call('/api/sessions','POST')).data.token;
 const v=(await call('/api/feed?limit=1','GET',undefined,a)).data.items[0];
 assert.equal((await call('/api/watched','POST',{keys:[v.watchKey]})).status,401);
 assert.equal((await call('/api/watched','POST',{keys:[v.watchKey]},a)).status,200);
 const mine=(await call('/api/feed?limit=30','POST',{watched:[]},a)).data.items;
 const theirs=(await call('/api/feed?limit=30','POST',{watched:[]},b)).data.items;
 assert.equal(mine.some(x=>x.watchKey===v.watchKey),false);assert.equal(theirs.some(x=>x.watchKey===v.watchKey),true);
 assert.equal((await call('/api/watched','POST',{keys:['invalid']},a)).status,400);
});
test('a confirmed report blocks every viewer, cached-page identities, embeds and reimport permanently',async t=>{
 const {call,db}=await server(t);const a=(await call('/api/sessions','POST')).data.token,b=(await call('/api/sessions','POST')).data.token;
 const v=(await call('/api/feed?limit=1')).data.items[0];const original=db.prepare('SELECT * FROM videos WHERE id=?').get(v.id);
 assert.equal((await call('/api/videos/'+v.id+'/non-islamic','POST',{confirmed:true,watchKey:v.watchKey},a)).status,200);
 assert.equal(db.prepare('SELECT available FROM videos WHERE id=?').get(v.id).available,0);
 assert.equal((await call('/api/feed?limit=30','GET',undefined,b)).data.items.some(x=>x.id===v.id),false);
 assert.equal((await call('/embed/'+v.id)).status,404);
 assert.deepEqual((await call('/api/availability?ids='+v.id)).data.unavailable,[v.id]);
 const deltas=(await call('/api/removals?after=0')).data;assert.equal(deltas.items[0].watchKey,v.watchKey);
 assert.equal((await call('/api/removals?after='+deltas.cursor)).data.items.length,0);
 assert.equal(saveVideo(db,{...clip(0),remoteId:original.remote_id}),false);
 await call('/api/session','DELETE',undefined,a);
 assert.equal((await call('/api/feed?limit=30','GET',undefined,b)).data.items.some(x=>x.id===v.id),false);
});
test('a report made after metadata expiry still blocks that source hash, queue and future import',async t=>{
 const {call,db}=await server(t);const token=(await call('/api/sessions','POST')).data.token;
 const v=(await call('/api/feed?limit=1')).data.items[0],row=db.prepare('SELECT * FROM videos WHERE id=?').get(v.id);
 db.prepare('DELETE FROM videos WHERE id=?').run(v.id);
 assert.equal((await call('/api/videos/'+v.id+'/non-islamic','POST',{confirmed:true,watchKey:v.watchKey},token)).status,200);
 const incoming={...clip(0),remoteId:row.remote_id,url:row.url};
 assert.equal(saveVideo(db,incoming),false);assert.equal(queueVideo(db,incoming,cfg),false);assert.equal(bannedSharedVideo(db,row.url),true);
 assert.equal((await call('/api/removals?after=0')).data.items[0].watchKey,v.watchKey);
});
test('late feed responses cannot reintroduce seen, reported or duplicate source identities',()=>{
 const a={id:'a',watchKey:'key-a'},b={id:'b',watchKey:'key-b'},c={id:'c',watchKey:'key-c'},duplicate={id:'other-c',watchKey:'key-c'};
 const seen=new Set(),response=[a,b,c,duplicate];seen.add('key-a');
 assert.deepEqual(unseenFeedItems(response,seen,new Set(['key-b'])),[c]);
 assert.deepEqual(unseenFeedItems(response,new Set(),new Set(),[c]),[a,b]);
});
test('removing cached videos preserves the selected identity and never replays an older card as fallback',()=>{
 const rows=['a','b','c','d'].map(id=>({id,watchKey:'key-'+id}));
 let r=pruneRemovedFeed(rows,2,new Set(['key-a']));assert.equal(r.items[r.active].id,'c');
 r=pruneRemovedFeed(rows,2,new Set(['key-c']));assert.equal(r.items[r.active].id,'d');
 r=pruneRemovedFeed(rows,3,new Set(['key-d']));assert.equal(r.exhausted,true);assert.deepEqual(r.items,[]);
});
