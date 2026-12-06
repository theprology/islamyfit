import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
try {
  const values = parseEnv(
    readFileSync(fileURLToPath(new URL("../.env", import.meta.url)), "utf8"),
  );
  for (const [k, v] of Object.entries(values))
    if (!process.env[k]) process.env[k] = v;
} catch {}
const [command, arg] = process.argv.slice(2),
  base = (process.env.PUBLIC_BASE_URL || "http://localhost:4100").replace(
    /\/$/,
    "",
  );
const routes = {
  sync: {
    url: `/api/admin/sync/${encodeURIComponent(arg || "")}`,
    method: "POST",
  },
  discover: {
    url: `/api/admin/discover/youtube?q=${encodeURIComponent(arg || "Islamic reminders")}`,
    method: "GET",
  },
  "connect-tiktok": {
    url: `/api/admin/tiktok/${encodeURIComponent(arg || "")}/connect`,
    method: "POST",
  },
  status: { url: "/api/admin/status", method: "GET" },
};
if (!routes[command] || !process.env.ADMIN_TOKEN) {
  console.error(
    'Set ADMIN_TOKEN in .env, then run: npm run operator -- status | sync <creator-id> | discover "topic" | connect-tiktok <creator-id>',
  );
  process.exit(1);
}
try {
  const r = await fetch(base + routes[command].url, {
    method: routes[command].method,
    headers: { Authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
    signal: AbortSignal.timeout(120000),
  });
  const data = await r.json();
  console.log(JSON.stringify(data, null, 2));
  if (!r.ok) process.exitCode = 1;
} catch {
  console.error(
    "Operator request failed. Check the API origin and server availability.",
  );
  process.exitCode = 1;
}
