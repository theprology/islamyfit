import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { request, SourceError } from "./adapters.js";
function key(cfg) {
  const value = cfg.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new SourceError(
      "Creator connections require a 32-byte encryption key.",
      "needs_configuration",
    );
  return Buffer.from(value, "hex");
}
export function saveCredential(db, cfg, id, token) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(cfg), iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(token), "utf8"),
    cipher.final(),
  ]);
  db.prepare(
    "INSERT INTO credentials(creator_id,encrypted) VALUES(?,?) ON CONFLICT(creator_id) DO UPDATE SET encrypted=excluded.encrypted",
  ).run(
    id,
    [iv, cipher.getAuthTag(), ciphertext]
      .map((b) => b.toString("base64"))
      .join("."),
  );
}
export async function getCredential(db, cfg, id) {
  const row = db
    .prepare("SELECT encrypted FROM credentials WHERE creator_id=?")
    .get(id);
  if (!row) return null;
  let token;
  try {
    const [iv, tag, data] = row.encrypted
      .split(".")
      .map((s) => Buffer.from(s, "base64"));
    const cipher = createDecipheriv("aes-256-gcm", key(cfg), iv);
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(tag);
    token = JSON.parse(
      Buffer.concat([cipher.update(data), cipher.final()]).toString(),
    );
  } catch {
    throw new SourceError(
      "Creator credentials could not be decrypted. Reconnect this creator.",
      "needs_authorization",
    );
  }
  if (token.expires_at > Date.now() + 120000) return token;
  const refreshed = await request(
    "https://open.tiktokapis.com/v2/oauth/token/",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: cfg.env.TIKTOK_CLIENT_KEY || "",
        client_secret: cfg.env.TIKTOK_CLIENT_SECRET || "",
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
      }),
    },
  );
  if (!refreshed.access_token)
    throw new SourceError(
      "Creator authorization expired. Reconnect this creator.",
      "needs_authorization",
    );
  const updated = {
    ...refreshed,
    expires_at: Date.now() + refreshed.expires_in * 1000,
  };
  saveCredential(db, cfg, id, updated);
  return updated;
}
