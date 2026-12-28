import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { run } from "../src/cli/run.ts";
import { DEMO_PERIOD, demoDataset } from "../src/demo/data.ts";
import { analyze } from "../src/engine/index.ts";
import { contactNames } from "../src/readers/contacts.ts";
import { fillPage, pack, unpack } from "../src/web/package.ts";

const folder = mkdtempSync(join(tmpdir(), "chatcadence-test-"));
after(() => rmSync(folder, { recursive: true }));
const view = { ...DEMO_PERIOD, firstDay: "2026-08-24", lastDay: "2026-11-29", timeZone: "UTC", weekStart: 1 };

function contacts(name: string, people: [string | null, string | null, string[]][]): void {
  mkdirSync(join(folder, name), { recursive: true });
  const db = new DatabaseSync(join(folder, name, "AddressBook-v22.abcddb"));
  db.exec(`CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT, ZLASTNAME TEXT);
    CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT); CREATE TABLE ZABCDEMAILADDRESS (ZOWNER INTEGER, ZADDRESS TEXT);`);
  for (const [first, last, handles] of people) {
    const id = db.prepare("INSERT INTO ZABCDRECORD (ZFIRSTNAME, ZLASTNAME) VALUES (?, ?)").run(first, last).lastInsertRowid;
    for (const handle of handles) {
      db.prepare(handle.includes("@") ? "INSERT INTO ZABCDEMAILADDRESS VALUES (?, ?)" : "INSERT INTO ZABCDPHONENUMBER VALUES (?, ?)").run(id, handle);
    }
  }
  db.close();
}

test("a saved report counts exactly like the original", () => {
  const data = demoDataset();
  data.messages.push({ ...data.messages[3]! }, { id: "?", author: null, at: data.messages[40]!.at + 1 });
  data.reactions!.push({ target: "gone", by: "p1", at: data.messages[40]!.at, attribution: "explicit" });
    // Same moment out of id order, a copy that names the author, and two missing messages from one person.
  const edge = Date.parse("2026-11-20T20:00:00Z");
  data.messages.push({ id: "z2", author: "p2", at: edge }, { id: "z1", author: "p1", at: edge },
    { id: "z3", author: null, at: edge + 1 }, { id: "z3", author: "p1", at: edge + 1 });
  data.reactions!.push({ target: "gone too", by: "p1", at: edge, attribution: "explicit" });
  for (const includeInferred of [true, false]) {
    const copy = unpack(JSON.parse(JSON.stringify(pack(data, view))));
    const count = (dataset: typeof data) => {
      const recap = analyze(dataset, { ...DEMO_PERIOD, timeZone: "UTC", includeInferred });
      return { ...recap, quality: { ...recap.quality, duplicateMessages: 0 } };
    };
    assert.deepEqual(count(copy), count(data));
  }
  assert.equal(unpack(pack({ ...data, reactions: null }, view)).reactions, null);
});

test("a name cannot break out of the page's data", () => {
  const data = demoDataset();
  data.people[0]!.name = "</script><script>alert(1)</script> $& $1";
  const html = fillPage('<script id="data">%DATA%</script>', pack(data, view));
  assert.equal(html.match(/<\/script>/g)!.length, 1);
  assert.equal(JSON.parse(html.slice(18, -9)).names[0], data.people[0]!.name);
});

test("contacts: formats, several accounts, shared first names and conflicts", () => {
  contacts("book", [["Casey", "Jones", ["+1 (555) 010-0001"]], ["Casey", "Smith", ["555.010.0002"]], ["Two", "A", ["5550100003"]]]);
  contacts("book/Sources/one", [
    ["Casey", "Jones", ["5550100001"]], ["Other", "B", ["15550100003"]], ["Bo", null, ["Bo@Example.invalid"]],
    [null, "Lee", ["07700 900123"]], ["Stranger", null, ["5550109999"]],
  ]);
  const names = contactNames(["15550100001", "15550100002", "15550100003", "bo@example.invalid", "447700900123", "15550100008", "777"], join(folder, "book"));
  assert.deepEqual([...names], [["15550100001", "Casey J."], ["15550100002", "Casey S."], ["bo@example.invalid", "Bo"], ["447700900123", "Lee"]]);
  assert.throws(() => contactNames(["15550100001"], join(folder, "nowhere")));
});

test("contacts: country codes, hidden marks, a damaged account and your own name", () => {
  contacts("world", [
    ["Bob", "US", ["+1 (770) 090-0123"]], ["Ann", "UK", ["+44 (0)7700 900456"]], ["Lee", "UK", ["0044 7700 900789"]],
    ["Una", "US", ["1-770-090-0124"]], ["Mei", "CN", ["138 1234 5678"]], ["Casey", "Smith", ["\u202a+1 (555) 010-0009\u202c"]],
  ]);
  mkdirSync(join(folder, "world/Sources/bad"), { recursive: true });
  writeFileSync(join(folder, "world/Sources/bad/AddressBook-v22.abcddb"), "not a database, just some text".repeat(50));
  const names = contactNames(["447700900123", "447700900456", "447700900789", "17700900123", "15550100009",
    "447700900124", "8613812345678", "17700900124"], join(folder, "world"), "Casey");
  assert.deepEqual([...names].sort(), [["15550100009", "Casey S."], ["17700900123", "Bob"], ["17700900124", "Una"], ["447700900456", "Ann"], ["447700900789", "Lee"], ["8613812345678", "Mei"]]);
});

test("report --html saves a private page with chosen names and no contact details", () => {
  const path = join(folder, "chat.db"), db = new DatabaseSync(path);
  db.exec(`CREATE TABLE chat (display_name TEXT, style INTEGER); INSERT INTO chat VALUES ('Hidden club name', 43);
    CREATE TABLE handle (id TEXT); INSERT INTO handle VALUES ('+15550100001'), ('+15550100002');
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER); INSERT INTO chat_handle_join VALUES (1, 1), (1, 2);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER); INSERT INTO chat_message_join VALUES (1, 1), (1, 2);
    CREATE TABLE message (guid TEXT, text TEXT, handle_id INTEGER, date INTEGER, is_from_me INTEGER, associated_message_type INTEGER, associated_message_guid TEXT);
    INSERT INTO message VALUES ('GUID-A', 'SECRET', 1, 794145600000000000, 0, 0, NULL), ('GUID-B', 'SECRET', 2, 794145660000000000, 0, 0, NULL);`);
  db.close();
  contacts("mine", [["Priya", "Q", ["5550100001"]]]);
  const text: string[] = [], file = join(folder, "report.html");
  const cli = (...more: string[]) => run(["report", "--db", path, "--chat", "1", "--from", "2026-03-01", "--to", "2026-03-05",
    "--timezone", "UTC", "--contacts-folder", join(folder, "mine"), ...more], { out: (t) => text.push(t), err: (t) => text.push(t) });
  assert.equal(cli("--html", file, "--contacts"), 0);
  assert.match(text.join("\n"), /2 messages, 0 reactions\.\nSaved .*report\.html\nNo name for Member 3\./);
  const html = readFileSync(file, "utf8");
  assert.match(html, /"Priya"/);
  assert.doesNotMatch(html + text.join(), /SECRET|GUID-|555010|Hidden club name|%DATA%/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(cli("--html", file), 1); // never overwrites
  assert.equal(readFileSync(file, "utf8"), html);
  assert.equal(cli("--html", join(folder, "two.html"), "--name", "3=Sam"), 0);
  assert.match(readFileSync(join(folder, "two.html"), "utf8"), /"names":\["You","","Sam"\]/);
  for (const bad of [["--html", ""], ["--html", join(folder, "none/x.html")], ["--html", join(folder, "x.html"), "--json"]]) {
    assert.equal(cli(...bad), 1, bad.join(" "));
  }
  assert.equal(cli("--html", join(folder, "score.html"), "--score"), 0);
  assert.match(readFileSync(join(folder, "score.html"), "utf8"), /"score":true,"weights":\{"messages":35,.*"showNames":false/);
  assert.equal(cli("--weights", "1,0,1,0,0"), 0);
  assert.match(text.at(-1)!, /Score[^]*Custom score weights: messages 50%, active weeks 0%, starts 50%/);
  assert.equal(cli("--html", join(folder, "weights.html"), "--weights", "0,0,0,0,9"), 0);
  assert.match(readFileSync(join(folder, "weights.html"), "utf8"), /"score":true,"weights":\{"messages":0,.*"reactionsReceived":9\}/);
  for (const bad of ["1,2,3", "0,0,0,0,0", "1,2,3,4,x", "1,,1,1,1", "-1,1,1,1,1", "101,1,1,1,1"]) assert.equal(cli(`--weights=${bad}`), 1, bad);
  assert.match(html, /"showNames":true/);
  for (const bad of ["9=Sam", "Sam", "3="]) assert.equal(cli("--name", bad), 1, bad);
});
