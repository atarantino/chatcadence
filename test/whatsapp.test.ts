import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { test } from "node:test";
import { momentOf } from "../src/engine/index.ts";
import { ExportError, exportText, parseWhatsApp } from "../src/readers/whatsapp-export.ts";

const M = "\u200e", NB = "\u202f", now = Date.UTC(2026, 11, 28);
const read = (text: string, more = {}) => parseWhatsApp(text, { timeZone: "UTC", now, ...more });
const brief = (text: string, more = {}) => {
  const { dataset: d } = read(text, more), names = new Map(d.people.map((p) => [p.id, p.name]));
  return d.messages.map((m) => `${new Date(m.at).toISOString().slice(0, 19)} ${names.get(m.author!)}`);
};

test("iPhone export: notices, media, deleted messages, several lines and an unsaved number", () => {
  const chat = read([
    `[12/27/26, 9:00:00${NB}AM] Book club: ${M}Messages and calls are end-to-end encrypted. Only people in this chat can read them.`,
    `[12/27/26, 9:00:01${NB}AM] Priya: ${M}Priya created this group`,
    `[12/27/26, 9:01:00${NB}AM] Priya: Sam left the book here`,
    "12/27/26 was a good day",
    "",
    "Note: a colon",
    `${M}[12/27/26, 12:05:09${NB}PM] ~${NB}Walt: ${M}image omitted`,
    `[12/27/26, 12:06:00${NB}PM] Walt: ${M}This message was deleted.`,
    `[12/27/26, 12:07:00${NB}PM] Walt: This message was deleted.`,
    `[12/27/26, 12:08:00${NB}PM] Walt: ${M}POLL:`,
    "What should be added?",
    `[12/27/26, 12:09:00${NB}AM] \u202a+1${NB}(555)${NB}010\u20110042\u202c: report.pdf ${M}document omitted`,
    `[12/28/26, 1:00:00${NB}AM] Priya: ${M}Priya added Bo`,
    `[12/28/26, 1:01:00${NB}AM] Priya: ${M}Missed voice call`,
  ].join("\r\n"));
  assert.deepEqual(chat.dataset.people.map((p) => p.name), ["Priya", "Walt", ""]);
  assert.deepEqual([...chat.hints.values()], ["Number ending 0042"]);
  assert.deepEqual(chat.dataset.messages.map((m) => m.author), ["p1", "p2", "p2", "p2", "p3"]);
  assert.deepEqual(chat.skipped, { notices: 3, deleted: 1, calls: 1, undated: 0 });
  assert.deepEqual([chat.order, chat.otherOrder, chat.unsure, chat.dataset.reactions, chat.dataset.rosterComplete], ["month-first", null, 0, null, false]);
  assert.doesNotMatch(JSON.stringify(chat.dataset), /555|0042|good day|report/);
});

test("Android export: notices have no sender, even when a group name has a colon", () => {
  const chat = read([
    "28/12/2026, 13:57 - Messages and calls are end-to-end encrypted. Tap to learn more.",
    '28/12/2026, 13:57 - Ana created group "Books: the club"',
    '28/12/2026, 13:57 - Ana changed the group name from "Books: the club" to "Books"',
    "28/12/2026, 13:58 - Ana added Bo",
    "28/12/2026, 13:58 - Ana: <Media omitted>",
    "28/12/2026, 13:58 - Bo: Ana added the wine: red",
    "[27/12/2026, 10:00:00] Pasted: from another phone",
    "28/12/2026, 13:59 - Bo: ",
    "28/12/2026, 13:59 - Ana: You deleted this message",
  ].join("\n"));
  assert.deepEqual(chat.dataset.people.map((p) => p.name), ["Ana", "Bo"]);
  assert.equal(chat.dataset.messages.length, 3);
  assert.deepEqual(chat.skipped, { notices: 4, deleted: 1, calls: 0, undated: 0 });
});

test("dates and times as different phones write them", () => {
  for (const [line, expected] of [
    ["3/16/18, 1:55 PM - a: m", "2018-03-16T13:55:00"], ["16/03/18, 1:55 p.m. - a: m", "2018-03-16T13:55:00"],
    ["16-03-2018, 01.55 PM - a: m", "2018-03-16T13:55:00"], ["16.3.2018 klo 21.25 - a: m", "2018-03-16T21:25:00"],
    ["[2018/03/16, 21:25:15] a: m", "2018-03-16T21:25:15"], ["[16/3/18 1:55:00 p. m.] a: m", "2018-03-16T13:55:00"],
    ["2018-03-16, 12:05 a.m. - a: m", "2018-03-16T00:05:00"], ["16.03.18 21.25.15: a: m", "2018-03-16T21:25:15"],
    ["2018/03/16 下午1:55 - a: m", "2018-03-16T13:55:00"], ["16. 3. 2018. 21:25 - a: m", "2018-03-16T21:25:00"],
    ["\ufeff16/03/2018, 12:30 pm - a: m", "2018-03-16T12:30:00"],
  ] as const) assert.deepEqual(brief(line), [`${expected} a`], line);
  for (const bad of ["", "hello", "32/13/2018, 10:00 - a: m", "16/03/2018, 25:00 - a: m"]) assert.throws(() => read(bad), ExportError, bad);
});

test("day or month first: from big numbers, then the order of the file, else it says it is unsure", () => {
  const lines = (...dates: string[]) => dates.map((d) => `${d}/2026, 10:00 - a: m`).join("\n");
  const sure = read(lines("03/04", "13/04"));
  assert.deepEqual([sure.order, sure.otherOrder], ["day-first", null]);
  assert.equal(read(lines("03/04", "04/13")).order, "month-first");
  const byOrder = read(lines("28/01", "01/02").replace("28", "09"));
  assert.deepEqual([byOrder.order, byOrder.otherOrder], ["day-first", "month-first"]);
  const unsure = read(lines("03/04", "04/04"));
  assert.deepEqual([unsure.order, unsure.otherOrder], ["day-first", "month-first"]);
  assert.deepEqual(brief(lines("03/04", "04/04"), { order: "month-first" })[0], "2026-03-04T10:00:00 a");
});

test("other languages are read, with a warning that notices may count", () => {
  const chat = read(`[28.12.26, 13:57:45] Jo: Hallo\n${M}[28.12.26, 13:58:00] Jo: ${M}Bild weggelassen`);
  assert.deepEqual([chat.dataset.messages.length, chat.unsure], [2, 1]);
  assert.equal(read("28.12.26, 13:57 - Jo: Hallo").unsure, 0);
  assert.equal(read(`[28.12.26, 13:57:45] Jo: ${M}Jo left\n[28.12.26, 13:58:00] Jo: ${M}Jo ist beigetreten`).unsure, 1);
});

test("clock changes: a repeated hour keeps its order and a skipped hour is still a time", () => {
  const zone = "America/New_York", day = (d: string) => Date.parse(`${d}Z`);
  assert.equal(momentOf(day("2026-07-01T12:00"), zone), Date.UTC(2026, 6, 1, 16));
  const first = momentOf(day("2026-11-01T01:50"), zone), again = momentOf(day("2026-11-01T01:10"), zone, first);
  assert.equal(new Date(first).toISOString(), "2026-11-01T05:50:00.000Z");
  assert.equal(new Date(again).toISOString(), "2026-11-01T06:10:00.000Z");
  assert.equal(new Date(momentOf(day("2026-03-08T02:30"), zone)).toISOString(), "2026-03-08T07:30:00.000Z");
});

function zip(files: [string, string, { stored?: boolean; flags?: number; size?: number; crc?: number }?][]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text, { stored, flags = 0, size, crc } = {}] of files) {
    const raw = Buffer.from(text), body = stored ? raw : deflateRawSync(raw), label = Buffer.from(name);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(label.length, 26); head.writeUInt16LE(4, 28);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(crc ?? crc32(raw), 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(size ?? raw.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, label, Buffer.alloc(4), body);
    list.push(entry, label);
    at += 34 + label.length + body.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(list);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

test("zip files: finds the chat, skips other files, and refuses damaged, locked or lying ones", async () => {
  const chat = "28/12/2026, 13:57 - Zoë: héllo 👋\n".repeat(5000), open = (data: Buffer) => exportText(new Blob([new Uint8Array(data)]));
  assert.equal(await open(zip([["photo.jpg", "x"], ["notes.txt", "28/12/2026, 13:57 - Fake: m"], ["_chat.txt", chat]])), chat);
  assert.equal(await open(zip([["notes.txt", "28/12/2026, 13:57 - Secret: hi"], ["WhatsApp Chat with Books.txt", chat, { stored: true }]])), chat);
  assert.equal(await open(Buffer.from(chat)), chat);
  assert.equal(await open(zip([["Conversa.txt", chat]])), chat);
  const huge = zip([["_chat.txt", chat]]);
  huge.writeUInt32LE(2 ** 31, huge.length - 10);
  const good = zip([["_chat.txt", chat]]);
  for (const bad of [
    huge, zip([["a.txt", chat], ["b.txt", chat]]), zip([["_chat.txt", chat, { crc: 1, stored: true }]]),
    good.subarray(0, 200), zip([["photo.jpg", "x"]]), zip([["_chat.txt", chat, { flags: 1 }]]), zip([["_chat.txt", chat, { size: 10 }]]),
    zip([["_chat.txt", chat, { size: 2 ** 31 }]]), Buffer.concat([good.subarray(0, 60), Buffer.alloc(40, 255), good.subarray(100)]),
  ]) await assert.rejects(open(bad), ExportError);
});

test("numbers in any script stay hidden, and a group name with a colon is still a notice", () => {
  const arabic = read("28/12/26, 11:01 - +١٢٣٤٥٦٧٨٩٠: hi");
  assert.deepEqual([arabic.dataset.people[0]!.name, [...arabic.hints.values()]], ["", ["Number ending ٧٨٩٠"]]);
  const chat = read(`[28/12/26, 11:01:00] Books: club: ${M}Messages and calls are end-to-end encrypted.\n` +
    `[28/12/26, 11:02:00] Jo: Bo: ${M}image omitted\n[28/12/26, 11:03:00] Jo: note: I left`);
  assert.deepEqual([chat.dataset.people.map((p) => p.name), chat.dataset.messages.length, chat.skipped.notices], [["Jo"], 2, 1]);
});

test("reading the dates the other way keeps everyone's id, and lines with impossible dates are reported", () => {
  const text = "13/04/26, 10:00 - A: x\n04/13/26, 11:00 - B: y\n04/04/26, 12:00 - C: z";
  const ids = (order: "day-first" | "month-first") => read(text, { order }).dataset.people.map((p) => `${p.id}${p.name}`);
  assert.deepEqual([ids("day-first"), ids("month-first")], [["p0A", "p2C"], ["p1B", "p2C"]]);
  assert.equal(read(text).skipped.undated, 1);
});

test("hostile lines and huge files finish quickly", () => {
  const begin = performance.now(), head = "28/12/26, 11:01 - ", n = 200_000;
  for (const line of ["to ".repeat(n) + "a: hi", "to ".repeat(n) + '"a: hi', '"to '.repeat(n) + "a: hi", " ".repeat(n) + "a: hi", "a:".repeat(n), "~".repeat(n) + ": x"]) {
    read(`${head}Jo: ok\n${head}${line}\n28/12/26,${line}\n[28/12/26, 11:01:00] ${line}`);
    read(`[28/12/26, 11:01:00] Jo: ok\n[28/12/26, 11:01:00] ${line}\n[28/12/26, 11:01:00] Jo: ${M}${line}`);
  }
  assert.throws(() => read("\n".repeat(5_000_000)), ExportError);
  assert.ok(performance.now() - begin < 5_000, `${performance.now() - begin} ms`);
});
