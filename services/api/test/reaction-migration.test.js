import test from 'node:test';import assert from 'node:assert/strict';import{DatabaseSync}from'node:sqlite';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import path from'node:path';import{openStore,saveVideo}from'../src/store.js';
test('existing single-reaction databases upgrade without losing votes and reopen idempotently',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'islamyfit-reactions-'));const file=path.join(dir,'test.db');let db=openStore(file);
 db.prepare("INSERT INTO sessions(id,token_hash,created_at) VALUES('viewer','viewer',1)").run();saveVideo(db,{platform:'youtube',remoteId:'abcdefghijk',title:'Reminder',url:'https://youtube.com/watch?v=abcdefghijk'});const id=db.prepare('SELECT id FROM videos').get().id;
 db.exec('DROP TABLE reactions;CREATE TABLE reactions(video_id TEXT NOT NULL REFERENCES videos(id),session_id TEXT NOT NULL REFERENCES sessions(id),kind TEXT NOT NULL,PRIMARY KEY(video_id,session_id))');db.prepare("INSERT INTO reactions VALUES(?,'viewer','love')").run(id);db.close();
 db=openStore(file);assert.deepEqual(db.prepare('SELECT kind FROM reactions').all().map(r=>r.kind),['love']);db.prepare("INSERT INTO reactions VALUES(?,'viewer','inspired')").run(id);db.close();db=openStore(file);assert.equal(db.prepare('SELECT COUNT(*) n FROM reactions').get().n,2);db.close();rmSync(dir,{recursive:true});
});
