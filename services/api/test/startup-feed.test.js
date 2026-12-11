import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptStartupMetadata,beginStartupValidation,chooseStartupVideo,mergeStartupVideo,withStartupPlaybackId} from '../../../apps/mobile/src/lib/startup-feed.ts';
import {initialYoutubeShell} from '../../../apps/mobile/src/lib/initial-youtube-shell.ts';
import {embedHtml} from '../src/embed.js';
const a={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',watchKey:'a'.repeat(64),platform:'youtube',demo:false,isLive:false};
const b={...a,id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',watchKey:'b'.repeat(64)};
test('startup metadata never reselects watched, removed, expired or differently filtered clips',()=>{
 const snapshot={scope:'en',savedAt:100,items:[a,b]};
 assert.equal(chooseStartupVideo(snapshot,'en',new Set([a.watchKey]),new Set(),101),b);
 assert.equal(chooseStartupVideo(snapshot,'en',new Set([a.id,b.id]),new Set(),101),null);
 assert.equal(chooseStartupVideo(snapshot,'en',new Set(),new Set([a.id,b.watchKey]),101),null);
 assert.equal(chooseStartupVideo(snapshot,'fr',new Set(),new Set(),101),null);
 assert.equal(chooseStartupVideo(snapshot,'en',new Set(),new Set(),100+86400001),null);
 assert.equal(chooseStartupVideo({...snapshot,items:[{...a,isLive:true},{...b,demo:true}]},'en',new Set(),new Set(),101),null);
});
test('fresh feed arrival retains the already-started clip once without replaying duplicate identities',()=>{
 assert.deepEqual(mergeStartupVideo(a,[a,{...a,id:b.id},b],new Set()),[a,b]);
 assert.deepEqual(mergeStartupVideo(a,[a,b],new Set([a.watchKey])),[b]);
});
test('cached metadata validation can start before current preferences are confirmed', async () => {
  let requested;
  let finish;
  const metadata = new Promise(resolve => { finish = resolve; });
  const video = {...b, audioLanguage: 'en', sourceCountry: 'GB'};
  const startup = beginStartupValidation({scope: 'en+GB', savedAt: Date.now(), items: [a, b]},
    new Set([a.watchKey]), new Set(), id => { requested = id; return metadata; });
  assert.equal(requested, b.id);
  finish({remoteId: 'abc_def-123', video});
  const fresh = await startup.metadata;
  assert.equal(acceptStartupMetadata(startup, fresh, 'en+US', new Set(), new Set(), 'en', ['US']), null);
  assert.equal(acceptStartupMetadata(startup, fresh, 'en+GB', new Set([b.watchKey]), new Set(), 'en', ['GB']), null);
  assert.equal(acceptStartupMetadata(startup, fresh, 'en+GB', new Set(), new Set([b.id]), 'en', ['GB']), null);
  assert.equal(acceptStartupMetadata(startup, fresh, 'en+GB', new Set(), new Set(), 'fr', ['GB']), null);
  assert.equal(acceptStartupMetadata(startup, fresh, 'en+GB', new Set(), new Set(), 'en', ['US']), null);
  assert.deepEqual(acceptStartupMetadata(startup, fresh, 'en+GB', new Set(), new Set(), 'en', ['GB']),
    {...video, startupRemoteId: fresh.remoteId});
});
test('only a canonical fresh YouTube watch URL provides a startup playback ID', () => {
  const video = { ...a, url: 'https://www.youtube.com/watch?v=abc_def-123' };
  assert.deepEqual(withStartupPlaybackId(video), { ...video, startupRemoteId: 'abc_def-123' });
  for (const invalid of [
    { ...video, isLive: true },
    { ...video, demo: true },
    { ...video, platform: 'website' },
    { ...video, url: 'https://www.youtube.com.evil.example/watch?v=abc_def-123' },
    { ...video, url: video.url + '&v=' },
    { ...video, url: 'https://www.youtube.com/playlist?v=abc_def-123' },
  ]) assert.equal(withStartupPlaybackId(invalid), invalid);
});
test('the bundled initial document exactly matches the server renderer and contains no video identity',()=>{
 assert.equal(initialYoutubeShell,embedHtml({id:null,platform:'youtube',remote_id:null,title:'Islamyfit',demo:false},{publicBase:'https://islamyfit.com',warmYoutube:true,autoplay:false,env:{}}));
 assert.match(initialYoutubeShell,/window.noorLoadYoutube/);
 assert.doesNotMatch(initialYoutubeShell,/<iframe id="youtube-player"/);
});
