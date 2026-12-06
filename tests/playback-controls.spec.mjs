import {test,expect} from '@playwright/test';
import {youtubePlayer} from '../services/api/src/youtube-player.js';
const fakeAPI=`window.YT={Player:function(id,options){let position=0;const player={getPlayerState:()=>1,isMuted:()=>false,getDuration:()=>600,getCurrentTime:()=>position,getAvailablePlaybackRates:()=>[1,1.5,2],getPlaybackRate:()=>1,setPlaybackRate(){},seekTo:v=>position=v,playVideo(){},pauseVideo(){},mute(){},unMute(){},destroy(){}};setTimeout(()=>options.events.onReady(),0);return player}};window.onYouTubeIframeAPIReady();`;
async function playerFixture(page,native=false){
 await page.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'application/javascript',body:fakeAPI}));
 await page.route('https://view.test/player',route=>route.fulfill({contentType:'text/html',body:`<html><head><style>html,body{margin:0;width:100%;height:100%}</style>${native?'<script>window.messages=[];window.noorNativeFullscreenEnabled=true;window.ReactNativeWebView={postMessage:v=>window.messages.push(JSON.parse(v))}</script>':''}</head><body>${youtubePlayer('abcdefghijk','https://view.test')}</body></html>`}));
 await page.goto('https://view.test/player');
}
test('playback timer is hidden until requested, fades away, and seeking replaces skip buttons',async({page})=>{
 await playerFixture(page);
 const controls=page.locator('#noor-controls');await expect(controls).toBeHidden();
 await page.getByRole('button',{name:'Show playback controls',exact:true}).click();await expect(controls).toBeVisible();
 await expect(page.getByRole('button',{name:'Back 10 seconds',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Forward 10 seconds',exact:true})).toHaveCount(0);
 await page.getByRole('slider',{name:'Seek video',exact:true}).press('End');
 await expect(page.locator('#elapsed')).toHaveText('10:00');
 await expect(controls).toBeHidden({timeout:6000});
});
test('native fullscreen asks the app for landscape without replacing or restarting its player',async({page})=>{
 await playerFixture(page,true);await page.evaluate(()=>window.noorToggleControls());
 await page.getByRole('button',{name:'Enter fullscreen',exact:true}).click();
 expect(await page.evaluate(()=>window.messages.some(v=>v.type==='noor:fullscreen'))).toBe(true);
 await expect(page.locator('#youtube-player')).toHaveCount(1);
});
test('a fresh visit retries blocked audible autoplay without waiting for Play',async({page})=>{
 const api=`window.YT={Player:function(id,options){let state=-1,muted=false;const p={getPlayerState:()=>state,isMuted:()=>muted,getDuration:()=>600,getCurrentTime:()=>state===1?5:0,getAvailablePlaybackRates:()=>[1],getPlaybackRate:()=>1,setPlaybackRate(){},playVideo(){if(!muted){options.events.onAutoplayBlocked();return}state=1;options.events.onStateChange({data:1})},pauseVideo(){state=2},mute(){muted=true},unMute(){muted=false},destroy(){}};setTimeout(()=>options.events.onReady(),0);return p}};window.onYouTubeIframeAPIReady();`;
 await page.route('https://www.youtube.com/iframe_api',r=>r.fulfill({contentType:'application/javascript',body:api}));
 await page.route('https://view.test/player',r=>r.fulfill({contentType:'text/html',body:youtubePlayer('abcdefghijk','https://view.test')}));
 await page.goto('https://view.test/player');
 await expect(page.locator('#toggle')).toHaveAttribute('aria-label','Pause video');
 await expect(page.locator('#mute')).toHaveAttribute('aria-label','Unmute video');
 await expect(page.locator('#start-play')).toBeHidden();
 await page.getByRole('button',{name:'Show playback controls',exact:true}).click();
 await expect(page.locator('#mute')).toHaveAttribute('aria-label','Mute video');
 await expect(page.locator('#toggle')).toHaveAttribute('aria-label','Pause video');
});
test('vertical drag on the YouTube surface advances the feed without toggling controls',async({page})=>{
 await playerFixture(page);
 await page.evaluate(()=>{window.feedMessages=[];window.addEventListener('message',event=>window.feedMessages.push(event.data))});
 await page.mouse.move(180,320);
 await page.mouse.down();
 await page.mouse.move(180,180,{steps:5});
 await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>window.feedMessages.filter(m=>m.type==='noor:gesture').length)).toBe(1);
 expect(await page.evaluate(()=>window.feedMessages.find(m=>m.type==='noor:gesture').direction)).toBe('next');
 await expect(page.locator('#noor-controls')).toBeHidden();
});
