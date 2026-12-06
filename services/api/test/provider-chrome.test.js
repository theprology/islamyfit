import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { providerChromeScript } from '../../../apps/mobile/src/lib/provider-chrome.ts';
test('native chrome style is scoped to YouTube and leaves video/captions untouched',()=>{
 for(const host of ['www.youtube.com','www.youtube-nocookie.com','example.com','youtube.com.evil.test']){
  const styles=[];const document={documentElement:{},getElementById:id=>styles.find(s=>s.id===id),createElement:()=>({}),head:{appendChild:s=>styles.push(s)}};
  let reapply;vm.runInNewContext(providerChromeScript(),{location:{hostname:host},document,MutationObserver:class{constructor(fn){reapply=fn}observe(){}}});
  const youtube=host==='www.youtube.com'||host==='www.youtube-nocookie.com';assert.equal(styles.length,youtube?1:0);
  if(youtube){reapply();assert.equal(styles.length,1);assert.match(styles[0].textContent,/\.ytp-watermark/);assert.match(styles[0].textContent,/\.ytp-share-button/);assert.match(styles[0].textContent,/\.icon-share_arrow/);assert.match(styles[0].textContent,/\.watch-on-youtube-button/);assert.doesNotMatch(styles[0].textContent,/caption|video\s*[{,]|position:|height:|width:/);}
 }
});
test('Snapchat native cleanup targets outbound buttons without touching captions or video',async()=>{
 const {snapchatChromeScript}=await import('../../../apps/mobile/src/lib/provider-chrome.ts');
 const styles=[],hidden=[];const controls=['View more on Snapchat','View profile','Caption from the video','Unmute'].map(textContent=>({textContent,style:{setProperty:(...args)=>hidden.push([textContent,...args])}}));
 const document={documentElement:{},getElementById:id=>styles.find(s=>s.id===id),createElement:()=>({}),head:{appendChild:s=>styles.push(s)},querySelectorAll:()=>controls};
 vm.runInNewContext(snapchatChromeScript(),{location:{hostname:'www.snapchat.com',pathname:'/spotlight/example/embed'},document,MutationObserver:class{observe(){}}});
 assert.deepEqual(hidden.map(v=>v[0]),['View more on Snapchat','View profile']);
 assert.doesNotMatch(styles[0].textContent,/video\s*[{,]|caption|height:|width:/);
});
