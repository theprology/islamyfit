import { blockCreator } from "./creator-blocks.js";
import { rememberSeen, removalPage } from "./viewer-history.js";
import { snapchatWebMedia, snapchatWebPlayer } from "./snapchat-web-player.js";
import { bannedSharedVideo, sharedLinkHash } from "./shared-video.js";
import { snapchatAuthRoutes } from "./snapchat-auth.js";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  hash,
  addCreator,
  publicVideo,
  visibleVideo,
  quarantineUnchecked,
} from "./store.js";
import { PLATFORMS, parseProfile, availability } from "./platforms.js";
import { resolveProfile } from "./resolve-profile.js";
import { syncCreator } from "./sync.js";
import { discoverYouTube, request } from "./adapters.js";
import { saveCredential } from "./tokens.js";
import { feedPage } from "./feed.js";
import { embedHtml } from "./embed.js";

import { checkYouTubeAvailability } from "./youtube-availability.js";

export function createApp(db, cfg) {
  // Backfill stable public-link aliases before metadata expiry can remove rows.
  for (const v of db
    .prepare(
      "SELECT v.url,v.source_key FROM videos v JOIN removals r ON r.source_key=v.source_key",
    )
    .all()) {
    const alias = sharedLinkHash(v.url);
    if (alias)
      db.prepare(
        "INSERT OR IGNORE INTO removal_aliases(alias_hash,source_key) VALUES(?,?)",
      ).run(alias, v.source_key);
  }
  db.exec("UPDATE videos SET available=0 WHERE source_key IN (SELECT source_key FROM removals) OR 'watch:'||feed_rank('watched',source_key) IN (SELECT source_key FROM removals)");
  quarantineUnchecked(db, cfg);
  const app = express();
  app.disable("x-powered-by");
  if (cfg.env.TRUST_PROXY_HOPS)
    app.set("trust proxy", Number(cfg.env.TRUST_PROXY_HOPS));
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );
  app.use(
    cors({
      origin(origin, cb) {
        cb(null, !origin || cfg.origins.includes(origin));
      },
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  app.use("/api/feed", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "12kb" }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const writeLimit = rateLimit({
    windowMs: 60000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a minute." },
  });
  const sessionLimit = rateLimit({
    windowMs: 3600000,
    limit: 30,
    legacyHeaders: false,
    message: {
      error: "Please wait before creating another anonymous session.",
    },
  });
  const submissionsPerUser = Math.max(1, Math.min(1000,
    Math.floor(Number(cfg.env.CREATOR_SUBMISSIONS_PER_HOUR) || 300)));
  const submissionsPerNetwork = Math.max(1, Math.min(5000,
    Math.floor(Number(cfg.env.CREATOR_SUBMISSIONS_PER_IP_HOUR) || 600)));
  const creatorNetworkLimit = rateLimit({
    windowMs: 3600000,
    limit: submissionsPerNetwork,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many channel submissions from this network. Please try again later." },
  });
  const creatorLimit = rateLimit({
    windowMs: 3600000,
    limit: submissionsPerUser,
    keyGenerator: (req) => req.sessionId,
    skipFailedRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(req, res) {
      const seconds = Math.max(1, Math.ceil(((req.rateLimit.resetTime?.getTime() || Date.now() + 3600000) - Date.now()) / 1000));
      const minutes = Math.ceil(seconds / 60);
      res.status(429).json({
        error: `You can add up to ${submissionsPerUser} channels per hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        retryAfterSeconds: seconds,
      });
    },
  });
  function session(req, res, next) {
    const token = req.get("authorization")?.replace(/^Bearer /, "");
    const row =
      token && /^[a-f0-9]{64}$/.test(token)
        ? db
            .prepare("SELECT id FROM sessions WHERE token_hash=?")
            .get(hash(token))
        : null;
    if (!row)
      return res
        .status(401)
        .json({ error: "Anonymous session expired. Please retry." });
    req.sessionId = row.id;
    next();
  }
  function optionalSession(req) {
    const token = req.get("authorization")?.replace(/^Bearer /, "");
    return token
      ? db
          .prepare("SELECT id FROM sessions WHERE token_hash=?")
          .get(hash(token))?.id
      : null;
  }
  function admin(req, res, next) {
    const value = req.get("authorization")?.replace(/^Bearer /, "") || "";
    const a = Buffer.from(value),
      b = Buffer.from(cfg.adminToken);
    if (!b.length || a.length !== b.length || !timingSafeEqual(a, b))
      return res
        .status(401)
        .json({ error: "Operator authorization required." });
    next();
  }
  function input(schema, req) {
    return schema.parse(req.body);
  }
  app.get("/health", (_req, res) =>
    res.json({
      ok: db.prepare("SELECT 1 AS ok").get().ok === 1,
      mode: cfg.demo ? "demo" : "live",
      version: "0.1.0",
    }),
  );
  app.get("/api/update-policy", (_req, res) => {
    const minimum = (value) => /^[1-9][0-9]{0,8}$/.test(value || "") ? Number(value) : 0;
    res.set("Cache-Control", "no-store").json({
      ios: minimum(cfg.env.MIN_IOS_BUILD),
      android: minimum(cfg.env.MIN_ANDROID_BUILD),
    });
  });
  app.get("/api/config", (_req, res) =>
    res.json({
      name: "Islamyfit",
      demo: cfg.demo,
      donationEnabled: !!cfg.donationUrl,
      donationUrl: /^https:\/\//.test(cfg.donationUrl) ? cfg.donationUrl : null,
      platforms: PLATFORMS.filter(p => p.id !== "snapchat" || cfg.env.DISABLE_SNAPCHAT_IMPORTS !== "true").map((p) => ({
        id: p.id,
        name: p.name,
        mode: p.mode,
        note: p.note,
        ...availability(p.id, cfg),
      })),
    }),
  );
  app.post("/api/sessions", sessionLimit, (_req, res) => {
    const token = randomBytes(32).toString("hex"),
      id = randomBytes(16).toString("hex");
    db.prepare(
      "INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)",
    ).run(id, hash(token), Date.now());
    res.status(201).json({ token });
  });
  const feed = (req, res) => {
    const watched = req.method === "POST" ? req.body?.watched : [];
    if (!Array.isArray(watched) || watched.length > 100000 ||
        watched.some((key) => typeof key !== "string" || !/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(key)))
      return res.status(400).json({ error: "Invalid watched history." });
    const limit = Math.min(
      30,
      Math.max(1, Math.floor(Number(req.query.limit)) || 12),
    );
    const platform =
      typeof req.query.platform === "string" ? req.query.platform : null;
    const language =
      typeof req.query.language === "string" && req.query.language !== "all"
        ? req.query.language
        : null;
    if (language && !/^(?:[a-z]{2,3}|unknown)$/.test(language))
      return res.status(400).json({ error: "Invalid language." });
    const countries =
      typeof req.query.countries === "string" &&
      req.query.countries !== "worldwide"
        ? [
            ...new Set(
              req.query.countries
                .split(",")
                .map((c) => c.trim().toUpperCase())
                .filter(Boolean),
            ),
          ].sort()
        : [];
    if (countries.length > 250 || countries.some((c) => !/^[A-Z]{2}$/.test(c)))
      return res.status(400).json({ error: "Invalid countries." });
    const exclude =
      typeof req.query.exclude === "string"
        ? [...new Set(req.query.exclude.split(",").filter(Boolean))]
        : [];
    if (
      exclude.length > 200 ||
      exclude.some((id) => !/^[a-f0-9-]{24,64}$/.test(id))
    )
      return res.status(400).json({ error: "Invalid exclusions." });
    const favorites =
      typeof req.query.favorites === "string"
        ? req.query.favorites.split(",").filter(Boolean)
        : [];
    const creator =
      typeof req.query.creator === "string" ? req.query.creator : null;
    if (
      favorites.length > 100 ||
      [...favorites, ...(creator ? [creator] : [])].some(
        (id) => !/^[a-f0-9-]{36}$/.test(id),
      )
    )
      return res.status(400).json({ error: "Invalid creator selection." });
    const viewerSession = optionalSession(req);
    rememberSeen(db, viewerSession, watched);
    let result;
    try {
      result = feedPage(db, cfg, {
        limit,
        platform,
        cursor: req.query.cursor,
        language,
        countries,
        exclude,
        watched,
        sessionId: viewerSession,
        drainShared: req.method === "POST",
        favorites,
        creator,
        live: req.query.live === "true",
      });
    } catch (e) {
      if (e.message === "Invalid feed cursor.")
        return res.status(400).json({ error: e.message });
      throw e;
    }
    const { page, nextCursor, sharedPass } = result,
      sid = optionalSession(req);
    res.json({
      items: page.map((v) => publicVideo(db, v, sid)),
      nextCursor,
      sharedPass,
    });
  };
  app.get("/api/feed", feed);
  app.post("/api/feed", writeLimit, feed);
  const historyLimit = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false });
  app.post("/api/watched", historyLimit, session, (req, res) => {
    const { keys } = input(z.object({ keys: z.array(z.string().regex(/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/)).max(128) }), req);
    rememberSeen(db, req.sessionId, keys);
    res.json({ saved: true });
  });
  app.get("/api/removals", (req, res) => {
    const raw = String(req.query.after ?? "0");
    const after = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(after)) return res.status(400).json({ error: "Invalid removal cursor." });
    res.json(removalPage(db, after));
  });
  app.get("/api/videos/:id/availability", (req, res) =>
    res
      .status(visibleVideo(db, req.params.id, cfg.aiFiltering, cfg.hideSnapchatFeed) ? 200 : 404)
      .json({ available: !!visibleVideo(db, req.params.id, cfg.aiFiltering, cfg.hideSnapchatFeed) }),
  );
  app.get("/api/availability", (req, res) => {
    const ids = String(req.query.ids || "")
      .split(",")
      .filter(Boolean);
    if (ids.length > 100 || ids.some((id) => !/^[-a-zA-Z0-9]+$/.test(id)))
      return res.status(400).json({ error: "Invalid video identifiers." });
    const visible = ids
      .map((id) => visibleVideo(db, id, cfg.aiFiltering, cfg.hideSnapchatFeed))
      .filter(Boolean);
    res.json({
      unavailable: ids.filter((id) => !visible.some((v) => v.id === id)),
      videos: visible.map((v) => publicVideo(db, v, optionalSession(req))),
    });
  });
  app.get("/api/creators", (_req, res) =>
    res.json({
      items: db
        .prepare(
          "SELECT id,platform,handle,url,name,state,message,last_sync AS lastSync,created_at AS createdAt FROM creators ORDER BY created_at DESC LIMIT 200",
        )
        .all(),
    }),
  );
  const playbackChecks = new Set();
  app.post("/api/videos/:id/verify-playback", writeLimit, async (req, res) => {
    const videoId = req.params.id;
    if (playbackChecks.size >= 5 || playbackChecks.has(videoId))
      return res.sendStatus(202);
    playbackChecks.add(videoId);
    try {
      await checkYouTubeAvailability(db, cfg, { videoId });
      res.sendStatus(204);
    } catch {
      res.sendStatus(503);
    } finally {
      playbackChecks.delete(videoId);
    }
  });
  app.post(
    "/api/creators",
    writeLimit,
    session,
    creatorNetworkLimit,
    creatorLimit,
    async (req, res) => {
      const { url } = input(
        z.object({ url: z.string().trim().min(8).max(4096) }),
        req,
      );
      if (cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true") {
        try {
          const host = new URL(url).hostname.toLowerCase();
          if (host === "snapchat.com" || host.endsWith(".snapchat.com"))
            return res.status(400).json({ error: "Snapchat imports have been removed from Islamyfit." });
        } catch { /* Link validation below provides the normal error. */ }
      }
      if (bannedSharedVideo(db, url))
        return res.status(409).json({
          error:
            "This video is banned from Islamyfit and cannot be added again.",
        });
      let profile;
      try {
        profile = await resolveProfile(url, cfg);
      } catch (e) {
        const error = /redirects too many times/i.test(e.message)
          ? "This shared link couldn’t be opened. Try copying the direct public video or creator profile link."
          : e.message;
        return res.status(400).json({ error });
      }
      if (profile.platform === "snapchat" && cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true")
        return res.status(400).json({ error: "Snapchat imports have been removed from Islamyfit." });
      if (bannedSharedVideo(db, url, profile.sharedVideoKeys || []))
        return res.status(409).json({
          error:
            "This video is banned from Islamyfit and cannot be added again.",
        });
      const readiness = availability(profile.platform, cfg);
      const result = addCreator(db, profile, readiness);
      const canStart = readiness.state === "ready" ||
        (profile.platform === "tiktok" && Boolean(db.prepare(
          "SELECT 1 FROM credentials WHERE creator_id=?",
        ).get(result.creator.id)));
      const creatorId = result.creator.id;
      const firstShare = db.prepare("INSERT OR IGNORE INTO worker_state(key,value) VALUES(?,?)")
        .run("user-import:" + creatorId, String(Date.now())).changes > 0;
      const startNow = canStart && (firstShare || result.sourceUpdated);
      if (startNow)
        db.prepare("UPDATE creators SET next_sync=0 WHERE id=?").run(creatorId);
      let firstBatch;
      if (startNow) {
        const job = syncCreator(db, cfg, creatorId, undefined, { firstPageOnly: true })
          .catch(() => ({ error: true }));
        let timeout;
        try {
          firstBatch = await Promise.race([
            job,
            new Promise((resolve) => { timeout = setTimeout(resolve, 12000); }),
          ]);
        } finally {
          clearTimeout(timeout);
        }
      }
      const creator = db.prepare("SELECT * FROM creators WHERE id=?").get(creatorId);
      const history = db.prepare("SELECT cursor FROM backfills WHERE creator_id=?").get(creatorId);
      const continuing = "Public videos will appear as they’re imported.";
      let importMessage = creator.message;
      if (!result.created) {
        const already = "This creator is already added. ";
        if (creator.state === "waiting_quota") {
          importMessage = already + (history?.cursor === "done"
            ? "New-upload checks will resume when the request allowance is available."
            : "Their full available public video history will continue importing when the request allowance is available.");
        } else if (!canStart || firstBatch?.error) {
          importMessage = already + creator.message;
        } else {
          importMessage = already + (history?.cursor === "done" && !result.sourceUpdated
            ? "New uploads are checked automatically."
            : "Their full available public video history will continue importing automatically.");
        }
      } else if (canStart && creator.state === "waiting_quota") {
        importMessage = "Creator saved. Importing will resume automatically.";
      } else if (canStart && !firstBatch?.error) {
        if (!startNow) {
          importMessage = history?.cursor === "done"
            ? "This creator is already added. New uploads are checked automatically."
            : "This creator is already added. " + continuing;
        } else if (firstBatch?.imported) {
          importMessage = firstBatch.historyComplete
            ? "Creator saved. Public videos are now in the feed."
            : "Creator saved. " + continuing;
        } else if (firstBatch && !firstBatch.skipped && firstBatch.historyComplete) {
          importMessage = "Creator saved. No new playable public videos were added to the feed.";
        } else {
          importMessage = "Creator saved. " + continuing;
        }
      }
      res.status(result.created ? 201 : 200).json({
        created: result.created,
        creator: {
          id: result.creator.id,
          name: result.creator.name,
          platform: result.creator.platform,
          state: creator.state,
          message: creator.message,
        },
        message: importMessage,
      });
    },
  );
  app.put("/api/videos/:id/reactions", writeLimit, session, (req, res) => {
    const { kind, selected } = input(
      z.object({ kind: z.enum(["like", "love", "inspired"]).nullable(), selected: z.boolean().optional() }),
      req,
    );
    if (!visibleVideo(db, req.params.id, cfg.aiFiltering, cfg.hideSnapchatFeed))
      return res
        .status(404)
        .json({ error: "This video is no longer available." });
    db.exec("BEGIN IMMEDIATE");
    try {
      // Older clients keep their single-reaction replacement behavior.
      if (selected === undefined || kind === null)
        db.prepare("DELETE FROM reactions WHERE video_id=? AND session_id=?").run(req.params.id, req.sessionId);
      if (kind && selected !== false)
        db.prepare("INSERT OR IGNORE INTO reactions(video_id,session_id,kind) VALUES(?,?,?)").run(req.params.id, req.sessionId, kind);
      else if (kind)
        db.prepare("DELETE FROM reactions WHERE video_id=? AND session_id=? AND kind=?").run(req.params.id, req.sessionId, kind);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    res.json(
      publicVideo(
        db,
        visibleVideo(db, req.params.id, cfg.aiFiltering, cfg.hideSnapchatFeed),
        req.sessionId,
      ),
    );
  });
  app.post("/api/videos/:id/non-islamic", writeLimit, session, (req, res) => {
    const { watchKey } = input(z.object({ confirmed: z.literal(true), watchKey: z.string().regex(/^[a-f0-9]{64}$/).optional() }), req);
    const v = db.prepare("SELECT * FROM videos WHERE id=?").get(req.params.id);
    if (!v && !watchKey) return res.status(404).json({ error: "Video not found." });
    // A loaded card can outlive its expiring metadata row. Its stable watch key
    // still lets a confirmed report ban that source permanently.
    const removedSource = v?.source_key || "watch:" + watchKey;
    db.prepare(
      "INSERT OR IGNORE INTO removals(source_key,session_id,created_at,reason) VALUES(?,?,?,?)",
    ).run(removedSource, req.sessionId, Date.now(), "non-islamic");
    if (v) db.prepare("UPDATE videos SET available=0 WHERE source_key=?").run(v.source_key);
    const alias = v ? sharedLinkHash(v.url) : null;
    if (alias)
      db.prepare(
        "INSERT OR IGNORE INTO removal_aliases(alias_hash,source_key) VALUES(?,?)",
      ).run(alias, v.source_key);
    res.json({
      removed: true,
      message: "Removed from the shared feed and blocked from reimport.",
    });
  });
  app.delete("/api/session", writeLimit, session, (req, res) => {
    // Keep the shared exclusion list without retaining the reporting guest's identity.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (
        db
          .prepare("SELECT 1 FROM removals WHERE session_id=?")
          .get(req.sessionId)
      ) {
        db.prepare(
          "INSERT OR IGNORE INTO sessions(id,token_hash,created_at) VALUES(?,?,?)",
        ).run("system-removals", hash(randomBytes(32)), 0);
        db.prepare(
          "UPDATE removals SET session_id='system-removals' WHERE session_id=?",
        ).run(req.sessionId);
      }
      db.prepare("DELETE FROM reactions WHERE session_id=?").run(req.sessionId);
      db.prepare("DELETE FROM sessions WHERE id=?").run(req.sessionId);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    res.json({ reset: true });
  });
  app.get('/api/playback/youtube/:id', (req,res)=>{
    const video=visibleVideo(db,req.params.id,cfg.aiFiltering,cfg.hideSnapchatFeed);
    res.set('Cache-Control','no-store');
    if(!video||video.demo||video.platform!=='youtube')return res.sendStatus(404);
    const sid=optionalSession(req);
    if(req.query.startup==='1' && sid && db.prepare('SELECT 1 FROM viewer_seen WHERE session_id=? AND watch_key=?').get(sid,hash('watched:'+video.source_key))) return res.sendStatus(409);
    res.json({remoteId:video.remote_id,video:publicVideo(db,video,sid)});
  });
  app.get(["/embed/:id", "/embed/youtube-shell"], async (req, res) => {
    const warmYoutube=req.path==='/embed/youtube-shell';
    const video = warmYoutube ? {id:null,platform:'youtube',remote_id:null,title:'Islamyfit',demo:false} : visibleVideo(db, req.params.id, cfg.aiFiltering, cfg.hideSnapchatFeed);
    res.set("Cache-Control", "no-store");
    if (!video || (!cfg.demo && video.demo))
      return res
        .status(404)
        .type("html")
        .send("<h1>This video is no longer available.</h1>");
    // YouTube requires an HTTP Referer on embed requests to identify this app.
    if (video.platform === "youtube")
      res.set("Referrer-Policy", "strict-origin-when-cross-origin");
    let snapchatMedia = null;
    if (video.platform === "snapchat" && req.query.player === "web") {
      try {
        snapchatMedia = await snapchatWebMedia(video);
      } catch {
        return res
          .status(502)
          .type("html")
          .send(
            '<body style="background:#000;color:white;font-family:system-ui;text-align:center;padding:30px"><p>Could not connect to this video.</p><button onclick="location.reload()">Retry video</button></body>',
          );
      }
    }
    let mediaOrigin = "'none'";
    if (snapchatMedia) mediaOrigin = "https://sc-cdn.net https://*.sc-cdn.net";
    if (video.platform === "website") {
      try {
        const p = JSON.parse(video.playback_json || "{}");
        const u = new URL(p.url);
        if (
          p.kind === "video" &&
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          !u.port
        )
          mediaOrigin = u.origin;
      } catch {}
    }
    res.set(
      "Content-Security-Policy",
      `media-src ${mediaOrigin}; default-src 'self'; script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com https://platform.twitter.com https://cdn.syndication.twimg.com https://*.twimg.com https://www.threads.com https://www.threads.net https://embed.reddit.com https://telegram.org; style-src 'self' 'unsafe-inline'; img-src https: data:; frame-src https://www.snapchat.com https://www.youtube.com https://www.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https://instagram.com https://www.facebook.com https://player.vimeo.com https://player.twitch.tv https://platform.twitter.com https://syndication.twitter.com https://www.threads.com https://www.threads.net https://embed.reddit.com https://www.redditmedia.com https://t.me https://telegram.org https://geo.dailymotion.com https://embed.bsky.app ${(
        cfg.env.PEERTUBE_ALLOWED_HOSTS || ""
      )
        .split(",")
        .map((h) => h.trim())
        .filter((h) => /^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(h))
        .map((h) => "https://" + h)
        .join(
          " ",
        )}; connect-src 'self' https://www.youtube.com https://s.ytimg.com https://www.snapchat.com https://static.snapchat.com https://bolt-gcdn.sc-cdn.net https://*.twitter.com https://*.x.com https://*.threads.com https://*.threads.net https://embed.reddit.com https://telegram.org; object-src 'none'; base-uri 'none'`,
    );
    res.type("html").send(
      snapchatMedia
        ? embedHtml(video, {
            ...cfg,
            snapchatWebBody: snapchatWebPlayer(snapchatMedia, cfg.publicBase, {
              autoAdvance: req.query.autonext === "1",
              autoplay: req.query.autoplay !== "0",
            }),
          })
        : embedHtml(video, { ...cfg, autoplay: !warmYoutube && req.query.autoplay !== "0", initialYoutube: !warmYoutube && req.query.initial === "1", continuePreparedBuffer: req.query.prepareBuffer === "1", warmYoutube }),
    );
  });
  app.get("/api/admin/status", admin, (_req, res) =>
    res.json({
      screening: {
        dailyBudgetSeconds: Number(cfg.env.AI_DAILY_SECONDS || 25200),
        usedSeconds: Math.floor(
          Number(
            db
              .prepare("SELECT value FROM worker_state WHERE key=?")
              .get("ai-usage:" + new Date().toISOString().slice(0, 10))
              ?.value || 0,
          ) / 1000,
        ),
        discoveryIntervalSeconds: Number(
          cfg.env.DISCOVERY_INTERVAL_SECONDS || 21600,
        ),
      },
      creators: db
        .prepare("SELECT state,count(*) AS count FROM creators GROUP BY state")
        .all(),
      videos: db
        .prepare(
          "SELECT platform,count(*) AS count FROM videos GROUP BY platform",
        )
        .all(),
      removals: db.prepare("SELECT count(*) AS count FROM removals").get()
        .count,
      discovery: db
        .prepare(
          "SELECT query,state,message,last_run AS lastRun,next_run AS nextRun FROM discovery_jobs",
        )
        .all(),
      recentSync: db
        .prepare(
          "SELECT name,platform,state,message,last_sync AS lastSync,next_sync AS nextSync FROM creators ORDER BY created_at DESC LIMIT 50",
        )
        .all(),
    }),
  );
  app.post("/api/admin/creators/:id/block", writeLimit, admin, (req,res) => {
    const {reason} = input(z.object({confirmed:z.literal(true),reason:z.string().trim().min(3).max(500)}),req);
    if (!db.prepare("SELECT 1 FROM creators WHERE id=?").get(req.params.id))
      return res.status(404).json({error:"Creator not found."});
    res.json(blockCreator(db,req.params.id,reason));
  });
  app.post("/api/admin/sync/:id", writeLimit, admin, async (req, res) => {
    if (!db.prepare("SELECT id FROM creators WHERE id=?").get(req.params.id))
      return res.status(404).json({ error: "Creator not found." });
    res.json(await syncCreator(db, cfg, req.params.id));
  });
  app.get(
    "/api/admin/discover/youtube",
    writeLimit,
    admin,
    async (req, res) => {
      const q = z.string().min(2).max(150).parse(req.query.q);
      res.json({ items: await discoverYouTube(q, cfg) });
    },
  );
  snapchatAuthRoutes(app, db, cfg, admin, writeLimit);
  app.post("/api/admin/tiktok/:id/connect", writeLimit, admin, (req, res) => {
    const c = db
      .prepare("SELECT * FROM creators WHERE id=? AND platform='tiktok'")
      .get(req.params.id);
    if (!c) return res.status(404).json({ error: "TikTok creator not found." });
    if (
      !cfg.env.TIKTOK_CLIENT_KEY ||
      !cfg.env.TIKTOK_CLIENT_SECRET ||
      !/^[a-fA-F0-9]{64}$/.test(cfg.env.CREDENTIAL_ENCRYPTION_KEY || "")
    )
      return res.status(409).json({
        error:
          "Set TikTok client credentials and a credential encryption key first.",
      });
    const state = randomBytes(32).toString("hex");
    db.prepare("DELETE FROM oauth_states WHERE expires_at<?").run(Date.now());
    db.prepare("INSERT INTO oauth_states VALUES(?,?,?)").run(
      hash(state),
      c.id,
      Date.now() + 600000,
    );
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
    for (const [k, v] of Object.entries({
      client_key: cfg.env.TIKTOK_CLIENT_KEY,
      scope: "user.info.basic,user.info.profile,video.list",
      response_type: "code",
      redirect_uri: `${cfg.publicBase}/oauth/tiktok/callback`,
      state,
    }))
      url.searchParams.set(k, v);
    res.json({ authorizationUrl: url.href });
  });
  app.get("/oauth/tiktok/callback", async (req, res) => {
    const state = String(req.query.state || "");
    const row = db
      .prepare("SELECT * FROM oauth_states WHERE state_hash=? AND expires_at>?")
      .get(hash(state), Date.now());
    if (!row)
      return res
        .status(400)
        .send(
          "This connection link expired or was already used. Request a new one.",
        );
    db.prepare("DELETE FROM oauth_states WHERE state_hash=?").run(hash(state));
    if (req.query.error || !req.query.code)
      return res.status(400).send("Creator authorization was not granted.");
    const result = await request(
      "https://open.tiktokapis.com/v2/oauth/token/",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: cfg.env.TIKTOK_CLIENT_KEY,
          client_secret: cfg.env.TIKTOK_CLIENT_SECRET,
          code: String(req.query.code),
          grant_type: "authorization_code",
          redirect_uri: `${cfg.publicBase}/oauth/tiktok/callback`,
        }),
      },
    );
    if (!result.access_token)
      return res
        .status(400)
        .send("TikTok did not grant a usable authorization.");
    const user = await request(
      "https://open.tiktokapis.com/v2/user/info/?fields=open_id,username",
      { headers: { Authorization: `Bearer ${result.access_token}` } },
    );
    const c = db
      .prepare("SELECT * FROM creators WHERE id=?")
      .get(row.creator_id);
    if (
      user.data?.user?.username?.toLowerCase() !==
      c.handle.replace(/^@/, "").toLowerCase()
    )
      return res
        .status(400)
        .send(
          "The connected TikTok account does not match this profile. Please reconnect the correct creator.",
        );
    saveCredential(db, cfg, c.id, {
      ...result,
      expires_at: Date.now() + result.expires_in * 1000,
    });
    db.prepare(
      "UPDATE creators SET state='ready',message='Creator authorized. Waiting for synchronization.',next_sync=0 WHERE id=?",
    ).run(c.id);
    res
      .type("html")
      .send(
        '<meta name="viewport" content="width=device-width"><h1>Creator connected</h1><p>Your public videos can now synchronize to Islamyfit. You may close this page.</p>',
      );
  });
  app.use((err, _req, res, _next) => {
    if (err instanceof z.ZodError)
      return res
        .status(400)
        .json({ error: "Please check the submitted information." });
    if (err.type === "entity.parse.failed")
      return res.status(400).json({ error: "Invalid JSON." });
    if (err.state)
      return res.status(409).json({ error: err.message, state: err.state });
    const busy = err.errcode === 5 || err.errcode === 6 || /database is (?:locked|busy)/i.test(err.message || "");
    // Log the operation and machine code, never submitted links, tokens or bodies.
    console.error("Request failed:", _req.method, _req.path, err.name, err.code || "", err.errcode || "");
    if (busy) return res.status(503).set("Retry-After", "1").json({
      code: "SERVER_BUSY", error: "The video library is busy updating. Please try again in a moment.",
    });
    const operation = _req.path === "/api/creators" ? "save this creator" :
      _req.path.endsWith("/reactions") ? "save your reaction" :
      _req.path === "/api/sessions" ? "start your guest session" : "complete this request";
    res.status(500).json({ code: "SERVER_ERROR", error: `The server could not ${operation}. Please try again.` });
  });
  return app;
}
