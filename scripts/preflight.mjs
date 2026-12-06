import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLATFORMS, availability } from "../services/api/src/platforms.js";
import { config } from "../services/api/src/config.js";
import { projectRoot } from "./local-setup.mjs";

export function inspectConfiguration(root = projectRoot) {
  const errors = [],
    warnings = [];
  const serverFile = path.join(root, ".env"),
    mobileFile = path.join(root, "apps/mobile/.env");
  let env = {},
    mobile = {};
  for (const [file, assign] of [
    [
      serverFile,
      (v) => {
        env = v;
      },
    ],
    [
      mobileFile,
      (v) => {
        mobile = v;
      },
    ],
  ]) {
    if (!existsSync(file)) {
      errors.push(
        `${file === serverFile ? "Server" : "Mobile"} configuration is missing. Run npm run setup.`,
      );
      continue;
    }
    try {
      assign(parseEnv(readFileSync(file, "utf8")));
    } catch {
      errors.push(
        `${file === serverFile ? "Server" : "Mobile"} configuration could not be parsed.`,
      );
    }
  }
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32)
    errors.push("ADMIN_TOKEN must contain at least 32 characters.");
  if (!/^[a-f\d]{64}$/i.test(env.CREDENTIAL_ENCRYPTION_KEY || ""))
    errors.push(
      "CREDENTIAL_ENCRYPTION_KEY must contain 64 hexadecimal characters.",
    );
  try {
    config(env);
  } catch {
    errors.push(
      "Server origin, sync interval, or production settings are invalid.",
    );
  }
  let serverOrigin, mobileOrigin;
  function origin(value) {
    const u = new URL(value);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/"
    )
      throw Error();
    return u;
  }
  try {
    serverOrigin = origin(env.PUBLIC_BASE_URL || "http://localhost:4100");
  } catch {
    errors.push("PUBLIC_BASE_URL must be a plain HTTP(S) origin.");
  }
  try {
    mobileOrigin = origin(mobile.EXPO_PUBLIC_API_URL || "");
  } catch {
    errors.push("EXPO_PUBLIC_API_URL must be a plain HTTP(S) API origin.");
  }
  if (Object.keys(mobile).some((k) => k !== "EXPO_PUBLIC_API_URL"))
    errors.push(
      "Mobile .env may only contain EXPO_PUBLIC_API_URL; keep provider and operator settings server-side.",
    );
  if (
    serverOrigin &&
    mobileOrigin &&
    serverOrigin.origin !== mobileOrigin.origin
  )
    warnings.push(
      "Mobile and server origins differ. Confirm that both identify the same reachable backend.",
    );
  if (
    mobileOrigin &&
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(mobileOrigin.hostname)
  )
    warnings.push(
      "The mobile origin is local-only. A physical phone needs a reachable LAN or HTTPS origin.",
    );
  if (env.DEMO_MODE !== "false")
    warnings.push(
      "Demo mode is enabled; illustrated previews remain in the feed.",
    );
  if (!env.DONATION_URL)
    warnings.push("Donation destination is not configured.");
  else
    try {
      if (origin(env.DONATION_URL).protocol !== "https:") throw Error();
    } catch {
      // Support pages can contain paths, unlike API origins.
      try {
        const u = new URL(env.DONATION_URL);
        if (u.protocol !== "https:" || u.username || u.password) throw Error();
      } catch {
        errors.push(
          "DONATION_URL must be an HTTPS support-page URL without embedded credentials.",
        );
      }
    }
  const platforms = PLATFORMS.map((p) => {
    const state = availability(p.id, { env });
    const required =
      p.id === "tiktok"
        ? ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"]
        : p.requires;
    const missing = required.filter((k) =>
      k === "ENABLE_BLUESKY" ? env[k] !== "true" : !env[k]?.trim(),
    );
    return {
      id: p.id,
      name: p.name,
      state:
        p.id === "tiktok" && missing.length
          ? "needs_configuration"
          : state.state === "ready"
            ? "configured_unverified"
            : state.state,
      missing,
      approvalAndPlaybackVerified: false,
    };
  });
  const configured = platforms.filter(
    (p) => p.state === "configured_unverified",
  ).length;
  const liveErrors = [...errors];
  if (env.DEMO_MODE !== "false")
    liveErrors.push("Disable DEMO_MODE before live-mode acceptance.");
  if (
    serverOrigin?.protocol !== "https:" ||
    mobileOrigin?.protocol !== "https:"
  )
    liveErrors.push(
      "Live device setup requires HTTPS server and mobile origins.",
    );
  if (!configured)
    liveErrors.push(
      "No source currently has its required server configuration.",
    );
  return {
    localReady: errors.length === 0,
    liveConfigurationReady: liveErrors.length === 0,
    errors,
    warnings,
    liveErrors,
    configuredProviders: configured,
    platforms,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const report = inspectConfiguration();
  if (process.argv.includes("--json"))
    console.log(JSON.stringify(report, null, 2));
  else {
    console.log(
      `Local configuration: ${report.localReady ? "READY" : "NEEDS SETUP"}`,
    );
    for (const error of report.errors) console.log(`Required: ${error}`);
    for (const warning of report.warnings) console.log(`Note: ${warning}`);
    console.log(
      "\nPlatform configuration (presence checks only; no provider requests):",
    );
    for (const p of report.platforms)
      console.log(
        `${p.name}: ${p.state}${p.missing.length ? ` — missing ${p.missing.join(", ")}` : ""}`,
      );
    console.log(
      "\nProvider permissions, live content and phone playback are not verified by this command.",
    );
    if (process.argv.includes("--live"))
      for (const error of report.liveErrors)
        console.log(`Live setup: ${error}`);
  }
  if (
    !(process.argv.includes("--live")
      ? report.liveConfigurationReady
      : report.localReady)
  )
    process.exitCode = 1;
}
