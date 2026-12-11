import path from "node:path";
import { fileURLToPath } from "node:url";

export function config(env = process.env) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const publicBase = (env.PUBLIC_BASE_URL || "http://localhost:4100").replace(
    /\/$/,
    "",
  );
  const parsed = new URL(publicBase);
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/"
  )
    throw new Error("PUBLIC_BASE_URL must be an HTTP(S) origin");
  if (
    env.NODE_ENV === "production" &&
    (parsed.protocol !== "https:" ||
      !env.ADMIN_TOKEN ||
      env.ADMIN_TOKEN.length < 32 ||
      env.DEMO_MODE !== "false")
  )
    throw new Error(
      "Production requires HTTPS PUBLIC_BASE_URL, DEMO_MODE=false, and ADMIN_TOKEN of at least 32 characters",
    );
  const interval = Number(env.SYNC_INTERVAL_SECONDS || 900);
  if (!Number.isFinite(interval) || interval < 60)
    throw new Error("SYNC_INTERVAL_SECONDS must be at least 60");
  return {
    env,
    aiFiltering: env.AI_FILTER_ENABLED === "true",
    hideSnapchatFeed: env.HIDE_SNAPCHAT_FEED === "true",
    port: Number(env.PORT || 4100),
    publicBase,
    dbPath: env.DB_PATH || path.join(root, "data/noor.db"),
    demo: env.DEMO_MODE !== "false",
    production: env.NODE_ENV === "production",
    syncSeconds: interval,
    adminToken: env.ADMIN_TOKEN || "",
    donationUrl: env.DONATION_URL || "",
    origins: (
      env.CORS_ORIGINS ||
      "http://localhost:8081,http://localhost:8082,http://localhost:19006"
    )
      .split(",")
      .map((s) => s.trim()),
  };
}
