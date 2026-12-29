import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { run } from "../src/cli/run.ts";
import { analyze } from "../src/engine/index.ts";
import { MessagesDatabase } from "../src/readers/imessage.ts";
import { ReaderError } from "../src/readers/reader.ts";
import { whollyUnsent } from "../src/readers/unsent.ts";

const folder = mkdtempSync(join(tmpdir(), "chatcadence-test-"));
after(() => rmSync(folder, { recursive: true }));

/** Real binary property lists: everything unsent, one part unsent, and only edited. */
const UNSENT = {
  get long() { return LONG; }, // 20 parts
  all: "YnBsaXN0MDDTAQIDBAsMU290clJycFN1c3TRBQZRMNIHCAkKUmxlUmxvEAQQAKEKCQgPExYaHR8kJyosLjAAAAAAAAABAQAAAAAAAAANAAAAAAAAAAAAAAAAAAAAMQ==",
  part: "YnBsaXN0MDDSAQIDDVNvdHJScnDSBAUGC1EwUTHSBwgJClJsZVJsbxAEEADSBwgMCRABoQwIDREUGRsdIiUoKiwxMwAAAAAAAAEBAAAAAAAAAA4AAAAAAAAAAAAAAAAAAAA1",
  edited: "YnBsaXN0MDDTAQIDBAwOUmVjUmVwU290ctEFBlEwoQfSCAkKC1FkUXQjP/gAAAAAAABGU0VDUkVUoQ0QANEFD9IQERINUmxlUmxvEAQIDxIVGRweICUnKTI5Oz1ARUhLAAAAAAAAAQEAAAAAAAAAEwAAAAAAAAAAAAAAAAAAAE0=",
};
const LONG = "YnBsaXN0MDDSAQIDQlNvdHJScnDfEBQEBQYHCAkKCwwNDg8QERITFBUWFxgdHiAiJCYoKiwuMDI0Njg6PD5AUTBRMVIxMFIxMVIxMlIxM1IxNFIxNVIxNlIxN1IxOFIxOVEyUTNRNFE1UTZRN1E4UTnSGRobHFJsZVJsbxABEADSGRobG9IZGhsfEArSGRobIRAL0hkaGyMQDNIZGhslEA3SGRobJxAO0hkaGykQD9IZGhsrEBDSGRobLRAR0hkaGy8QEtIZGhsxEBPSGRobMxAC0hkaGzUQA9IZGhs3EATSGRobORAF0hkaGzsQBtIZGhs9EAfSGRobPxAI0hkaG0EQCa8QFBwbMzU3OTs9P0EfISMlJykrLS8xAAgADQARABQAPwBBAEMARgBJAEwATwBSAFUAWABbAF4AYQBjAGUAZwBpAGsAbQBvAHEAdgB5AHwAfgCAAIUAigCMAJEAkwCYAJoAnwChAKYAqACtAK8AtAC2ALsAvQDCAMQAyQDLANAA0gDXANkA3gDgAOUA5wDsAO4A8wD1APoA/AEBAQMAAAAAAAACAQAAAAAAAABDAAAAAAAAAAAAAAAAAAABGg==";
const SECRET = "SECRET http://example.invalid/page";
const NOON = Date.parse("2026-03-02T12:00:00Z"), MIN = 60_000;
const apple = (at: number) => BigInt(at - 978_307_200_000) * 1_000_000n;

let made = 0;
class Fake {
  readonly path = join(folder, `chat-${++made}.db`);
  readonly db = new DatabaseSync(this.path);
  constructor() {
    this.db.exec(`
      CREATE TABLE chat (display_name TEXT, style INTEGER);
      CREATE TABLE handle (id TEXT);
      CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
      CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
      CREATE TABLE message (guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER DEFAULT 0, date INTEGER,
        is_from_me INTEGER DEFAULT 0, is_sent INTEGER DEFAULT 1, error INTEGER DEFAULT 0, item_type INTEGER DEFAULT 0,
        is_system_message INTEGER DEFAULT 0, is_service_message INTEGER DEFAULT 0, cache_has_attachments INTEGER DEFAULT 0,
        associated_message_type INTEGER DEFAULT 0, associated_message_guid TEXT, associated_message_emoji TEXT,
        balloon_bundle_id TEXT, date_edited INTEGER DEFAULT 0, date_retracted INTEGER DEFAULT 0, schedule_type INTEGER DEFAULT 0, message_summary_info BLOB);
      INSERT INTO handle VALUES ('+1 (555) 010-0001'), ('bo@example.invalid'), ('+15550100003'), ('+15550100004');`);
  }
  chat(name: string, ...handles: number[]): number {
    const id = Number(this.db.prepare("INSERT INTO chat VALUES (?, ?)").run(name, handles.length > 1 ? 43 : 45).lastInsertRowid);
    for (const handle of handles) this.db.prepare("INSERT INTO chat_handle_join VALUES (?, ?)").run(id, handle);
    return id;
  }
  /** `from` 0 is the owner. `minutes` counts from noon. */
  post(chat: number, guid: string, from: number, minutes: number, extra: Record<string, string | number | bigint | Uint8Array | null> = {}): number {
    const row = { guid, text: SECRET, handle_id: from, is_from_me: from ? 0 : 1, date: apple(NOON + minutes * MIN), ...extra };
    const keys = Object.keys(row);
    const id = Number(this.db.prepare(`INSERT INTO message (${keys.join()}) VALUES (${keys.map(() => "?").join()})`)
      .run(...Object.values(row)).lastInsertRowid);
    this.join(chat, id);
    return id;
  }
  join(chat: number, message: number): void {
    this.db.prepare("INSERT INTO chat_message_join VALUES (?, ?)").run(chat, message);
  }
  tap(chat: number, target: string, from: number, minutes: number, type = 2000, emoji: string | null = null): void {
    this.post(chat, `T${minutes}-${from}-${type}`, from, minutes,
      { associated_message_type: type, associated_message_guid: target, associated_message_emoji: emoji });
  }
  read(chats: number[], before?: number) {
    this.db.close();
    const reader = new MessagesDatabase(this.path);
    try { return { ...reader.read(chats, before), groups: reader.groups() }; } finally { reader.close(); }
  }
}
const ids = (result: ReturnType<Fake["read"]>) => result.dataset.messages.map((m) => m.id);

test("messages count; notices, failures, votes, stickers and empty rows do not", () => {
  const fake = new Fake(), c = fake.chat("Club", 1, 2);
  fake.post(c, "text", 1, 0);
  fake.post(c, "photo", 2, 1, { text: null, cache_has_attachments: 1 });
  fake.post(c, "body", 0, 2, { text: null, attributedBody: new Uint8Array([4, 11]) });
  fake.post(c, "game", 1, 3, { text: null, balloon_bundle_id: "a.game", associated_message_type: 3 });
  fake.post(c, "renamed", 1, 4, { item_type: 2 });
  fake.post(c, "failed", 0, 5, { error: 22, is_sent: 0 });
  fake.post(c, "vote", 1, 6, { associated_message_type: 4000 });
  fake.post(c, "sticker", 1, 7, { associated_message_type: 1000 });
  fake.post(c, "empty", 1, 8, { text: "" });
  fake.post(c, "service", 1, 9, { is_service_message: 1 });
  fake.post(c, "system", 1, 10, { is_system_message: 1 });
  fake.post(c, "later", 0, 11, { schedule_type: 2, is_sent: 0 });
  fake.post(c, "arrived", 0, 12, { schedule_type: 2 });
  fake.post(c, "undated", 1, 13, { date: 0 });
  const result = fake.read([c]);
  assert.deepEqual(ids(result), ["TEXT", "PHOTO", "BODY", "GAME", "ARRIVED"]);
  assert.deepEqual(result.skipped, { system: 3, failed: 1, scheduled: 1, unsent: 0, empty: 1, pollVotes: 1, linkPreviews: 0, stickers: 1 });
  assert.equal(result.dataset.messages[0]!.at, NOON);
});

test("unsent messages are dropped, and edited or partly unsent ones are kept", () => {
  const info = (key: keyof typeof UNSENT) => new Uint8Array(Buffer.from(UNSENT[key], "base64"));
  assert.equal(whollyUnsent(info("all")), true);
  assert.equal(whollyUnsent(info("part")), false);
  assert.equal(whollyUnsent(info("edited")), false);
  assert.equal(whollyUnsent(info("long")), true);
  assert.equal(whollyUnsent(info("all").subarray(0, 60)), false);
  assert.equal(whollyUnsent(new Uint8Array(200)), false);
  const fake = new Fake(), c = fake.chat("Club", 1, 2);
  fake.post(c, "retracted", 1, 0, { date_retracted: 5 });
  for (const key of ["all", "part", "edited"] as const) {
    fake.post(c, key, 1, 1, { date_edited: 5, message_summary_info: info(key) });
  }
  const result = fake.read([c]);
  assert.deepEqual(ids(result), ["PART", "EDITED"]);
  assert.equal(result.skipped.unsent, 2);
});

test("a link and its preview are one message, and reactions to the preview follow it", () => {
  const preview = { balloon_bundle_id: "com.apple.messages.URLBalloonProvider" };
  const fake = new Fake(), c = fake.chat("Club", 1, 2);
  fake.post(c, "link", 1, 0);
  fake.post(c, "preview", 1, 0.05, preview);
  fake.tap(c, "bp:preview", 2, 1);
  fake.post(c, "body-link", 1, 10, { text: null, attributedBody: Buffer.from("xx http://a") });
  fake.post(c, "body-preview", 1, 10.05, preview);
  fake.post(c, "words", 1, 20, { text: "SECRET" });
  fake.post(c, "after-words", 1, 20.05, preview); // The words had no link, so this is its own message.
  fake.post(c, "link2", 1, 30);
  fake.post(c, "other-person", 2, 30.05, preview);
  fake.post(c, "link3", 1, 40);
  fake.post(c, "too-late", 1, 40.1, preview); // 6 seconds
  fake.post(c, "capital", 1, 50, { text: "Https://a.invalid" });
  fake.post(c, "between", 2, 50.01, { text: "SECRET" }); // Someone else can post in between.
  fake.post(c, "capital-preview", 1, 50.05, preview);
  fake.post(c, "bare", 1, 60, { text: "SECRET at A.invalid/x" });
  fake.post(c, "bare-preview", 1, 60.05, { ...preview, text: "a.invalid/x/" });
  const result = fake.read([c]);
  assert.deepEqual(ids(result), ["LINK", "BODY-LINK", "WORDS", "AFTER-WORDS", "LINK2", "OTHER-PERSON", "LINK3", "TOO-LATE", "CAPITAL", "BETWEEN", "BARE"]);
  assert.equal(result.skipped.linkPreviews, 4);
  assert.equal(result.dataset.reactions![0]!.target, "LINK");
});

test("reactions: changed, removed, emoji, photo parts and unknown people", () => {
  const fake = new Fake(), c = fake.chat("Club", 1, 2, 3);
  fake.post(c, "m", 1, 0);
  fake.tap(c, "p:0/m", 2, 1, 2000); fake.tap(c, "p:0/m", 2, 2, 2003); fake.tap(c, "p:0/m", 2, 3, 3000); // now a laugh
  fake.tap(c, "p:0/m", 3, 4, 2001); fake.tap(c, "p:0/m", 3, 5, 3001); // taken back
  fake.tap(c, "p:0/m", 0, 6, 2006, "🎉"); fake.tap(c, "p:1/m", 0, 7, 2006, "🔥");
  fake.post(c, "undelivered", 0, 7.5, { associated_message_type: 2000, associated_message_guid: "p:2/m", error: 22, is_sent: 0 });
  fake.tap(c, "p:2/m", 3, 7.6, 2007); fake.tap(c, "p:2/m", 3, 7.7, 3007); // a sticker, taken back
  fake.post(c, "ghost", 0, 8, { is_from_me: 0, associated_message_type: 2000, associated_message_guid: "p:0/m" });
  const { dataset } = fake.read([c]);
  assert.deepEqual(dataset.reactions!.map((r) => [r.by, r.target, r.part]),
    [["bo@example.invalid", "M", 0], ["me", "M", 0], ["me", "M", 1], [null, "M", 0]]);
  const recap = analyze(dataset, { from: "2026-03-02", to: "2026-03-02", timeZone: "UTC" });
  assert.equal(recap.totals.reactions, 3);
  assert.equal(recap.quality.unknownReactor, 1);
});

test("two records of one group join without double counting; namesakes are not suggested", () => {
  const fake = new Fake(), old = fake.chat("Club", 1, 2), now = fake.chat("Club", 2, 1), other = fake.chat("Club", 1, 3);
  const shared = fake.post(old, "a", 1, 0);
  fake.join(now, shared);
  fake.post(old, "b", 2, 1);
  fake.post(now, "b", 2, 1); // the same message stored twice
  fake.post(now, "c", 0, 2);
  fake.tap(now, "p:0/a", 2, 3);
  fake.post(other, "z", 3, 4);
  const result = fake.read([old, now]);
  assert.deepEqual(result.groups.map((g) => [g.id, g.members, g.twins]), [[other, 3, []], [now, 3, [old]], [old, 3, [now]]]);
  const recap = analyze(result.dataset, { from: "2026-03-02", to: "2026-03-02", timeZone: "UTC" });
  assert.equal(recap.totals.messages, 3);
  assert.equal(recap.totals.reactions, 1);
  assert.equal(recap.people.length, 3);
});

test("one-to-one chats are left out, silent and former members are included", () => {
  const fake = new Fake(), c = fake.chat("Club", 1, 2);
  fake.post(fake.chat("", 1), "private", 1, 0);
  const shrunk = fake.chat("Shrunk", 1, 2);
  fake.db.exec(`DELETE FROM chat_handle_join WHERE chat_id = ${shrunk} AND handle_id = 2`);
  fake.post(shrunk, "s", 2, 0);
  fake.post(c, "m", 3, 1); // person 3 has since left
  const result = fake.read([c]);
  assert.deepEqual(result.groups.map((g) => g.id), [c, shrunk]);
  assert.deepEqual(result.dataset.people.map((p) => p.id), ["me", "15550100001", "bo@example.invalid", "15550100003"]);
});

test("the cutoff, and dates stored in seconds", () => {
  const fake = new Fake(), c = fake.chat("Club", 1, 2);
  fake.post(c, "old", 1, 0, { date: 500_000_000 });
  fake.post(c, "in", 1, 0);
  fake.post(c, "out", 1, 1);
  const { dataset } = fake.read([c], NOON + MIN);
  assert.deepEqual(dataset.messages.map((m) => [m.id, m.at]), [["OLD", 1_478_307_200_000], ["IN", NOON]]);
});

test("missing and unfamiliar databases are explained", () => {
  const problem = (path: string) => {
    try { new MessagesDatabase(path).close(); } catch (error) { return (error as ReaderError).problem; }
    return "none";
  };
  assert.equal(problem(join(folder, "nothing.db")), "missing");
  const junk = join(folder, "junk.db");
  writeFileSync(junk, "not a database, just text ".repeat(100));
  assert.equal(problem(junk), "unfamiliar");
  const bare = join(folder, "bare.db"), db = new DatabaseSync(bare);
  db.exec("CREATE TABLE message (guid TEXT)");
  db.close();
  assert.equal(problem(bare), "unfamiliar");
});

test("the command counts correctly, leaks nothing and changes nothing", () => {
  const fake = new Fake(), old = fake.chat("Club\u001b[31m", 1, 2), now = fake.chat("Club\u001b[31m", 1, 2);
  fake.post(old, "a", 1, 0); fake.post(now, "b", 0, 500); fake.post(now, "c", 2, 501); fake.tap(now, "p:0/b", 2, 502);
  fake.db.close();
  const before = readFileSync(fake.path);
  const all: string[] = [];
  const cli = (...args: string[]) => {
    const text: string[] = [];
    const code = run([...args, "--db", fake.path, "--timezone", "UTC"], { out: (t) => text.push(t), err: (t) => text.push(t) });
    all.push(...text);
    return { code, text: text.join("\n") };
  };
  assert.match(cli("doctor").text, /2 group chats found/);
  assert.match(cli("chats").text, new RegExp(`--chat ${old},${now}`));
  const days = ["--from", "2026-03-02", "--to", "2026-03-02"];
  assert.match(cli("report", "--chat", String(now), ...days).text, /another record with the same people/);
  const report = cli("report", "--chat", `${old},${now}`, "--score", ...days);
  assert.equal(report.code, 0);
  assert.match(report.text, /3 messages, 1 reaction, 1 conversation start/);
  assert.match(report.text, /^You +1 +1 +1 +1 +1 +1 +0 +1$/m);
  const json = JSON.parse(cli("report", "--chat", `${old},${now}`, "--json", "--score", ...days).text);
  assert.equal(json.totals.messages, 3);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(cli("report", "--chat", String(now), "--from", today).code, 0);
  assert.equal(cli("report", "--chat", String(now), "--week-start", "Tuesday", ...days).code, 0);
  assert.match(cli("report", "--chat", String(now), "--to", "soon").text, /Not a calendar date: soon/);
  for (const bad of [["report"], ["report", "--chat", String(now), "--week-start", "monkey"], ["report", "--chat", "99"], ["report", "--chat", String(now), "--from", "soon"],
    ["report", "--chat", String(now), "--as-of", "later"], ["nonsense"], ["report", "--wat"]]) {
    assert.equal(cli(...bad).code, 1, bad.join(" "));
  }
  assert.doesNotMatch(all.join("\n"), /SECRET|example\.invalid|5550100|\u001b/);
  assert.deepEqual(readFileSync(fake.path), before);
});
