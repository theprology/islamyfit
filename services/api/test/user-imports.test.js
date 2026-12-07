import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { config } from '../src/config.js';
import { openStore,addCreator,saveVideo,hash,visibleVideo } from '../src/store.js';
import { parseProfile } from '../src/platforms.js';
import { discover } from '../src/discovery.js';
import { discoverLive } from '../src/live-discovery.js';
import { discoverSnapchatPublic } from '../src/snapchat-discovery.js';
import { syncCreator,tick } from '../src/sync.js';
import { removeAutomaticImports } from '../src/import-cleanup.js';
import { expireMetadata } from '../src/maintenance.js';
import { createApp } from '../src/app.js';
const cfg=config({DEMO_MODE:'false',USER_IMPORTS_ONLY:'true',DISABLE_SNAPCHAT_IMPORTS:'true',AI_FILTER_ENABLED:'true',DISCOVERY_ENABLED:'true',ENABLE_SNAPCHAT_PUBLIC:'true',YOUTUBE_API_KEY:'fixture'});
function creator(db,name,shared=false,platform='youtube') {
 const {creator:c}=addCreator(db,parseProfile('https://'+(platform==='snapchat'?'www.snapchat.com/@':'youtube.com/@')+name),{state:'ready',message:''});
 if(shared)db.prepare('INSERT INTO worker_state(key,value) VALUES(?,?)').run('user-import:'+c.id,String(Date.now()));return c;
}
function video(c,n) {return {creatorId:c.id,platform:c.platform,remoteId:'manual'+String(n).padStart(5,'0'),title:'Islamic lesson '+n,url:'https://www.youtube.com/watch?v=manual'+String(n).padStart(5,'0'),publishedAt:Date.now()};}
test('user-only mode prevents every discovery source even when legacy flags remain enabled',async()=>{
 const db=openStore(':memory:');const fail=async()=>assert.fail('automatic discovery must not make network calls');
 await discover(db,cfg,fail);await discoverLive(db,cfg,{fetchJson:fail});await discoverSnapchatPublic(db,cfg,{fetchPage:fail});
 assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,0);db.close();
});
test('only user-submitted channels synchronize; their complete public history continues across ticks',async()=>{
 const db=openStore(':memory:');const automatic=creator(db,'automatic'),manual=creator(db,'submitted',true),snap=creator(db,'snap',true,'snapchat');const calls=[];
 const source=async(c,_cfg,{cursor})=>{assert.equal(c.id,manual.id);calls.push(cursor||'first');return {remoteId:'fixture-channel',name:'Submitted channel',videos:[video(c,cursor?2:1)],nextCursor:cursor?null:'older'};};
 assert.deepEqual(await syncCreator(db,cfg,automatic.id,source),{skipped:true});assert.deepEqual(await syncCreator(db,cfg,snap.id,source),{skipped:true});
 await syncCreator(db,cfg,manual.id,source,{firstPageOnly:true});db.prepare('UPDATE creators SET next_sync=0 WHERE id=?').run(manual.id);await tick(db,cfg,source);
 assert.deepEqual(calls,['first','older']);assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,2);assert.equal(db.prepare('SELECT cursor FROM backfills WHERE creator_id=?').get(manual.id).cursor,'done');db.close();
});
test('catalog cleanup preserves user channels, their videos, all bans and seen history and allows explicit re-adds',()=>{
 const db=openStore(':memory:');const manual=creator(db,'kept',true),automatic=creator(db,'removed'),snap=creator(db,'snapped',true,'snapchat');
 for(const [i,c] of [manual,automatic,snap].entries())saveVideo(db,video(c,i));
 db.prepare('INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)').run('viewer',hash('viewer'),Date.now());db.prepare('INSERT INTO viewer_seen VALUES(?,?,?)').run('viewer',hash('watched:youtube:manual00001'),Date.now());
 db.prepare('INSERT INTO removals VALUES(?,?,?,?)').run('youtube:banned','viewer',Date.now(),'report');
 const result=removeAutomaticImports(db);assert.equal(result.removed.channels,2);assert.equal(result.after.channels,1);assert.equal(result.after.videos,1);assert.equal(result.after.bans,1);assert.equal(result.after.seen,1);
 assert.equal(db.prepare('SELECT creator_id FROM videos').get().creator_id,manual.id);
 const added=creator(db,'removed',true);assert.equal(added.source_key,automatic.source_key);assert.equal(saveVideo(db,video(added,1)),true);assert.equal(saveVideo(db,{...video(added,8),remoteId:'banned'}),false);
 assert.equal(removeAutomaticImports(db).removed.channels,0);db.close();
});
test('the full imported history of user-submitted channels survives metadata maintenance',()=>{
 const db=openStore(':memory:');const manual=creator(db,'historykept',true),automatic=creator(db,'historyexpired');saveVideo(db,video(manual,1));saveVideo(db,video(automatic,2));
 db.prepare('UPDATE videos SET imported_at=?').run(Date.now()-40*86400000);assert.equal(expireMetadata(db),1);const remaining=db.prepare('SELECT * FROM videos').get();assert.equal(remaining.creator_id,manual.id);assert.ok(visibleVideo(db,remaining.id,false));db.close();
});
test('Snapchat submissions are rejected and omitted from supported import sources; new user channels remain accepted',async t=>{
 const db=openStore(':memory:');const local=config({DEMO_MODE:'false',USER_IMPORTS_ONLY:'true',DISABLE_SNAPCHAT_IMPORTS:'true'});const server=createApp(db,local).listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(r=>server.close(r));db.close()});
 const base='http://127.0.0.1:'+server.address().port;
 const token=await fetch(base+'/api/sessions',{method:'POST'}).then(r=>r.json()).then(x=>x.token);
 const post=url=>fetch(base+'/api/creators',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({url})});
 const snap=await post('https://www.snapchat.com/@example');assert.equal(snap.status,400);assert.match((await snap.json()).error,/removed/);
 const platforms=await fetch(base+'/api/config').then(r=>r.json());assert.equal(platforms.platforms.some(p=>p.id==='snapchat'),false);
 const user=await post('https://www.youtube.com/@newuserchannel');assert.equal(user.status,201);const item=await user.json();assert.ok(db.prepare('SELECT 1 FROM worker_state WHERE key=?').get('user-import:'+item.creator.id));assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,1);
});


test('routine refreshes of completed user channels preserve the request reserve for new submissions',async()=>{
 const db=openStore(':memory:');const manual=creator(db,'completed',true);
 db.prepare('INSERT INTO backfills VALUES(?,?)').run(manual.id,'done');
 const insert=db.prepare('INSERT INTO youtube_calls VALUES(?)');for(let i=0;i<99;i++)insert.run(Date.now());
 const policy={...cfg,env:{...cfg.env,YOUTUBE_REQUESTS_PER_DAY:'100'}};
 const original=globalThis.fetch;globalThis.fetch=async()=>assert.fail('completed refresh must not spend the final reserved request');
 try {
  const result=await syncCreator(db,policy,manual.id,async(_c,_cfg,{fetchJson})=>{await fetchJson('https://www.googleapis.com/youtube/v3/playlistItems');throw Error('unreachable')});
  assert.equal(result.error,true);assert.equal(db.prepare('SELECT state FROM creators WHERE id=?').get(manual.id).state,'waiting_quota');assert.equal(db.prepare('SELECT COUNT(*) n FROM youtube_calls').get().n,99);
 } finally {globalThis.fetch=original;db.close();}
});
