import test from 'node:test';import assert from 'node:assert/strict';
import{openStore}from'../src/store.js';import{youtubeQuotaWindow}from'../src/youtube-quota-window.js';import{youtubeBudget,youtubeRetryAt}from'../src/youtube-budget.js';import{fetchCreator}from'../src/adapters.js';
test('Pacific quota days follow midnight including 23-hour and 25-hour days',()=>{
 for(const[now,start,end]of[
 ['2026-12-07T17:00:00Z','2026-12-07T08:00:00Z','2026-12-08T08:00:00Z'],
 ['2026-07-01T17:00:00Z','2026-07-01T07:00:00Z','2026-07-02T07:00:00Z'],
 ['2026-03-08T20:00:00Z','2026-03-08T08:00:00Z','2026-03-09T07:00:00Z'],
 ['2026-11-01T20:00:00Z','2026-11-01T07:00:00Z','2026-11-02T08:00:00Z'],
 ['2026-12-07T07:59:59Z','2026-12-06T08:00:00Z','2026-12-07T08:00:00Z'],
 ])assert.deepEqual(youtubeQuotaWindow(Date.parse(now)),{start:Date.parse(start),end:Date.parse(end)});
});
test('yesterday does not consume today’s allowance and existing records are not reset',async()=>{
 const db=openStore(':memory:'),clock=Date.now,fetch=globalThis.fetch,now=Date.parse('2026-12-07T17:00:00Z');Date.now=()=>now;globalThis.fetch=async()=>new Response('{}',{status:200});
 try{db.prepare('INSERT INTO youtube_calls VALUES(?)').run(Date.parse('2026-12-07T06:00:00Z'));const cfg={env:{YOUTUBE_REQUESTS_PER_DAY:'1'}};await youtubeBudget(db,cfg,{interactive:true})('https://www.googleapis.com/youtube/v3/channels');assert.equal(db.prepare('SELECT COUNT(*) n FROM youtube_calls').get().n,2);assert.equal(youtubeRetryAt(db,cfg,now),Date.parse('2026-12-08T08:00:01Z'));await assert.rejects(youtubeBudget(db,cfg,{interactive:true})('https://www.googleapis.com/youtube/v3/channels'),e=>e.state==='waiting_quota');}finally{Date.now=clock;globalThis.fetch=fetch;db.close()}
});
test('a 25-hour quota day retains and counts its first hour until the next midnight',async()=>{
 const db=openStore(':memory:'),clock=Date.now;Date.now=()=>Date.parse('2026-11-02T07:30:00Z');
 try{db.prepare('INSERT INTO youtube_calls VALUES(?)').run(Date.parse('2026-11-01T07:05:00Z'));await assert.rejects(youtubeBudget(db,{env:{YOUTUBE_REQUESTS_PER_DAY:'1'}},{interactive:true})('https://www.googleapis.com/youtube/v3/channels'),e=>e.state==='waiting_quota');assert.equal(db.prepare('SELECT COUNT(*) n FROM youtube_calls').get().n,1);}finally{Date.now=clock;db.close()}
});
test('history pages reuse verified channel metadata but recheck each batch of video statuses',async()=>{
 const db=openStore(':memory:'),owner='UCabcdefghijklmnopqrstuv',calls=[];const c={id:'creator',platform:'youtube',remote_id:owner,handle:'channel/'+owner};const cfg={env:{YOUTUBE_API_KEY:'fixture'}};
 const fetchJson=async url=>{const resource=new URL(url).pathname.split('/').pop();calls.push(resource);if(resource==='channels')return{items:[{id:owner,snippet:{title:'Example',country:'GB'},contentDetails:{relatedPlaylists:{uploads:'UUabcdefghijklmnopqrstuv'}}}]};if(resource==='playlistItems')return{items:[{contentDetails:{videoId:'video000001'}}]};return{items:[{id:'video000001',snippet:{title:'Lesson'},status:{embeddable:true,privacyStatus:'public'}}]}};
 await fetchCreator(c,cfg,{db,fetchJson});await fetchCreator(c,cfg,{db,fetchJson,cursor:'older'});assert.deepEqual(calls,['channels','playlistItems','videos','playlistItems','videos']);
 let cache=JSON.parse(db.prepare('SELECT value FROM worker_state').get().value);cache.channel.id='UC0123456789012345678901';db.prepare('UPDATE worker_state SET value=?').run(JSON.stringify(cache));await fetchCreator(c,cfg,{db,fetchJson,cursor:'older2'});assert.equal(calls.filter(x=>x==='channels').length,2);
 cache=JSON.parse(db.prepare('SELECT value FROM worker_state').get().value);cache.expiresAt=0;db.prepare('UPDATE worker_state SET value=?').run(JSON.stringify(cache));await fetchCreator(c,cfg,{db,fetchJson});assert.equal(calls.filter(x=>x==='channels').length,3);db.close();
});
