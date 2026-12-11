import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore,addCreator,saveVideo,queueVideo,hash,visibleVideo} from '../src/store.js';
import {parseProfile} from '../src/platforms.js';
import {config} from '../src/config.js';
import {blockCreator,creatorIsBlocked} from '../src/creator-blocks.js';
import {createApp} from '../src/app.js';
import {syncCreator} from '../src/sync.js';
import {checkUserChannelLive} from '../src/user-channel-live.js';
const cfg=config({DEMO_MODE:'false',ADMIN_TOKEN:'operator-fixture',USER_IMPORTS_ONLY:'true',YOUTUBE_API_KEY:'fixture'});
const owner='UCabcdefghijklmnopqrstuv';
function setup(){
 const db=openStore(':memory:');const creator=addCreator(db,parseProfile('https://youtube.com/channel/'+owner),{state:'ready',message:''}).creator;
 db.prepare('INSERT INTO worker_state VALUES(?,?)').run('user-import:'+creator.id,'1');
 db.prepare("INSERT INTO sessions VALUES('viewer','viewer',1)").run();
 const clip={creatorId:creator.id,platform:'youtube',remoteId:'abcdefghijk',title:'test graphics',url:'https://youtube.com/watch?v=abcdefghijk',publishedAt:Date.now()};saveVideo(db,clip);
 const video=db.prepare('SELECT * FROM videos').get();return{db,creator,clip,video};
}
test('operator source blocking evicts cached IDs, preserves user data and protects public playback',async t=>{
 const {db,creator,clip,video}=setup();
 db.prepare("INSERT INTO viewer_seen VALUES('viewer',?,1)").run(hash('watched:'+video.source_key));db.prepare("INSERT INTO reactions VALUES(?,'viewer','love')").run(video.id);
 saveVideo(db,{...clip,remoteId:'other000001'});
 const app=createApp(db,cfg);const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(r=>server.close(r));db.close()});
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,options)=>fetch(base+path,options);const options={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,reason:'User approved blocking test source'})};
 assert.equal((await call('/api/admin/creators/'+creator.id+'/block',options)).status,401);
 const result=await call('/api/admin/creators/'+creator.id+'/block',{...options,headers:{...options.headers,Authorization:'Bearer operator-fixture'}});assert.equal(result.status,200);assert.equal((await result.json()).hidden,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM viewer_seen').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM reactions').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,2);
 assert.equal((await(await call('/api/feed')).json()).items.length,0);
 assert.equal((await(await call('/api/feed?creator='+creator.id)).json()).items.length,0);
 assert.equal((await call('/embed/'+video.id)).status,404);
 assert.equal((await call('/api/playback/youtube/'+video.id+'?startup=1')).status,404);
 assert.deepEqual((await(await call('/api/availability?ids='+video.id)).json()).unavailable,[video.id]);
 assert.equal((await(await call('/api/removals')).json()).items.length,2);
 assert.equal(blockCreator(db,creator.id,'Repeated approval').newRemovalEvents,0);
});
test('a blocked channel cannot return through alias submissions, new imports, screening, live polling or an in-flight import',async()=>{
 const {db,creator,clip}=setup();
 const result=await syncCreator(db,cfg,creator.id,async()=>{blockCreator(db,creator.id,'Approved test source removal');return{remoteId:owner,name:'test',videos:[{...clip,remoteId:'newvideo001'}],nextCursor:null}});
 assert.equal(result.skipped,true);assert.equal(db.prepare('SELECT state FROM creators WHERE id=?').get(creator.id).state,'blocked');
 assert.equal(creatorIsBlocked(db,{platform:'youtube',remoteId:owner,key:'different-alias'}),true);
 assert.throws(()=>addCreator(db,{platform:'youtube',remoteId:owner,key:'youtube:newalias',handle:'@new-alias',canonicalUrl:'https://youtube.com/@new-alias'},{state:'ready',message:''}),/removed from Islamyfit/);
 assert.equal(saveVideo(db,{...clip,remoteId:'newvideo002'}),false);assert.equal(queueVideo(db,{...clip,remoteId:'newvideo003'},cfg),false);
 let fetched=false;await syncCreator(db,cfg,creator.id,async()=>{fetched=true;throw Error('must not fetch')});
 await checkUserChannelLive(db,cfg,{fetchPage:async()=>{fetched=true;throw Error('must not poll')},fetchJson:async()=>{fetched=true;throw Error('must not fetch')}});assert.equal(fetched,false);
 // Defense in depth excludes the creator even if an old process sets available=1.
 db.prepare('UPDATE videos SET available=1').run();assert.equal(visibleVideo(db,db.prepare('SELECT id FROM videos').get().id),undefined);db.close();
});

test('startup screening never takes a write lock to recheck approved community imports',async()=>{
 const {publishSharedVideo,quarantineUnchecked}=await import('../src/store.js');
 const {db,creator,clip}=setup();publishSharedVideo(db,clip,cfg);
 const original=db.exec.bind(db);db.exec=sql=>{assert.doesNotMatch(sql,/BEGIN IMMEDIATE/,'the approved library must not block guest-session writes');return original(sql)};
 quarantineUnchecked(db,{...cfg,aiFiltering:true});assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,1);
 db.exec=original;db.close();
});
