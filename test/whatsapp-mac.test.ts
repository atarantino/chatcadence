import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { run } from "../src/cli/run.ts";
import { analyze } from "../src/engine/index.ts";
import { ReaderError } from "../src/readers/reader.ts";
import { WhatsAppDatabase } from "../src/readers/whatsapp-mac.ts";
import { storedReactions } from "../src/readers/whatsapp-reactions.ts";

/** Settings that say the owner is 15550100009, also known as 900000000009@lid. */
const SETTINGS = "YnBsaXN0MDDVAQIDBAUGBwoLDFROYW1lVU90aGVyW093bkphYmJlcklEU2xpZGcA3ABuAO8AYwBvAGQAZVZTRUNSRVSiCAkQARACXxAcMTU1NTAxMDAwMDk6M0BzLndoYXRzYXBwLm5ldF8QEDkwMDAwMDAwMDAwOUBsaWRReAgTGB4qLj1ER0lLan0AAAAAAAABAQAAAAAAAAANAAAAAAAAAAAAAAAAAAAAfw==";
const NOON = Date.parse("2026-03-02T12:00:00Z"), MIN = 60_000, SECRET = "SECRET words";
const DAY = { from: "2026-03-02", to: "2026-03-02", timeZone: "UTC" };
const folder = mkdtempSync(join(tmpdir(), "wa-test-"));
after(() => rmSync(folder, { recursive: true }));

const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...varint(Math.floor(n / 128))]);
const block = (field: number, data: number[] | string): number[] => {
  const bytes = typeof data === "string" ? [...Buffer.from(data)] : data;
  return [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
};
const num = (field: number, n: number) => [...varint(field * 8), ...varint(n)];
const at = (minutes: number) => NOON + minutes * MIN;
/** Someone's reaction. No address is how some of your own are stored, and no emoji means taken back. */
const by = (address: string | null, minutes: number, emoji = "👍") =>
  block(1, [...block(1, "REACTIONID"), ...(address ? block(2, address) : []), ...(emoji ? block(3, emoji) : []), ...num(4, at(minutes)), ...num(7, 0)]);
const mine = (minutes: number, emoji = "👍") => block(2, [...block(1, "REACTIONID"), ...(emoji ? block(2, emoji) : []), ...num(3, at(minutes))]);
const receipt = (...entries: number[][]) => new Uint8Array([...block(2, block(1, "device")), ...block(7, entries.flat())]);

const ARI = "900000000001@lid", BO = "900000000002@lid", CY = "15550100003@s.whatsapp.net";
let made = 0;
class Fake {
  readonly folder = join(folder, String(++made));
  readonly db: DatabaseSync;
  constructor({ settings = true, pairs = true } = {}) {
    mkdirSync(join(this.folder, "Library/Preferences"), { recursive: true });
    if (settings) writeFileSync(join(this.folder, "Library/Preferences/group.net.whatsapp.WhatsApp.shared.plist"), Buffer.from(SETTINGS, "base64"));
    this.db = this.open("ChatStorage.sqlite", `
      PRAGMA journal_mode = WAL;
      CREATE TABLE ZWACHATSESSION (Z_PK INTEGER PRIMARY KEY, ZCONTACTJID TEXT, ZPARTNERNAME TEXT);
      CREATE TABLE ZWAMESSAGE (Z_PK INTEGER PRIMARY KEY, ZCHATSESSION INTEGER, ZSORT INTEGER, ZMESSAGEDATE REAL, ZISFROMME INTEGER,
        ZGROUPMEMBER INTEGER, ZFROMJID TEXT, ZTOJID TEXT, ZTEXT TEXT, ZMESSAGETYPE INTEGER, ZSTANZAID TEXT, ZMEDIAITEM INTEGER, ZMESSAGEINFO INTEGER);
      CREATE TABLE ZWAGROUPMEMBER (Z_PK INTEGER PRIMARY KEY, ZCHATSESSION INTEGER, ZMEMBERJID TEXT, ZISACTIVE INTEGER);
      CREATE TABLE ZWAMESSAGEINFO (Z_PK INTEGER PRIMARY KEY, ZRECEIPTINFO BLOB);
      CREATE TABLE ZWAPROFILEPUSHNAME (Z_PK INTEGER PRIMARY KEY, ZJID TEXT, ZPUSHNAME TEXT);
      INSERT INTO ZWACHATSESSION VALUES (1, 'g@g.us', 'Club' || char(27) || '[31m'), (2, '${CY}', 'Private');
      INSERT INTO ZWAGROUPMEMBER VALUES (1, 1, '${ARI}', 1), (2, 1, '${BO}', 1), (3, 1, '${CY}', 1), (4, 1, '900000000009@lid', 1),
        (5, 1, '15550100001@s.whatsapp.net', 0), (6, 1, '15550100007@s.whatsapp.net', 0);
      INSERT INTO ZWAPROFILEPUSHNAME VALUES (1, '${ARI}', 'Wrong'), (2, '${BO}', '~ Sam Two'), (3, '${CY}', '+1 555 010 0003');`);
    if (pairs) this.open("LID.sqlite", `
      CREATE TABLE ZWAZACCOUNT (ZIDENTIFIER TEXT, ZPHONENUMBER TEXT);
      INSERT INTO ZWAZACCOUNT VALUES ('${ARI}', '15550100001');`).close();
    this.open("ContactsV2.sqlite", `
      CREATE TABLE ZWAADDRESSBOOKCONTACT (ZLID TEXT, ZWHATSAPPID TEXT, ZFULLNAME TEXT);
      INSERT INTO ZWAADDRESSBOOKCONTACT VALUES ('${ARI}', '15550100001@s.whatsapp.net', 'Sam One');`).close();
  }
  private open(name: string, sql: string): DatabaseSync {
    const db = new DatabaseSync(join(this.folder, name));
    db.exec(sql);
    return db;
  }
  /** `member` is a row in the member list, or 0 for the owner. */
  post(stanza: string, member: number, minutes: number, extra: Record<string, string | number | null> = {}, reactions?: Uint8Array): void {
    const info = reactions ? Number(this.db.prepare("INSERT INTO ZWAMESSAGEINFO (ZRECEIPTINFO) VALUES (?)").run(reactions).lastInsertRowid) : null;
    const row = { ZCHATSESSION: 1, ZSTANZAID: stanza, ZISFROMME: member ? 0 : 1, ZGROUPMEMBER: member || null, ZFROMJID: "g@g.us",
      ZMESSAGEDATE: at(minutes) / 1000 - 978_307_200, ZTEXT: SECRET, ZMESSAGETYPE: 0, ZMESSAGEINFO: info, ...extra };
    const keys = Object.keys(row);
    this.db.prepare(`INSERT INTO ZWAMESSAGE (${keys.join()}) VALUES (${keys.map(() => "?").join()})`).run(...Object.values(row));
  }
  /** Reads while the app still has its database open, as WhatsApp does. */
  read(before?: number) {
    const reader = new WhatsAppDatabase(this.folder);
    try {
      const result = reader.read(1, before);
      return { ...result, groups: reader.groups(), knowsOwner: reader.knowsOwner, names: reader.names(result.dataset.people.map((p) => p.id)) };
    } finally { reader.close(); this.db.close(); }
  }
}

test("messages count; notices, calls, deleted, empty and unfamiliar rows do not", () => {
  const fake = new Fake();
  for (const type of [0, 1, 2, 3, 4, 5, 7, 8, 11, 15, 38, 39, 46, 53, 54]) fake.post(`kind${type}`, 1, type, { ZMESSAGETYPE: type });
  for (const type of [6, 10, 28, 55, 59, 14, 66, 12, 66]) fake.post(`${type}`, 1, 100, { ZMESSAGETYPE: type, ZTEXT: null });
  fake.post("blank", 1, 101, { ZTEXT: null });
  fake.post("reply", 1, 102, { ZTEXT: null, ZMEDIAITEM: 1 });
  fake.post("undated", 1, 0, { ZMESSAGEDATE: -63_114_076_800 });
  fake.post("elsewhere", 1, 0, { ZCHATSESSION: 2 });
  const { dataset, skipped, unfamiliarKinds, groups } = fake.read();
  assert.equal(dataset.messages.length, 16);
  assert.deepEqual(skipped, { system: 4, calls: 1, deleted: 1, empty: 1, unfamiliar: 3, unreadableReactions: 0 });
  assert.deepEqual(unfamiliarKinds, [12, 66]);
  assert.deepEqual(groups.map(({ id, members, messages }) => [id, members, messages]), [[1, 4, 17]]);
});

test("a person is one person, by hidden id or by phone number, and so are you", () => {
  const fake = new Fake();
  fake.post("a", 1, 0, {}, receipt(by("15550100001@s.whatsapp.net", 1), by("15550100009:7@s.whatsapp.net", 2)));
  fake.post("b", 5, 3); // Ari's old entry, under the phone number
  fake.post("c", 4, 4); // the owner, from another device
  fake.post("d", 0, 5);
  fake.post("e", 6, 6); // has left since
  fake.post("f", 0, 7, { ZISFROMME: 0, ZFROMJID: CY });
  fake.post("g", 0, 8, { ZISFROMME: 0 }); // no sender at all
  const { dataset, knowsOwner } = fake.read();
  assert.ok(knowsOwner);
  assert.deepEqual(dataset.messages.map((m) => m.author), ["15550100001", "15550100001", "me", "me", "15550100007", "15550100003", null]);
  assert.deepEqual(dataset.people.map((p) => p.id), ["me", "15550100001", BO, "15550100003", "15550100007"]);
  const recap = analyze(dataset, DAY);
  assert.equal(recap.totals.reactions, 1);
  assert.equal(recap.quality.selfReactions, 1);
  assert.equal(recap.people.find((p) => p.id === "me")!.reactionsGiven, 1);
});

test("each person has one reaction; changed ones count once and taken back ones do not", () => {
  const fake = new Fake();
  fake.post("a", 1, 0, {}, receipt(by(BO, 1), by(CY, 5, ""), by(CY, 2), mine(3)));
  fake.post("b", 1, 1, {}, receipt(by(BO, 2, ""), mine(3, "")));
  fake.post("c", 1, 2, {}, receipt(by(BO, 3), by(BO, 4, "❤️"), by("x@broadcast", 5)));
  const { dataset } = fake.read();
  assert.deepEqual(dataset.reactions!.map((r) => [r.target, r.by, (r.at - NOON) / MIN, r.attribution]), [
    ["m000000000", BO, 1, "explicit"], ["m000000000", "me", 3, "explicit"],
    ["m000000002", BO, 4, "explicit"], ["m000000002", null, 5, "explicit"],
  ]);
});

test("a reaction without a sender is inferred to be yours only when nothing contradicts it", () => {
  const fake = new Fake();
  fake.post("alone", 1, 0, {}, receipt(by(null, 1), by(BO, 1)));
  fake.post("two", 1, 1, {}, receipt(by(null, 2), by(null, 3)));
  fake.post("known", 1, 2, {}, receipt(mine(3), by(null, 9)));
  const { dataset } = fake.read();
  const got = (target: string) => dataset.reactions!.filter((r) => r.target === target).map((r) => [r.by, r.attribution]).sort();
  assert.deepEqual(got("m000000000"), [[BO, "explicit"], ["me", "inferred"]]);
  assert.deepEqual(got("m000000001"), [[null, "explicit"], [null, "explicit"]]);
  assert.deepEqual(got("m000000002"), [["me", "explicit"]]);
  assert.equal(analyze(dataset, DAY).totals.reactions, 2);
  assert.equal(analyze(dataset, { ...DAY, includeInferred: true }).totals.reactions, 3);
});

test("damaged reaction records are reported, never guessed", () => {
  const whole = receipt(by(BO, 1)), later = NOON + 60 * MIN;
  assert.equal(storedReactions(whole, later).entries.length, 1);
  assert.deepEqual(storedReactions(null, later), { entries: [], unreadable: 0 });
  assert.deepEqual(storedReactions(new Uint8Array(), later), { entries: [], unreadable: 0 });
  for (let cut = 1; cut < whole.length; cut++) {
    const { entries } = storedReactions(whole.subarray(0, cut), later);
    assert.equal(entries.length, 0, `cut at ${cut}`);
  }
  assert.equal(storedReactions(whole.subarray(0, -3), later).unreadable, 1);
  const undated = new Uint8Array(block(7, block(1, [...block(2, BO), ...block(3, "👍")])));
  assert.deepEqual(storedReactions(undated, later), { entries: [], unreadable: 1 });
});

test("messages in the same second keep WhatsApp's order, copies count once, and the cutoff applies", () => {
  const fake = new Fake();
  fake.post("second", 2, 0, { ZSORT: 2 });
  fake.post("first", 1, 0, { ZSORT: 1 });
  fake.post("third", 2, 0, { ZSORT: 3 }, receipt(by(CY, 1), by(ARI, 30)));
  fake.post("third", 2, 0, { ZSORT: 3 }, receipt(by(CY, 1)));
  fake.post("late", 1, 10);
  const { dataset } = fake.read(at(10)), recap = analyze(dataset, DAY);
  assert.deepEqual([recap.totals.messages, recap.totals.turns, recap.totals.reactions, recap.quality.duplicateMessages], [3, 2, 1, 1]);
});

test("your account is found from notices when the settings are missing, and otherwise reported", () => {
  const known = new Fake({ settings: false });
  known.post("notice", 0, 0, { ZISFROMME: 0, ZMESSAGETYPE: 10, ZTOJID: CY });
  known.post("a", 3, 1);
  const first = known.read();
  assert.ok(first.knowsOwner);
  assert.equal(first.dataset.messages[0]!.author, "me");
  const unknown = new Fake({ settings: false, pairs: false });
  unknown.post("a", 3, 1);
  assert.equal(unknown.read().knowsOwner, false);
});

test("names come from the address book, then from the person, and never look like numbers", () => {
  const { names } = new Fake().read();
  assert.deepEqual([...names], [["15550100001", { first: "Sam", last: "One" }], [BO, { first: "Sam", last: "Two" }]]);
});

test("missing and unfamiliar databases are explained", () => {
  const problem = (path: string) => {
    try { new WhatsAppDatabase(path).close(); } catch (error) { return (error as ReaderError).problem; }
    return "none";
  };
  assert.equal(problem(join(folder, "nothing")), "missing");
  for (const [name, fill] of [["junk", (p: string) => writeFileSync(p, "not a database, just text ".repeat(100))],
    ["bare", (p: string) => { const db = new DatabaseSync(p); db.exec("CREATE TABLE ZWAMESSAGE (Z_PK INTEGER)"); db.close(); }]] as const) {
    mkdirSync(join(folder, name));
    fill(join(folder, name, "ChatStorage.sqlite"));
    assert.equal(problem(join(folder, name)), "unfamiliar");
  }
});

test("the command counts correctly, leaks nothing, leaves no copy and changes no file", () => {
  const fake = new Fake();
  fake.post("a", 1, 0, {}, receipt(by(BO, 1), by(null, 2)));
  fake.post("b", 2, 500, {}, receipt(mine(501)));
  fake.post("odd", 1, 502, { ZMESSAGETYPE: 66 });
  const files = ["ChatStorage.sqlite", "ChatStorage.sqlite-wal", "ChatStorage.sqlite-shm", "LID.sqlite", "ContactsV2.sqlite"];
  const state = () => files.map((name) => readFileSync(join(fake.folder, name)).toString("base64"));
  const copies = () => readdirSync(tmpdir()).filter((name) => /^chatcadence-(?!test-)/.test(name)).length;
  const before = state(), left = copies(), all: string[] = [];
  const cli = (...args: string[]) => {
    const text: string[] = [];
    const code = run([...args, "--whatsapp", "--db", fake.folder, "--timezone", "UTC"], { out: (t) => text.push(t), err: (t) => text.push(t) });
    all.push(...text);
    return { code, text: text.join("\n") };
  };
  assert.match(cli("doctor").text, /WhatsApp can be read\. 1 group chat found/);
  assert.match(cli("chats").text, /^ *1 +Club\[31m +4 +2 /m);
  const report = ["report", "--chat", "1", "--from", "2026-03-02", "--to", "2026-03-02"];
  const plain = cli(...report);
  assert.equal(plain.code, 0);
  assert.match(plain.text, /2 messages, 2 reactions, 1 conversation start/);
  assert.match(plain.text, /1 reaction has an inferred sender\. Not counted\./);
  assert.match(plain.text, /1 entry of a kind this version does not know was not counted \(kind 66\)/);
  assert.match(plain.text, /may be too low/);
  assert.match(cli(...report, "--include-inferred").text, /2 messages, 3 reactions/);
  assert.equal(JSON.parse(cli(...report, "--json").text).totals.reactions, 2);
  const page = join(fake.folder, "page.html");
  assert.match(cli(...report, "--html", page).text, /tick "Include inferred reactions"/);
  all.push(readFileSync(page, "utf8"));
  assert.doesNotMatch(all.join("\n"), /SECRET|5550100|90000000000|REACTIONID|\u001b/);
  assert.deepEqual(state(), before);
  assert.equal(copies(), left);
  fake.db.close();
});
