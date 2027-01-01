import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { guide, Stopped, type Guide } from "../src/cli/guide.ts";

const folder = mkdtempSync(join(tmpdir(), "chatcadence-test-"));
after(() => rmSync(folder, { recursive: true }));
const NOW = Date.parse("2026-03-10T12:00:00Z");

/** Two records of Club, and an unnamed group with one saved contact. */
function messages(): string {
  const path = join(folder, "chat.db"), db = new DatabaseSync(path);
  const at = (day: number) => BigInt(Date.parse(`2026-03-0${day}T12:00:00Z`) - 978_307_200_000) * 1_000_000n;
  db.exec(`CREATE TABLE chat (display_name TEXT, style INTEGER); CREATE TABLE handle (id TEXT);
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER); CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    CREATE TABLE message (guid TEXT, text TEXT, handle_id INTEGER, date INTEGER, is_from_me INTEGER DEFAULT 0,
      associated_message_type INTEGER DEFAULT 0, associated_message_guid TEXT);
    INSERT INTO handle VALUES ('+15550100001'), ('+15550100002'), ('+15550100003');
    INSERT INTO chat VALUES ('Club\u001b[31m', 43), ('Club\u001b[31m', 43), ('', 43);
    INSERT INTO chat_handle_join VALUES (1, 1), (1, 2), (2, 1), (2, 2), (3, 1), (3, 3);`);
  [[1, 1, 1], [2, 2, 5], [2, 1, 6], [3, 3, 4]].forEach(([chat, from, day], i) => {
    db.prepare("INSERT INTO message (guid, text, handle_id, date) VALUES (?, 'SECRET', ?, ?)").run(`g${i}`, from!, at(day!));
    db.prepare("INSERT INTO chat_message_join VALUES (?, ?)").run(chat!, i + 1);
  });
  db.close();
  return path;
}
function contacts(): string {
  const path = join(folder, "contacts");
  mkdirSync(path);
  const db = new DatabaseSync(join(path, "AddressBook-v22.abcddb"));
  db.exec(`CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT, ZLASTNAME TEXT);
    CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT); CREATE TABLE ZABCDEMAILADDRESS (ZOWNER INTEGER, ZADDRESS TEXT);
    INSERT INTO ZABCDRECORD VALUES (1, 'Casey', 'Jones'); INSERT INTO ZABCDPHONENUMBER VALUES (1, '+1 555 010 0001');`);
  db.close();
  return path;
}
const places = { messages: messages(), contacts: contacts() };

async function answer(answers: string[], extra: Partial<Guide> = {}) {
  const text: string[] = [], opened: string[] = [], left = [...answers];
  const saved = mkdtempSync(join(folder, "saved-"));
  const code = await guide({
    out: (t) => text.push(t), err: (t) => text.push(t), open: (target) => opened.push(target),
    ask: async (question) => {
      text.push(question);
      if (!left.length) throw new Stopped();
      return left.shift()!;
    },
    platform: "darwin", now: NOW, timeZone: "UTC", folder: saved, ...places, ...extra,
  });
  assert.equal(left.length, 0, "every answer was asked for");
  assert.doesNotMatch(text.join("\n"), /SECRET|5550100|\u001b/);
  return { code, opened, saved, text: text.join("\n") };
}

test("questions lead to a private, opened report with both records of a group", async () => {
  const { code, opened, saved, text } = await answer(["", "", "1", "3", "y"]);
  assert.equal(code, 0);
  assert.match(text, /1\. +Club\[31m +3 +3 +2026-03-06\n *2\. +Casey and 1 more +3 +1 +2026-03-04/);
  assert.match(text, /3 messages, 0 reactions/);
  assert.match(text, /report --chat 2,1 --from 2026-03-01 --to 2026-03-09 --contacts --score --html report\.html/);
  const file = join(saved, "chatcadence-2026-03-01-to-2026-03-09.html");
  assert.deepEqual(opened, [file]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const page = readFileSync(file, "utf8");
  assert.match(page, /"Casey"/);
  assert.doesNotMatch(page, /SECRET|5550100/);
  const again = await answer(["1", "", "1", "3", ""], { folder: saved });
  assert.deepEqual(again.opened, [file.replace(".html", "-2.html")]);
});

test("wrong answers are asked again, and names can be left out", async () => {
  const { code, text } = await answer(["9", "1", "maybe", "n", "7", "zzz", "club", "1", "4", "soon", "2027-01-01", "2026-03-05", "2026-03-01", "", "n"]);
  assert.equal(code, 0);
  for (const said of [/number from 1 to 2/, /Type y or n/, /No group matches/, /year-month-day/, /in the future/, /before the first day/, /\(no name\)/, /2 messages/]) {
    assert.match(text, said);
  }
  assert.doesNotMatch(text, /Casey|--contacts/);
});

test("it explains missing chats, contacts and Macs, and stops when asked", async () => {
  const gone = join(folder, "gone");
  const missing = await answer(["1"], { messages: gone });
  assert.equal(missing.code, 1);
  assert.match(missing.text, /No Messages database was found/);
  const nameless = await answer(["1", "y", "1", "1", "n"], { contacts: gone });
  assert.equal(nameless.code, 0);
  assert.match(nameless.text, /Contacts could not be read/);
  const linux = await answer([], { platform: "linux" });
  assert.equal(linux.code, 1);
  assert.match(linux.text, /needs a Mac.*atarantino\.github\.io/);
  await assert.rejects(answer(["1"]), Stopped);
});

test("when macOS refuses, it names the app and offers the settings page", { skip: process.getuid?.() === 0 }, async () => {
  const locked = join(folder, "locked.db");
  writeFileSync(locked, "", { mode: 0o000 });
  const refused = await answer(["1", ""], { messages: locked, terminal: "iTerm" });
  assert.equal(refused.code, 1);
  assert.match(refused.text, /Full Disk Access, and turn on iTerm\./);
  assert.match(refused.opened[0]!, /^x-apple\.systempreferences:.*Privacy_AllFiles$/);
  assert.deepEqual((await answer(["1", "n"], { messages: locked })).opened, []);
});

test("the built command works on its own, and never waits for answers in a script", () => {
  const dist = fileURLToPath(new URL("../dist/cli/", import.meta.url));
  assert.deepEqual(readdirSync(dist).sort(), ["main.js", "report.html", "start.js"]);
  const cli = (...args: string[]) => spawnSync(process.execPath, [join(dist, "main.js"), ...args], { encoding: "utf8", input: "" });
  assert.equal(cli().status, 1);
  assert.match(cli().stdout, /Answer a few questions/);
  const page = join(folder, "built.html");
  const made = cli("report", "--db", places.messages, "--chat", "1,2", "--from", "2026-03-01", "--to", "2026-03-09", "--html", page);
  assert.equal(made.status, 0, made.stderr);
  assert.match(readFileSync(page, "utf8"), /"version":1/);
});
