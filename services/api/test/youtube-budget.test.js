import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.js';
import {youtubeBudget,youtubeRetryAt} from '../src/youtube-budget.js';
test('raising the configured allowance admits remaining imports without erasing previous usage',async()=>{
 const db=openStore(':memory:'),now=Date.now();for(let i=0;i<5002;i++)db.prepare('INSERT INTO youtube_calls VALUES(?)').run(now);
 const old={env:{YOUTUBE_REQUESTS_PER_DAY:'5000'}},raised={env:{YOUTUBE_REQUESTS_PER_DAY:'8000'}};
 const fetch=globalThis.fetch;globalThis.fetch=async()=>new Response('{"items":[]}',{status:200});
 try{
  await assert.rejects(youtubeBudget(db,old,{interactive:true})('https://www.googleapis.com/youtube/v3/channels'),e=>e.state==='waiting_quota');
  assert.equal(youtubeRetryAt(db,raised,now),now);
  await youtubeBudget(db,raised,{interactive:true})('https://www.googleapis.com/youtube/v3/channels');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM youtube_calls').get().n,5003);
 }finally{globalThis.fetch=fetch;db.close()}
});
test('the increased cap remains bounded and preserves the new-channel reserve',async()=>{
 const db=openStore(':memory:'),now=Date.now();for(let i=0;i<7970;i++)db.prepare('INSERT INTO youtube_calls VALUES(?)').run(now);
 const cfg={env:{YOUTUBE_REQUESTS_PER_DAY:'8000'}},fetch=globalThis.fetch;globalThis.fetch=async()=>new Response('{}',{status:200});
 try{
  await assert.rejects(youtubeBudget(db,cfg)('https://www.googleapis.com/youtube/v3/channels'),e=>e.state==='waiting_quota');
  await youtubeBudget(db,cfg,{interactive:true})('https://www.googleapis.com/youtube/v3/channels');
  for(let i=7971;i<8000;i++)db.prepare('INSERT INTO youtube_calls VALUES(?)').run(now);
  await assert.rejects(youtubeBudget(db,{env:{YOUTUBE_REQUESTS_PER_DAY:'999999'}},{interactive:true})('https://www.googleapis.com/youtube/v3/channels'),e=>e.state==='waiting_quota');
 }finally{globalThis.fetch=fetch;db.close()}
});
