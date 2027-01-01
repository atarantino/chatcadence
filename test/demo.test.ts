import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { DEMO_PERIOD, demoDataset, demoExport } from "../src/demo/data.ts";
import { analyze, labels, WEIGHTS } from "../src/engine/index.ts";
import { describeCard } from "../src/web/card.ts";
import { callouts, cardModel, caveats, standingsModel } from "../src/web/copy.ts";
import { contrast, palette, SCHEMES } from "../src/web/colors.ts";
import { describeStandings } from "../src/web/standings.ts";

const options = { ...DEMO_PERIOD, timeZone: "UTC" };
const card = (showScore: boolean) => ({ title: "Sunday Scaries", showScore, origin: "Demo.", weights: WEIGHTS });

test("the demo is the same every time and shows every state", () => {
  assert.deepEqual(demoDataset(), demoDataset());
  const recap = analyze(demoDataset(), options);
  assert.ok(recap.quality.inferredReactions > 0, "inferred reactions");
  assert.ok(recap.people.some((p) => p.messages === 0 && p.reactionsGiven! > 0), "someone who only reacts");
  assert.ok(recap.people.some((p) => p.messagesByWeek[0] === 0 && p.messages > 0), "someone who joins late");
  assert.equal(recap.coverage.startsLate, false);
  const late = recap.people.find((p) => p.id === "p6")!;
  assert.deepEqual(late.messagesByWeek.slice(0, 5), [0, 0, 0, 0, 0]);
});

test("hidden names appear nowhere on the image, and shown names do", () => {
  const data = demoDataset(), recap = analyze(data, options);
  const words = (show: boolean) => describeCard(cardModel(recap, labels(data.people, show), card(true)));
  for (const { name } of data.people) {
    assert.ok(!words(false).includes(name), name);
    assert.ok(words(true).includes(name), name);
  }
});

test("the score stays off the image unless it is turned on", () => {
  const data = demoDataset(), recap = analyze(data, options), names = labels(data.people, true);
  assert.equal(cardModel(recap, names, card(false)).scores, null);
  assert.equal(cardModel(recap, names, card(true)).scores!.length, data.people.length);
});

test("a source without reactions says so and never claims zero", () => {
  const data = demoExport(), recap = analyze(data, options);
  const words = describeCard(cardModel(recap, labels(data.people, true), card(false)));
  assert.ok(words.includes("This source does not include reactions."));
  assert.ok(!words.includes("0 reactions") && !words.includes("Hype person"));
  assert.ok(caveats(recap).includes("Only people seen in the chat are listed."));
});

test("the image says whether inferred reactions were counted", () => {
  const notes = (includeInferred: boolean) => caveats(analyze(demoDataset(), { ...options, includeInferred })).join(" ");
  assert.match(notes(false), /inferred sender\. Not counted\./);
  assert.match(notes(true), /inferred sender\. Included\./);
});

test("each built page is one file that blocks the network", async () => {
  for (const name of ["demo", "report", "whatsapp"]) {
    const page = await readFile(new URL(`../dist/${name}.html`, import.meta.url), "utf8");
    assert.match(page, /Content-Security-Policy" content="default-src 'none'; script-src 'sha256-/);
    // The name of the SVG format, which browsers never load, and links to the code. Any other address fails.
    const text = page.replaceAll('"http://www.w3.org/2000/svg"', "").replace(/<a href="https:\/\/github\.com\/atarantino\/chatcadence(#[a-z-]+)?" /g, "");
    assert.ok(!/unsafe-inline|unsafe-eval|https?:\/\/|%(CSP|STYLE|SCRIPT|TITLE|INTRO|DATABLOCK|IMPORT)%/.test(text));
    assert.ok(!/<(link|img|iframe)\b|\ssrc=/.test(page));
    assert.match(page, /Fonticons, Inc\., CC BY 4\.0/);
    assert.equal(page.includes("%DATA%"), name === "report");
    assert.equal(page.includes("Marcus"), name === "demo");
  }
});

test("a quiet period says so, in the image and in its description", () => {
  const data = demoDataset(), names = labels(data.people, false);
  const quiet = analyze({ ...data, messages: [], reactions: [] }, options);
  assert.equal(callouts(quiet, names)[0]!.detail, "No messages in this period");
  assert.ok(describeCard(cardModel(quiet, names, card(false))).includes("No messages in this period"));
});

test("warnings cover unknown senders, stale history and partial weeks", () => {
  const data = demoDataset();
  const recap = analyze({ ...data, messages: [...data.messages, { id: "x", author: null, at: Date.UTC(2026, 9, 1) }] },
    { ...options, from: "2026-09-09", to: "2026-12-31" });
  const notes = caveats(recap).join(" ");
  assert.match(notes, /1 message from unknown people not counted\./);
  assert.match(notes, /The newest message here is from Nov \d+, 2026\./);
  assert.match(notes, /The first and last weeks are only partly in this period\./);
});

test("one conversation start reads naturally", () => {
  const people = ["a", "b"].map((id) => ({ id, name: id })), hour = 3_600_000, noon = Date.UTC(2026, 8, 8, 12);
  const messages = [{ id: "1", author: "a", at: noon - 9 * hour }, { id: "2", author: "b", at: noon }, { id: "3", author: "a", at: noon + 1 }];
  const recap = analyze({ people, rosterComplete: true, messages, reactions: [] }, { ...options, to: "2026-09-08" });
  assert.equal(callouts(recap, labels(people, true))[0]!.detail, "Broke the silence once and got a reply");
});

test("standings rank everyone, rescale without reactions and cap big groups", () => {
  const words = { title: " ", origin: "Demo.", weights: WEIGHTS };
  const model = (data: ReturnType<typeof demoDataset>, show = true) =>
    standingsModel(analyze(data, { ...DEMO_PERIOD, timeZone: "UTC" }), labels(data.people, show), words);
  const data = demoDataset(), full = model(data);
  assert.equal(full.title, "Group chat");
  assert.deepEqual(full.columns.map((c) => c.weight), [35, 30, 20, 10, 5]);
  assert.equal(full.rows.length, data.people.length);
  assert.ok(full.rows.every((r, i) => r.cells.length === 5 && (i === 0 || r.score <= full.rows[i - 1]!.score)));
  assert.doesNotMatch(describeStandings(model(data, false)), /Marcus|Priya/);
  const plain = model({ ...data, reactions: null });
  assert.deepEqual(plain.columns.map((c) => c.weight), [41, 35, 24]);
  assert.doesNotMatch(describeStandings(plain), /reacting/);
  const extra = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, name: "" }));
  const big = model({ ...data, people: [...data.people, ...extra] });
  assert.equal(big.rows.length, 40);
  assert.match(big.notes[0]!, /^And 30 more people not shown\.$/);
});

test("text stays readable in every color scheme, and for any custom colors", () => {
  const steps = ["00", "55", "aa", "ff"], all = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));
  const custom = all.flatMap((background, i) => all.map((main, n) => ({ background, main, second: all[(i * 7 + n * 5) % all.length]! })));
  for (const scheme of [...SCHEMES.values(), ...custom]) {
    const c = palette(scheme);
    const pairs = {
      whiteOnBase: ["#ffffff", c.base], whiteOnHead: ["#ffffff", c.head], whiteOnSecond: ["#ffffff", c.second], mainOnBase: [c.main, c.base],
      mainOnHead: [c.main, c.head], softOnBase: [c.soft, c.base], softOnHead: [c.soft, c.head], baseOnRow: [c.base, c.row],
      baseOnPale: [c.base, c.pale], mutedOnRow: [c.muted, c.row], mutedOnPale: [c.muted, c.pale], labelOnPale: [c.label, c.pale],
    };
    for (const [name, [text, behind]] of Object.entries(pairs)) {
      assert.ok(contrast(text!, behind!) >= 4.5, `${name} ${contrast(text!, behind!).toFixed(2)} ${JSON.stringify(scheme)}`);
    }
  }
  for (const s of SCHEMES.values()) assert.equal(palette(s).main, s.main, `${s.label} is used as chosen`);
});

test("changed weights are always stated with the scores", () => {
  const data = demoDataset(), recap = analyze(data, { ...DEMO_PERIOD, timeZone: "UTC" }), names = labels(data.people, false);
  const weights = { ...WEIGHTS, starts: 80 }, note = /Custom score weights: messages 22%, active weeks 19%, starts 50%, reactions given 6%, reactions received 3%\./;
  assert.match(describeCard(cardModel(recap, names, { ...card(true), weights })), note);
  assert.doesNotMatch(describeCard(cardModel(recap, names, { ...card(false), weights })), /Custom/);
  assert.doesNotMatch(describeCard(cardModel(recap, names, card(true))), /Custom/);
  assert.deepEqual(standingsModel(recap, names, { ...card(true), weights }).columns.map((c) => c.weight), [22, 19, 50, 6, 3]);
  assert.equal(standingsModel(recap, names, { ...card(true), weights }).heading, "Name");
  assert.equal(standingsModel(recap, names, { ...card(true), weights, heading: " Player " }).heading, "Player");
  assert.match(describeStandings(standingsModel(recap, names, { ...card(true), weights })), /Score weights: Msgs 22%, Weeks 19%, Starts 50%/);
  const doubled = { messages: 70, activeWeeks: 60, starts: 40, reactionsGiven: 20, reactionsReceived: 10 };
  assert.doesNotMatch(describeCard(cardModel(recap, names, { ...card(true), weights: doubled })), /Custom/);
});
