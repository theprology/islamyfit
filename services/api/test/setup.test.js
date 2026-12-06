import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { initializeLocal } from "../../../scripts/local-setup.mjs";
import { inspectConfiguration } from "../../../scripts/preflight.mjs";
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "noor-setup-"));
  mkdirSync(path.join(root, "apps/mobile"), { recursive: true });
  writeFileSync(
    path.join(root, ".env.example"),
    "PUBLIC_BASE_URL=http://localhost:4100\nDEMO_MODE=true\nADMIN_TOKEN=\nCREDENTIAL_ENCRYPTION_KEY=\n",
  );
  writeFileSync(
    path.join(root, "apps/mobile/.env.example"),
    "EXPO_PUBLIC_API_URL=http://localhost:4100\n",
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test("setup writes private internal keys, preserves them on rerun and does not enable sources", (t) => {
  const root = fixture(t);
  const first = initializeLocal(root);
  const file = path.join(root, ".env"),
    before = readFileSync(file, "utf8"),
    env = parseEnv(before);
  assert.equal(first.generated.length, 2);
  assert.equal(env.ADMIN_TOKEN.length, 64);
  assert.equal(env.CREDENTIAL_ENCRYPTION_KEY.length, 64);
  assert.notEqual(env.ADMIN_TOKEN, env.CREDENTIAL_ENCRYPTION_KEY);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(initializeLocal(root).generated.length, 0);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(inspectConfiguration(root).configuredProviders, 0);
});
test("preflight reports missing settings without exposing secret values", (t) => {
  const root = fixture(t);
  initializeLocal(root);
  const file = path.join(root, ".env");
  writeFileSync(
    file,
    readFileSync(file, "utf8") + "YOUTUBE_API_KEY=fixture-never-echo-this\n",
  );
  const report = inspectConfiguration(root);
  assert.equal(report.localReady, true);
  assert.equal(report.liveConfigurationReady, false);
  assert.equal(
    report.platforms.find((p) => p.id === "youtube").state,
    "configured_unverified",
  );
  assert.equal(
    report.platforms.find((p) => p.id === "youtube")
      .approvalAndPlaybackVerified,
    false,
  );
  assert.ok(!JSON.stringify(report).includes("fixture-never-echo-this"));
  assert.ok(
    !JSON.stringify(report).includes(
      parseEnv(readFileSync(file, "utf8")).ADMIN_TOKEN,
    ),
  );
});
test("preflight rejects private mobile configuration and invalid origins", (t) => {
  const root = fixture(t);
  initializeLocal(root);
  writeFileSync(
    path.join(root, "apps/mobile/.env"),
    "EXPO_PUBLIC_API_URL=https://user:secret@example.test\nYOUTUBE_API_KEY=private-value\n",
  );
  const report = inspectConfiguration(root);
  assert.equal(report.localReady, false);
  assert.ok(!JSON.stringify(report).includes("private-value"));
  assert.ok(!JSON.stringify(report).includes("user:secret"));
});
test("setup never rotates existing configured keys or overwrites the mobile origin", (t) => {
  const root = fixture(t);
  writeFileSync(
    path.join(root, ".env"),
    "ADMIN_TOKEN=existing-value\nCREDENTIAL_ENCRYPTION_KEY=existing-encryption-value\n",
  );
  writeFileSync(
    path.join(root, "apps/mobile/.env"),
    "EXPO_PUBLIC_API_URL=https://api.example.test\n",
  );
  initializeLocal(root);
  assert.equal(
    parseEnv(readFileSync(path.join(root, ".env"), "utf8")).ADMIN_TOKEN,
    "existing-value",
  );
  assert.equal(
    parseEnv(readFileSync(path.join(root, "apps/mobile/.env"), "utf8"))
      .EXPO_PUBLIC_API_URL,
    "https://api.example.test",
  );
  assert.equal(inspectConfiguration(root).localReady, false);
});
