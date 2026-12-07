import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore,addCreator} from '../src/store.js';
import {parseProfile} from '../src/platforms.js';
import {config} from '../src/config.js';
import {checkUserChannelLive,liveCandidates} from '../src/user-channel-live.js';
import {youtubeLiveBudget} from '../src/youtube-budget.js';
const owner='UCabcdefghijklmnopqrstuv', id='video000001';
const cfg=config({DEMO_MODE:'false',USER_IMPORTS_ONLY:'true',YOUTUBE_API_KEY:'fixture',AI_FILTER_ENABLED:'true',YOUTUBE_REQUESTS_PER_DAY:'1'});
const html=(o=owner)=>`<link rel="canonical" href="https://www.youtube.com/channel/${o}"><script>var ytInitialData = ${JSON.stringify({metadata:{channelMetadataRenderer:{externalId:o}},contents:{videoRenderer:{videoId:id,thumbnailOverlays:[{thumbnailOverlayTimeStatusRenderer:{style:'LIVE'}}]}}})};</script>`;
const item=(changes={})=>({id,snippet:{channelId:owner,title:'Live lesson',liveBroadcastContent:'live'},status:{privacyStatus:'public',embeddable:true},...changes});
function setup(){const db=openStore(':memory:');const c=addCreator(db,parseProfile('https://youtube.com/channel/'+owner),{state:'ready',message:''}).creator;db.prepare('INSERT INTO worker_state VALUES(?,?)').run('user-import:'+c.id,'1');return{db,c};}
const page=async url=>({url,body:html()});
test('inert live metadata requires channel identity and current live badge',()=>{
 assert.deepEqual(liveCandidates(html(),owner),[id]);assert.deepEqual(liveCandidates(html('UC0123456789012345678901'),owner),[]);
 assert.deepEqual(liveCandidates(html().replace('"LIVE"','"UPCOMING"'),owner),[]);
});
test('user-only live is admitted without creating channels; ended replay leaves Live and remains playable',async()=>{
 const {db}=setup();const now=Date.now();const r=await checkUserChannelLive(db,cfg,{now,fetchPage:page,fetchJson:async()=>({items:[item()]})});
 assert.equal(r.live,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM creators').get().n,1);assert.equal(db.prepare('SELECT broadcast_status FROM videos').get().broadcast_status,'live');
 await checkUserChannelLive(db,cfg,{now:now+121000,fetchPage:page,fetchJson:async()=>({items:[item({liveStreamingDetails:{actualEndTime:new Date().toISOString()}})]})});
 assert.equal(db.prepare('SELECT broadcast_status FROM videos').get().broadcast_status,'none');assert.equal(db.prepare('SELECT playable FROM playback_checks').get().playable,1);db.close();
});
test('foreign, upcoming and private candidates are not published',async()=>{
 for(const rejected of [item({snippet:{channelId:'UC0123456789012345678901',liveBroadcastContent:'live'}}),item({snippet:{channelId:owner,liveBroadcastContent:'upcoming'}}),item({status:{privacyStatus:'private',embeddable:true}})]){
 const {db}=setup();await checkUserChannelLive(db,cfg,{fetchPage:page,fetchJson:async()=>({items:[rejected]})});assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,0);db.close();}
});
test('non-user channels are never polled and provider failures preserve admitted live status',async()=>{
 const {db,c}=setup();let now=Date.now();await checkUserChannelLive(db,cfg,{now,fetchPage:page,fetchJson:async()=>({items:[item()]})});
 await assert.rejects(checkUserChannelLive(db,cfg,{now:now+121000,fetchPage:page,fetchJson:async()=>({error:{code:403}})}));assert.equal(db.prepare('SELECT broadcast_status FROM videos').get().broadcast_status,'live');
 db.prepare('DELETE FROM worker_state WHERE key=?').run('user-import:'+c.id);let fetched=false;await checkUserChannelLive(db,cfg,{now:now+400000,fetchPage:async()=>{fetched=true;throw Error()},fetchJson:async()=>{throw Error()}});assert.equal(fetched,false);db.close();
});
test('live reserve works with exhausted import budget, records usage, and enforces its cap',async()=>{
 const {db}=setup();db.prepare('INSERT INTO youtube_calls VALUES(?)').run(Date.now());const original=globalThis.fetch;globalThis.fetch=async()=>new Response('{}',{status:200});
 try {const fetchJson=youtubeLiveBudget(db,cfg);await fetchJson('https://www.googleapis.com/youtube/v3/videos');assert.equal(db.prepare('SELECT COUNT(*) n FROM youtube_calls').get().n,2);for(let i=1;i<720;i++)db.prepare('INSERT INTO youtube_live_calls VALUES(?)').run(Date.now());await assert.rejects(fetchJson('https://www.googleapis.com/youtube/v3/videos'),/allowance/);}finally{globalThis.fetch=original;db.close()}
});
test('deletion makes a previously admitted stream unplayable',async()=>{
 const {db}=setup();const now=Date.now();await checkUserChannelLive(db,cfg,{now,fetchPage:page,fetchJson:async()=>({items:[item()]})});
 await checkUserChannelLive(db,cfg,{now:now+121000,fetchPage:page,fetchJson:async()=>({items:[]})});assert.equal(db.prepare('SELECT playable FROM playback_checks').get().playable,0);assert.equal(db.prepare('SELECT broadcast_status FROM videos').get().broadcast_status,'none');db.close();
});
test('a bot-restricted watch page supplies a hint but still requires official ownership verification',()=>{
 const body='<script>var ytInitialData = '+JSON.stringify({currentVideoEndpoint:{watchEndpoint:{videoId:id}}})+';</script>';
 assert.deepEqual(liveCandidates(body,owner),[id]);
});

test('a permanent removal cannot be undone by live polling',async()=>{
 const {db}=setup();db.prepare('INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)').run('fixture','fixture',Date.now());
 db.prepare('INSERT INTO removals VALUES(?,?,?,?)').run('youtube:'+id,'fixture',Date.now(),'reported');
 const result=await checkUserChannelLive(db,cfg,{fetchPage:page,fetchJson:async()=>({items:[item()]})});
 assert.equal(result.live,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM videos').get().n,0);db.close();
});
