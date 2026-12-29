import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { run } from "../src/cli/run.ts";
import { analyze } from "../src/engine/index.ts";
import { PropertyList } from "../src/readers/plist.ts";
import { ReaderError } from "../src/readers/reader.ts";
import { WhatsAppDatabase } from "../src/readers/whatsapp-mac.ts";
import { storedReactions } from "../src/readers/whatsapp-reactions.ts";

/** Settings that say the owner is 15550100009, also known as 900000000009@lid. */
const SETTINGS = "YnBsaXN0MDDVAQIDBAUGBwoLDFROYW1lVU90aGVyW093bkphYmJlcklEU2xpZGcA3ABuAO8AYwBvAGQAZVZTRUNSRVSiCAkQARACXxAcMTU1NTAxMDAwMDk6M0BzLndoYXRzYXBwLm5ldF8QEDkwMDAwMDAwMDAwOUBsaWRReAgTGB4qLj1ER0lLan0AAAAAAAABAQAAAAAAAAANAAAAAAAAAAAAAAAAAAAAfw==";
/** This account is 15550100003, and the one before it was 15550100001. */
const TWO_ACCOUNTS = "YnBsaXN0MDDSAQIDBF8QD0xhc3RPd25KYWJiZXJJRFtPd25KYWJiZXJJRF8QGjE1NTUwMTAwMDAxQHMud2hhdHNhcHAubmV0XxAaMTU1NTAxMDAwMDNAcy53aGF0c2FwcC5uZXQIDR8rSAAAAAAAAAEBAAAAAAAAAAUAAAAAAAAAAAAAAAAAAABl";
const BARE_ACCOUNT = "YnBsaXN0MDDRAQJbT3duSmFiYmVySURbMTU1NTAxMDAwMDMICxcAAAAAAAABAQAAAAAAAAADAAAAAAAAAAAAAAAAAAAAIw=="; // 15550100003
const NOON = Date.parse("2026-03-02T12:00:00Z"), MIN = 60_000, SECRET = "SECRET words";
const DAY = { from: "2026-03-02", to: "2026-03-02", timeZone: "UTC" };
const folder = mkdtempSync(join(tmpdir(), "wa-test-"));
after(() => rmSync(folder, { recursive: true }));
/** Copies are made here, so a copy left behind by another run is not mistaken for ours. */
const copies = join(folder, "copies");
mkdirSync(copies);
process.env["TMPDIR"] = copies;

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
  assert.deepEqual(groups.map(({ id, members, messages }) => [id, members, messages]), [[1, 4, 16]]);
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
  const whole = receipt(by(BO, 1));
  assert.equal(storedReactions(whole).entries.length, 1);
  assert.deepEqual(storedReactions(null), { entries: [], damaged: 0 });
  assert.deepEqual(storedReactions(new Uint8Array()), { entries: [], damaged: 0 });
  for (let cut = 1; cut < whole.length; cut++) {
    const { entries } = storedReactions(whole.subarray(0, cut));
    assert.equal(entries.length, 0, `cut at ${cut}`);
  }
  assert.equal(storedReactions(whole.subarray(0, -3)).damaged, 1);
  const fake = new Fake(), like = (...parts: number[][]) => block(1, [...parts.flat(), ...block(3, "👍")]);
  fake.post("undated", 1, 0, {}, receipt(like(block(2, BO))));
  fake.post("odd sender", 1, 1, {}, receipt(like(num(2, 5), num(4, at(2)))));
  fake.post("undated and nameless", 1, 2, {}, receipt(like(), by(null, 3)));
  const { dataset, skipped } = fake.read();
  assert.equal(skipped.unreadableReactions, 2);
  assert.deepEqual(dataset.reactions!.map((r) => [r.by, r.attribution]), [[null, "explicit"], [null, "explicit"]]);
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

test("reactions are gathered from every copy of a message, and later ones still make a missing sender unclear", () => {
  const fake = new Fake();
  fake.post("added", 1, 0);
  fake.post("added", 1, 0, {}, receipt(by(BO, 1)));
  fake.post("taken back", 1, 1, {}, receipt(by(BO, 2)));
  fake.post("taken back", 1, 1, {}, receipt(by(BO, 3, "")));
  fake.post("same twice", 1, 2, {}, receipt(by(null, 3)));
  fake.post("same twice", 1, 2, {}, receipt(by(null, 3)));
  fake.post("one later", 1, 3, {}, receipt(by(null, 4), by(null, 90)));
  const { dataset } = fake.read(at(60));
  assert.deepEqual(dataset.reactions!.map((r) => [r.target, r.by, r.attribution]),
    [["m000000000", BO, "explicit"], ["m000000004", "me", "inferred"], ["m000000006", null, "explicit"]]);
});

test("a message without a kind is not taken for text", () => {
  const fake = new Fake();
  fake.post("a", 1, 0, { ZMESSAGETYPE: null });
  const { dataset, skipped } = fake.read();
  assert.deepEqual([dataset.messages.length, skipped.unfamiliar], [0, 1]);
});

test("an earlier account on this Mac is someone else; damaged settings end quickly", () => {
  const fake = new Fake({ settings: false }), path = join(fake.folder, "Library/Preferences/group.net.whatsapp.WhatsApp.shared.plist");
  writeFileSync(path, Buffer.from(TWO_ACCOUNTS, "base64"));
  fake.post("a", 1, 0);
  fake.post("b", 3, 1);
  assert.deepEqual(fake.read().dataset.messages.map((m) => m.author), ["15550100001", "me"]);
  // A dictionary of 100 billion entries, in 50 bytes.
  for (const width of [0, 1]) {
    const bytes = Buffer.alloc(50);
    bytes.write("bplist00");
    bytes.set([0xdf, 0x13], 8);
    bytes.writeBigUInt64BE(100_000_000_000n, 10);
    bytes[17 + 1] = 8;
    bytes.set([1, width], 24);
    bytes.writeBigUInt64BE(1n, 26);
    bytes.writeBigUInt64BE(18n, 42);
    assert.throws(() => new PropertyList(bytes).string("x"), RangeError);
  }
});

test("people whose number WhatsApp does not know stay apart", () => {
  const fake = new Fake(), db = new DatabaseSync(join(fake.folder, "LID.sqlite"));
  db.exec(`DELETE FROM ZWAZACCOUNT; INSERT INTO ZWAZACCOUNT VALUES ('${ARI}', 0), ('${BO}', 0)`);
  db.close();
  fake.post("a", 1, 0);
  fake.post("b", 2, 1);
  // Ari's number is still known from the address book.
  assert.deepEqual(fake.read().dataset.messages.map((m) => m.author), ["15550100001", BO]);
});

test("your account is found when it is stored as bare digits, and notices are used when settings make no sense", () => {
  const path = "Library/Preferences/group.net.whatsapp.WhatsApp.shared.plist";
  const bare = new Fake({ settings: false });
  writeFileSync(join(bare.folder, path), Buffer.from(BARE_ACCOUNT, "base64"));
  bare.post("a", 3, 0);
  assert.equal(bare.read().dataset.messages[0]!.author, "me");
  const odd = new Fake({ settings: false });
  writeFileSync(join(odd.folder, path), Buffer.from(BARE_ACCOUNT, "base64").toString("latin1").replace("15550100003", "not-a-phone"), "latin1");
  odd.post("notice", 0, 0, { ZISFROMME: 0, ZMESSAGETYPE: 10, ZTOJID: BO });
  odd.post("a", 2, 1);
  assert.equal(odd.read().dataset.messages[0]!.author, "me");
});

test("a copy left by a stopped program is deleted; one still in use is not", () => {
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  mkdirSync(join(copies, `chatcadence-copy-${gone}-a`));
  mkdirSync(join(copies, `chatcadence-copy-${process.pid}-b`));
  mkdirSync(join(copies, "chatcadence-copy-notes"));
  new Fake().read();
  assert.deepEqual(readdirSync(copies).sort(), [`chatcadence-copy-${process.pid}-b`, "chatcadence-copy-notes"].sort());
  for (const name of readdirSync(copies)) rmSync(join(copies, name), { recursive: true });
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
  const bare = new Fake(), db = new DatabaseSync(join(bare.folder, "ContactsV2.sqlite"));
  db.exec("UPDATE ZWAADDRESSBOOKCONTACT SET ZLID = '900000000001', ZWHATSAPPID = '15550100001'");
  db.close();
  bare.db.exec("ALTER TABLE ZWAPROFILEPUSHNAME RENAME COLUMN ZJID TO ZOTHER");
  assert.deepEqual([...bare.read().names], [["15550100001", { first: "Sam", last: "One" }]]);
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
  const before = state(), all: string[] = [];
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
  assert.match(plain.text, /Newest message: Mar 2, 2026, 8:20\sPM\. If that looks old, open WhatsApp/);
  assert.doesNotMatch(cli(...report, "--as-of", "2026-03-02T21:00:00Z").text, /Newest message/);
  assert.match(cli(...report, "--include-inferred").text, /2 messages, 3 reactions/);
  assert.equal(JSON.parse(cli(...report, "--json").text).totals.reactions, 2);
  const folder = join(fake.folder, "contacts");
  mkdirSync(folder);
  const contacts = new DatabaseSync(join(folder, "AddressBook-v22.abcddb"));
  contacts.exec(`CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME, ZLASTNAME);
    CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER);
    INSERT INTO ZABCDRECORD VALUES (1, 'cy@example.invalid', NULL); INSERT INTO ZABCDPHONENUMBER VALUES (1, '+1 555 010 0003');`);
  contacts.close();
  const named = cli(...report, "--contacts", "--contacts-folder", folder);
  assert.equal(named.code, 0, named.text);
  assert.match(named.text, /^Sam O\. .*\n(.*\n)*Sam T\. /m);
  const page = join(fake.folder, "page.html");
  assert.match(cli(...report, "--html", page).text, /tick "Include inferred reactions"/);
  all.push(readFileSync(page, "utf8"));
  assert.doesNotMatch(all.join("\n"), /SECRET|5550100|example\.invalid|90000000000|REACTIONID|\u001b/);
  assert.deepEqual(state(), before);
  assert.deepEqual(readdirSync(copies), []);
  fake.db.exec("UPDATE ZWAMESSAGEINFO SET Z_PK = 9223372036854775807 WHERE Z_PK = 1; UPDATE ZWAMESSAGE SET ZISFROMME = 9223372036854775807 WHERE Z_PK = 1");
  const failed = cli(...report);
  assert.deepEqual([failed.code, failed.text], [1, "The WhatsApp database holds something this version cannot read."]);
  fake.db.close();
});
