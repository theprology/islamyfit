import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export function publicUrl(value, base) {
  if (typeof value !== "string" || !value.trim())
    throw new Error("Paste a public website link.");
  let url;
  try {
    url = new URL(value, base);
  } catch {
    throw new Error("Paste a valid public HTTPS video or website link.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.href.length > 4096 ||
    isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
    !url.hostname.includes(".") ||
    /(?:^|\.)(?:localhost|local|internal|invalid|test|onion)$/.test(
      url.hostname,
    )
  )
    throw new Error(
      "Use a public HTTPS website link without credentials or a custom port.",
    );
  url.hash = "";
  return url;
}
export function publicAddress(address) {
  try {
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}
export async function checkPublicHost(value, resolve = lookup) {
  const url = publicUrl(value);
  const addresses = await resolve(url.hostname, { all: true, verbatim: true });
  if (
    !addresses.length ||
    addresses.some((record) => !publicAddress(record.address))
  )
    throw new Error(
      "This website does not resolve to a public internet address.",
    );
  return { url, addresses };
}
export async function fetchPublicPage(
  value,
  {
    resolve = lookup,
    transport = https.request,
    maxBytes = 1048576,
    maxRedirects = 3,
    resolveRedirect,
  } = {},
) {
  let target = value;
  const deadline = Date.now() + 20000;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    const { url, addresses } = await checkPublicHost(target, resolve);
    const remaining = deadline - Date.now();
    if (remaining <= 0)
      throw new Error("This website took too long to respond.");
    const response = await new Promise((accept, reject) => {
      const req = transport(
        url,
        {
          method: "GET",
          agent: false,
          servername: url.hostname,
          headers: {
            "User-Agent": "Islamyfit/0.1 (+https://islamyfit.com/about)",
            Accept:
              "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml,application/json;q=0.9",
            "Accept-Encoding": "identity",
          },
          signal: AbortSignal.timeout(Math.min(10000, remaining)),
          // Pin the validated DNS result for the actual connection (including redirects).
          lookup: (_host, options, callback) =>
            options.all
              ? callback(null, addresses)
              : callback(null, addresses[0].address, addresses[0].family),
        },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
            res.destroy();
            accept({ redirect: res.headers.location });
            return;
          }
          if (res.statusCode !== 200) {
            res.destroy();
            reject(
              new Error(
                "This website does not offer publicly accessible content at this link.",
              ),
            );
            return;
          }
          const type = String(res.headers["content-type"] || "")
            .split(";")[0]
            .toLowerCase();
          if (["video/mp4", "video/webm"].includes(type)) {
            res.destroy();
            accept({ url: url.href, type, body: "" });
            return;
          }
          if (
            ![
              "text/html",
              "application/xhtml+xml",
              "application/rss+xml",
              "application/atom+xml",
              "application/xml",
              "text/xml",
              "application/json",
              "application/feed+json",
            ].includes(type)
          ) {
            res.destroy();
            reject(
              new Error(
                "Paste the video’s public webpage or feed, rather than a file download.",
              ),
            );
            return;
          }
          if (
            Number(res.headers["content-length"] || 0) > maxBytes ||
            (res.headers["content-encoding"] &&
              res.headers["content-encoding"] !== "identity")
          ) {
            res.destroy();
            reject(new Error("This page exceeds the supported metadata size."));
            return;
          }
          let bytes = 0;
          const chunks = [];
          res.on("data", (chunk) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              res.destroy(
                new Error("This page exceeds the supported metadata size."),
              );
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () =>
            accept({
              url: url.href,
              type,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
          res.on("error", reject);
        },
      );
      req.on("error", (error) =>
        reject(
          Object.assign(
            new Error(
              "This public website could not be reached. Please try again later.",
            ),
            { code: error.code },
          ),
        ),
      );
      req.end();
    });
    if (!response.redirect) return response;
    const next = publicUrl(response.redirect, url.href);
    if (resolveRedirect?.(next)) return { url: next.href };
    if (redirects === maxRedirects)
      throw new Error("This website redirects too many times.");
    target = next.href;
  }
}
