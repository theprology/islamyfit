import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const key = (cfg) => {
  if (!/^[a-fA-F0-9]{64}$/.test(cfg.env.CREDENTIAL_ENCRYPTION_KEY || ""))
    throw new Error("Credential encryption is not configured.");
  return Buffer.from(cfg.env.CREDENTIAL_ENCRYPTION_KEY, "hex");
};
function seal(cfg, token) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(cfg), iv);
  cipher.setAAD(Buffer.from("snapchat"));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(token)),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), data]
    .map((v) => v.toString("base64"))
    .join(".");
}
function unseal(cfg, value) {
  const [iv, tag, data] = value.split(".").map((v) => Buffer.from(v, "base64"));
  const cipher = createDecipheriv("aes-256-gcm", key(cfg), iv);
  cipher.setAAD(Buffer.from("snapchat"));
  cipher.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([cipher.update(data), cipher.final()]).toString(),
  );
}
export async function snapchatTokenRequest(cfg, values, fetcher = fetch) {
  const response = await fetcher(
    "https://accounts.snapchat.com/login/oauth2/access_token",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.env.SNAPCHAT_CLIENT_ID,
        client_secret: cfg.env.SNAPCHAT_CLIENT_SECRET,
        ...values,
      }),
    },
  );
  if (!response.ok)
    throw new Error(
      "Snapchat did not grant a connection. Check app access and reconnect.",
    );
  const token = await response.json();
  if (
    !token.access_token ||
    !token.refresh_token ||
    !Number.isFinite(Number(token.expires_in)) ||
    Number(token.expires_in) <= 0
  )
    throw new Error("Snapchat returned an incomplete connection.");
  return {
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    expires_at: Date.now() + Number(token.expires_in) * 1000,
    scope: token.scope || "",
  };
}
export async function snapchatAccessToken(db, cfg, fetcher = fetch) {
  const row = db
    .prepare(
      "SELECT encrypted FROM integration_tokens WHERE platform='snapchat'",
    )
    .get();
  if (!row) return null;
  let token = unseal(cfg, row.encrypted);
  if (token.expires_at <= Date.now() + 120000) {
    token = await snapchatTokenRequest(
      cfg,
      { grant_type: "refresh_token", refresh_token: token.refresh_token },
      fetcher,
    );
    db.prepare(
      "UPDATE integration_tokens SET encrypted=?,updated_at=? WHERE platform='snapchat'",
    ).run(seal(cfg, token), Date.now());
  }
  return token.access_token;
}

export function snapchatAuthRoutes(
  app,
  db,
  cfg,
  admin,
  limiter,
  fetcher = fetch,
) {
  const callback = `${cfg.publicBase}/oauth/snapchat/callback`;
  const secure = cfg.publicBase.startsWith("https:");
  const cookie = "islamyfit_snap_oauth";
  const options = {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/oauth/snapchat",
    maxAge: 600000,
  };
  const noStore = (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
  };
  app.use("/oauth/snapchat", noStore);
  app.get("/api/admin/snapchat/status", admin, (_req, res) =>
    res.json({
      configured: !!(
        cfg.env.SNAPCHAT_CLIENT_ID && cfg.env.SNAPCHAT_CLIENT_SECRET
      ),
      connected: !!db
        .prepare("SELECT 1 FROM integration_tokens WHERE platform='snapchat'")
        .get(),
      publicEmbedsEnabled: cfg.env.ENABLE_SNAPCHAT_PUBLIC === "true",
      callback,
      apiApproval:
        "Public Profile API access must be verified with Snapchat; OAuth registration alone is insufficient.",
    }),
  );
  app.post("/api/admin/snapchat/connect", limiter, admin, (_req, res) => {
    if (!cfg.env.SNAPCHAT_CLIENT_ID || !cfg.env.SNAPCHAT_CLIENT_SECRET)
      return res
        .status(409)
        .json({ error: "Snapchat app credentials are not configured." });
    try {
      key(cfg);
    } catch {
      return res
        .status(409)
        .json({ error: "Credential encryption is not configured." });
    }
    const ticket = randomBytes(32).toString("hex");
    db.prepare("DELETE FROM integration_oauth_states WHERE expires_at<?").run(
      Date.now(),
    );
    db.prepare(
      "INSERT INTO integration_oauth_states(ticket_hash,expires_at) VALUES(?,?)",
    ).run(hash(ticket), Date.now() + 600000);
    res.json({
      authorizationUrl: `${cfg.publicBase}/oauth/snapchat/start?ticket=${ticket}`,
    });
  });
  app.get("/oauth/snapchat/start", limiter, (req, res) => {
    const ticket = String(req.query.ticket || "");
    const state = randomBytes(32).toString("hex");
    const updated = db
      .prepare(
        "UPDATE integration_oauth_states SET state_hash=? WHERE ticket_hash=? AND state_hash IS NULL AND expires_at>?",
      )
      .run(hash(state), hash(ticket), Date.now());
    if (!updated.changes)
      return res
        .status(400)
        .send(
          "This connection link expired or was already opened. Request a fresh link.",
        );
    res.cookie(cookie, state, options);
    const url = new URL("https://accounts.snapchat.com/login/oauth2/authorize");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: cfg.env.SNAPCHAT_CLIENT_ID,
      redirect_uri: callback,
      scope: "snapchat-profile-api",
      state,
    }).toString();
    res.redirect(303, url.href);
  });
  app.get("/oauth/snapchat/callback", limiter, async (req, res) => {
    const state = String(req.query.state || "");
    const browserState = (req.headers.cookie || "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    if (!/^[a-f0-9]{64}$/.test(state) || browserState !== state)
      return res
        .status(400)
        .send(
          "This connection could not be verified. Open a new connection link in the same browser.",
        );
    const row = db
      .prepare(
        "DELETE FROM integration_oauth_states WHERE state_hash=? AND expires_at>? RETURNING ticket_hash",
      )
      .get(hash(state), Date.now());
    res.clearCookie(cookie, { ...options, maxAge: undefined });
    if (!row)
      return res
        .status(400)
        .send("This connection expired or was already used.");
    if (
      req.query.error ||
      typeof req.query.code !== "string" ||
      req.query.code.length > 4096
    )
      return res
        .status(400)
        .send(
          "Snapchat authorization was not granted. Public embeds remain available separately.",
        );
    try {
      const token = await snapchatTokenRequest(
        cfg,
        {
          grant_type: "authorization_code",
          code: req.query.code,
          redirect_uri: callback,
        },
        fetcher,
      );
      db.prepare(
        "INSERT INTO integration_tokens(platform,encrypted,updated_at) VALUES('snapchat',?,?) ON CONFLICT(platform) DO UPDATE SET encrypted=excluded.encrypted,updated_at=excluded.updated_at",
      ).run(seal(cfg, token), Date.now());
      res.redirect(303, "/oauth/snapchat/connected");
    } catch {
      res
        .status(502)
        .send(
          "Snapchat could not finish authorization. Request a new connection link and check API approval.",
        );
    }
  });
  app.get("/oauth/snapchat/connected", (_req, res) =>
    res
      .type("html")
      .send(
        '<meta name="viewport" content="width=device-width"><h1>Snapchat connected to Islamyfit</h1><p>The server connection is saved securely. Public Profile API approval is separate. You can close this page.</p>',
      ),
  );
}
