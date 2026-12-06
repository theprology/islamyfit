import {test,expect} from '@playwright/test';
import {providerChromeScript,nativeVideoFitScript} from '../apps/mobile/src/lib/provider-chrome.ts';
test('native frame styling removes mobile/desktop provider chrome without covering captions',async({page})=>{
 await page.route('https://www.youtube.com/embed/chrome-fixture',route=>route.fulfill({contentType:'text/html',body:`<html><body><video class="html5-main-video" style="width:200px;height:300px"></video><div class="ytp-caption-window-container">Complete subtitle line</div><button class="ytp-share-button">Desktop share</button><a class="ytp-watermark">Desktop logo</a><button class="icon-share_arrow">Mobile share</button><a class="watch-on-youtube-button">Mobile logo</a><script>${providerChromeScript()}${nativeVideoFitScript()}</script></body></html>`}));
 await page.goto('https://www.youtube.com/embed/chrome-fixture');
 for(const label of ['Desktop share','Desktop logo','Mobile share','Mobile logo'])await expect(page.getByText(label,{exact:true})).toBeHidden();
 await expect(page.getByText('Complete subtitle line',{exact:true})).toBeVisible();
 await expect(page.locator('video')).toBeVisible();
 const box=await page.locator('video').boundingBox();expect(box.width).toBe(390);expect(box.height).toBe(844);
 expect(await page.locator('video').evaluate(v=>getComputedStyle(v).objectFit)).toBe('contain');
});

test('Snapchat embed removes only profile and view-more controls',async({page})=>{
 const {snapchatChromeScript}=await import('../apps/mobile/src/lib/provider-chrome.ts');
 await page.route('https://www.snapchat.com/spotlight/fixture/embed',route=>route.fulfill({contentType:'text/html',body:`<html><body><video></video><div>Full caption remains visible</div><a class="spotlight-embed-module-scss-module__glGiVW__viewProfile">View Profile</a><a data-testid="spotlight-embed-view-more">View more on Snapchat</a><button>Unmute</button><script>${snapchatChromeScript()}</script></body></html>`}));
 await page.goto('https://www.snapchat.com/spotlight/fixture/embed');
 await expect(page.getByText('View Profile',{exact:true})).toBeHidden();
 await expect(page.getByText('View more on Snapchat',{exact:true})).toBeHidden();
 await expect(page.getByText('Full caption remains visible')).toBeVisible();
 await expect(page.getByRole('button',{name:'Unmute'})).toBeVisible();
});
