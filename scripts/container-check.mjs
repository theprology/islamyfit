import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const image = process.env.NOOR_TEST_IMAGE || "noor:local-audit";
const prefix = `noor-audit-${process.pid}`,
  volume = `${prefix}-data`,
  api = `${prefix}-api`,
  worker = `${prefix}-worker`;
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const base = "http://127.0.0.1:4198";
const admin = "local-container-fixture-not-a-production-secret";
const environment = [
  "-e",
  "NODE_ENV=production",
  "-e",
  "DEMO_MODE=false",
  "-e",
  "PUBLIC_BASE_URL=https://noor.example.test",
  "-e",
  `ADMIN_TOKEN=${admin}`,
  "-v",
  `${volume}:/app/data`,
];
async function waitFor(check, label) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out: ${label}`);
}
const startApi = () =>
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    api,
    ...environment,
    "-p",
    "127.0.0.1:4198:4100",
    image,
  );
try {
  docker("volume", "create", volume);
  startApi();
  const health = await waitFor(async () => {
    const r = await fetch(`${base}/health`);
    return r.ok ? await r.json() : false;
  }, "API startup");
  assert.equal(health.mode, "live");
  assert.equal(docker("exec", api, "id", "-u"), "1000");
  const session = await fetch(`${base}/api/sessions`, { method: "POST" }).then(
    (r) => r.json(),
  );
  const response = await fetch(`${base}/api/creators`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({ url: "https://youtube.com/@containerfixture" }),
  });
  assert.equal(response.status, 201);
  docker(
    "run",
    "--rm",
    "-d",
    "--name",
    worker,
    ...environment,
    image,
    "node",
    "services/api/src/worker.js",
  );
  await waitFor(async () => {
    const status = await fetch(`${base}/api/admin/status`, {
      headers: { Authorization: `Bearer ${admin}` },
    }).then((r) => r.json());
    return status.recentSync?.some((c) => c.nextSync > 0);
  }, "worker accessing shared database");
  assert.equal(
    docker("inspect", "--format", "{{.State.Running}}", worker),
    "true",
  );
  docker("stop", worker);
  docker("stop", api);
  startApi();
  await waitFor(async () => {
    const r = await fetch(`${base}/health`);
    return r.ok;
  }, "API restart");
  const creators = await fetch(`${base}/api/creators`).then((r) => r.json());
  assert.equal(creators.items.length, 1);
  assert.equal(creators.items[0].handle, "@containerfixture");
  console.log(
    JSON.stringify(
      {
        image,
        productionStartup: true,
        nonRootUid: 1000,
        apiAndWorkerSharedDatabase: true,
        persistsAcrossContainerRestart: true,
        liveProviderCalls: false,
      },
      null,
      2,
    ),
  );
} finally {
  for (const name of [worker, api])
    try {
      docker("stop", name);
    } catch {}
  try {
    docker("volume", "rm", volume);
  } catch {}
}
