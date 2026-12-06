import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const crescent =
  '<defs><mask id="moon"><rect width="1024" height="1024" fill="white"/><circle cx="614" cy="425" r="240" fill="black"/></mask></defs><circle cx="480" cy="512" r="265" fill="CURRENT" mask="url(#moon)"/><circle cx="704" cy="640" r="24" fill="CURRENT"/>';
const svg = (background, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${background ? `<rect width="1024" height="1024" fill="${background}"/>` : ""}${crescent.replaceAll("CURRENT", color)}</svg>`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const [file, size, bg, fg] of [
  ["icon", 1024, "#173E32", "#E5D4A5"],
  ["android-icon-foreground", 1024, null, "#E5D4A5"],
  ["android-icon-monochrome", 1024, null, "#FFFFFF"],
  ["favicon", 64, "#173E32", "#E5D4A5"],
]) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<style>html,body{margin:0;width:100%;height:100%}svg{display:block;width:100%;height:100%}</style>${svg(bg, fg)}`,
  );
  await page.screenshot({
    path: `apps/mobile/assets/${file}.png`,
    omitBackground: true,
  });
  await page.close();
}
writeFileSync("apps/mobile/assets/noor-mark.svg", svg("#173E32", "#E5D4A5"));
await browser.close();
