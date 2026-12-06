import test from "node:test";
import assert from "node:assert/strict";
import {
  openStore,
  queueVideo,
  saveVideo,
  quarantineUnchecked,
} from "../src/store.js";
import { filterPending } from "../src/content-filter.js";
const cfg = { aiFiltering: true, env: { AI_MODEL: "test" } };
const video = {
  platform: "youtube",
  remoteId: "test",
  title: "Quran lesson",
  description: "Surah explanation",
  url: "https://youtube.com/watch?v=test",
  publishedAt: 1,
};
const response = (decision) => async () => ({
  ok: true,
  json: async () => ({ message: { content: JSON.stringify({ decision }) } }),
});
test("videos enter the library only after AI approval; errors stay queued and changes need a new check", async () => {
  const db = openStore(":memory:");
  queueVideo(db, video, cfg);
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  await filterPending(db, cfg, async () => {
    throw Error("offline");
  });
  assert.equal(db.prepare("SELECT count(*) AS n FROM import_queue").get().n, 1);
  await filterPending(db, cfg, response("allow"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM import_queue").get().n, 0);
  queueVideo(db, video, cfg);
  assert.equal(db.prepare("SELECT count(*) AS n FROM import_queue").get().n, 0);
  const changed = { ...video, title: "Football highlights" };
  queueVideo(db, changed, cfg);
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  await filterPending(db, cfg, response("uncertain"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  queueVideo(db, changed, cfg);
  assert.equal(db.prepare("SELECT count(*) AS n FROM import_queue").get().n, 0);
  db.close();
});
test("old unchecked library entries migrate to checking queue and community removals override AI", async () => {
  const db = openStore(":memory:");
  saveVideo(db, video);
  quarantineUnchecked(db, cfg);
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  db.exec(
    "INSERT INTO sessions VALUES('s','hash',1); INSERT INTO removals VALUES('youtube:test','s',1,'non-islamic')",
  );
  await filterPending(db, cfg, response("allow"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  db.close();
});
test("container AI endpoint is used without bypassing the import gate", async () => {
  const db = openStore(":memory:");
  const remote = {
    ...cfg,
    env: { ...cfg.env, OLLAMA_BASE_URL: "http://ollama:11434/" },
  };
  queueVideo(db, video, remote);
  await filterPending(db, remote, async (url) => {
    assert.equal(url, "http://ollama:11434/api/chat");
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
    return response("allow")();
  });
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 1);
  db.close();
});

test("AI checks underrepresented creators before processing another large archive", async () => {
  const db = openStore(":memory:");
  const { addCreator } = await import("../src/store.js");
  const { parseProfile } = await import("../src/platforms.js");
  const large = addCreator(db, parseProfile("https://youtube.com/@large"), {
    state: "ready",
    message: "",
  }).creator;
  const small = addCreator(db, parseProfile("https://youtube.com/@small"), {
    state: "ready",
    message: "",
  }).creator;
  for (let i = 0; i < 25; i++)
    queueVideo(
      db,
      {
        ...video,
        creatorId: large.id,
        remoteId: "large" + i,
        title: "Large archive " + i,
      },
      cfg,
    );
  saveVideo(db, { ...video, creatorId: large.id, remoteId: "approved" });
  queueVideo(
    db,
    {
      ...video,
      creatorId: small.id,
      remoteId: "small",
      title: "New creator Quran lesson",
    },
    cfg,
  );
  const titles = [];
  await filterPending(db, cfg, async (_url, options) => {
    titles.push(JSON.parse(JSON.parse(options.body).messages[1].content).title);
    return response("allow")();
  });
  assert.equal(titles[0], "New creator Quran lesson");
  assert.equal(
    db.prepare("SELECT count(*) n FROM videos WHERE creator_id=?").get(small.id)
      .n,
    1,
  );
  db.close();
});

test('Snapchat receives a screening slot even behind a large backlog of untouched YouTube creators',async()=>{
 const db=openStore(':memory:');
 for(let i=0;i<30;i++)queueVideo(db,{...video,remoteId:'bulk'+i,title:'Quran lesson '+i},cfg);
 queueVideo(db,{...video,platform:'snapchat',remoteId:'snap-test',title:'Snapchat Quran recitation',url:'https://www.snapchat.com/spotlight/snap-test'},cfg);
 db.prepare("INSERT INTO worker_state(key,value) VALUES(?,?)").run('ai-creator:snapchat:snap-test',String(Date.now()));
 const titles=[];
 await filterPending(db,cfg,async(_url,opts)=>{titles.push(JSON.parse(JSON.parse(opts.body).messages[1].content).title);return {ok:true,json:async()=>({message:{content:'{"decision":"allow"}'}})}});
 assert.equal(titles[0],'Snapchat Quran recitation');
 assert.equal(db.prepare("SELECT count(*) n FROM videos WHERE platform='snapchat'").get().n,1);
 assert.equal(titles.length,10);
 db.close();
});

test('a catch-up lease pauses normal screening while a bounded selection keeps its original approval gates',async()=>{
 const db=openStore(':memory:');
 queueVideo(db,{...video,remoteId:'ordinary'},cfg);
 queueVideo(db,{...video,platform:'snapchat',remoteId:'selected',url:'https://www.snapchat.com/spotlight/selected'},cfg);
 db.prepare("INSERT INTO worker_state(key,value) VALUES('ai-catchup-until',?)").run(String(Date.now()+60000));
 let calls=0;const classify=async()=>{calls++;return {ok:true,json:async()=>({message:{content:'{"decision":"uncertain"}'}})}};
 assert.equal((await filterPending(db,cfg,classify)).waiting,true);assert.equal(calls,0);
 assert.equal((await filterPending(db,cfg,classify,{sourceKeys:['snapchat:selected']})).checked,1);
 assert.equal(calls,1);assert.equal(db.prepare('SELECT count(*) n FROM videos').get().n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM import_queue').get().n,1);
 assert.equal(db.prepare("SELECT decision FROM content_checks WHERE source_key='snapchat:selected'").get().decision,'uncertain');
 await assert.rejects(filterPending(db,cfg,classify,{sourceKeys:[3]}));
 db.close();
});
