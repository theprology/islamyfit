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

test('indexed first-round pages preserve full-library ranks, history, bans and continuation',()=>{
 const db=openStore(':memory:');
 db.prepare('INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)').run('round-viewer',hash('round-viewer'),Date.now());
 for(let i=0;i<75;i++){
  const id='00000000-0000-4000-8000-'+String(i).padStart(12,'0');
  db.prepare("INSERT INTO creators(id,source_key,platform,handle,url,name,state,message,created_at) VALUES(?,?,'youtube',?,?,'Creator','active','',?)").run(id,'channel:'+i,'channel/'+i,'https://youtube.com/channel/'+i,Date.now());
  db.prepare('INSERT INTO worker_state(key,value) VALUES(?,?)').run('user-import:'+id,'1');
  for(let j=0;j<3;j++)saveVideo(db,{...clip(i*3+j),creatorId:id,remoteId:'s'+String(i*3+j).padStart(10,'0')});
 }
 const base={...cfg,env:{...cfg.env,USER_IMPORTS_ONLY:'false'}},fast={...cfg,env:{...cfg.env,USER_IMPORTS_ONLY:'true'}};
 const now=Date.now(),original=Date.now;Date.now=()=>now;
 try{
  for(const shuffleSeed of ['0123456789abcdef','fedcba9876543210']){
   const first=feedPage(db,base,{limit:15,shuffleSeed});
   const options=[{limit:15,shuffleSeed},{limit:15,shuffleSeed,exclude:first.page.slice(0,5).map(v=>v.id)},
    {limit:15,shuffleSeed,watched:first.page.map(v=>hash('watched:'+v.source_key))},
    {limit:90,shuffleSeed},{limit:15,shuffleSeed,sessionId:'round-viewer'}];
   for(const opts of options)assert.deepEqual(feedPage(db,fast,opts),feedPage(db,base,opts));
   rememberSeen(db,'round-viewer',first.page.slice(0,4).map(v=>hash('watched:'+v.source_key)));
   const banned=first.page[6];db.prepare('INSERT OR IGNORE INTO removals(source_key,session_id,created_at,reason) VALUES(?,?,?,?)').run('watch:'+hash('watched:'+banned.source_key),'round-viewer',now,'test');
   const a=feedPage(db,base,{limit:15,shuffleSeed,sessionId:'round-viewer'}),b=feedPage(db,fast,{limit:15,shuffleSeed,sessionId:'round-viewer'});
   assert.deepEqual(a,b);assert.deepEqual(feedPage(db,fast,{limit:15,cursor:b.nextCursor}),feedPage(db,base,{limit:15,cursor:a.nextCursor}));
  }
 }finally{Date.now=original;db.close();}
});

test('a reusable startup shell resolves only currently eligible YouTube videos',async t=>{
 const {db,call}=await server(t);
 const v=db.prepare("SELECT * FROM videos LIMIT 1").get();
 assert.equal((await call('/embed/youtube-shell')).status,200);
 const resolved=await call('/api/playback/youtube/'+v.id);
 assert.equal(resolved.status,200);assert.equal(resolved.data.remoteId,v.remote_id);assert.equal(resolved.data.video.id,v.id);
 const session=(await call('/api/sessions','POST',{})).data;
 await call('/api/watched','POST',{keys:[resolved.data.video.watchKey]},session.token);
 assert.equal((await call('/api/playback/youtube/'+v.id+'?startup=1','GET',undefined,session.token)).status,409,'server history must also exclude a cached startup item');
 assert.equal((await call('/api/playback/youtube/'+v.id,'GET',undefined,session.token)).status,200,'an already-playing video can still resume');
 db.prepare('UPDATE videos SET available=0 WHERE id=?').run(v.id);
 assert.equal((await call('/api/playback/youtube/'+v.id)).status,404);
 assert.equal((await call('/api/playback/youtube/nonexistent')).status,404);
 const shell=(await call('/embed/youtube-shell')).data;
 assert.ok(shell.includes('noorLoadYoutube'));
 assert.ok(shell.includes('window.noorCurrentVideoId'));
});

test('creator libraries include seen videos while For you still excludes them and removals remain global',()=>{
 const db=openStore(':memory:');
 const creator='00000000-0000-4000-8000-000000000001';
 db.prepare("INSERT INTO creators(id,source_key,platform,handle,url,name,state,message,created_at) VALUES(?,?,'youtube','@scholar','https://youtube.com/@scholar','Scholar','active','',?)").run(creator,'creator-fixture',Date.now());
 db.prepare("INSERT INTO sessions(id,token_hash,created_at) VALUES('library-viewer','library-viewer',?)").run(Date.now());
 for(let i=0;i<4;i++)saveVideo(db,{...clip(i),creatorId:creator});
 const rows=db.prepare('SELECT * FROM videos').all();const keys=rows.map(v=>hash('watched:'+v.source_key));
 rememberSeen(db,'library-viewer',keys);
 assert.equal(feedPage(db,cfg,{limit:30,sessionId:'library-viewer',watched:keys}).page.length,0);
 assert.equal(feedPage(db,cfg,{limit:30,creator,sessionId:'library-viewer',watched:keys}).page.length,4);
 db.prepare("INSERT INTO removals(source_key,session_id,created_at,reason) VALUES(?,'library-viewer',?,'test')").run(rows[0].source_key,Date.now());
 const page=feedPage(db,cfg,{limit:30,creator,sessionId:'library-viewer',watched:keys}).page;
 assert.equal(page.length,3);assert.ok(page.every(v=>v.id!==rows[0].id));db.close();
});

test('database contention returns a retryable service response without exposing internal errors',async t=>{
 const {db,call}=await server(t);const original=db.prepare.bind(db);
 db.prepare=sql=>{if(sql.startsWith('INSERT INTO sessions'))throw Object.assign(new Error('database is locked; private detail'),{errcode:5,code:'ERR_SQLITE_ERROR'});return original(sql)};
 const result=await call('/api/sessions','POST');assert.equal(result.status,503);
 assert.equal(result.data.code,'SERVER_BUSY');assert.match(result.data.error,/library is busy/);assert.doesNotMatch(result.data.error,/private detail|SQLITE/);
});

test('Love and Inspired can coexist and clearing one preserves the other, with legacy client compatibility',async t=>{
 const {call,db}=await server(t);const token=(await call('/api/sessions','POST')).data.token;
 const video=(await call('/api/feed?limit=1')).data.items[0];const url='/api/videos/'+video.id+'/reactions';
 let result=await call(url,'PUT',{kind:'love',selected:true},token);assert.deepEqual(result.data.myReactions,['love']);
 result=await call(url,'PUT',{kind:'inspired',selected:true},token);assert.deepEqual(new Set(result.data.myReactions),new Set(['love','inspired']));
 assert.equal(result.data.reactions.love,1);assert.equal(result.data.reactions.inspired,1);
 result=await call(url,'PUT',{kind:'love',selected:true},token);assert.equal(result.data.reactions.love,1,'idempotent requests cannot duplicate votes');
 result=await call(url,'PUT',{kind:'love',selected:false},token);assert.deepEqual(result.data.myReactions,['inspired']);
 result=await call(url,'PUT',{kind:'love'},token);assert.deepEqual(result.data.myReactions,['love'],'older clients still replace their selection');
 await call(url,'PUT',{kind:null},token);assert.equal(db.prepare('SELECT COUNT(*) n FROM reactions').get().n,0);
});
