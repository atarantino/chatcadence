import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyze, highlights, labels, scoreRecap, settleReactions, shares, WEIGHTS,
  type Dataset, type Options, type Reaction, type Recap,
} from "../src/engine/index.ts";

const MIN = 60_000, HOUR = 60 * MIN;
const utc = (text: string) => Date.parse(`${text.replace(" ", "T")}Z`);

/** Messages as "author time" pairs; ids are m0, m1, ... */
function chat(posts: [string, string][], extra: Partial<Dataset> = {}): Dataset {
  const ids = [...posts.map(([author]) => author), ...["ari", "bo", "cy"]];
  return {
    people: [...new Set(ids)].map((id) => ({ id, name: id })), rosterComplete: false, reactions: [],
    messages: posts.map(([author, time], i) => ({ id: `m${i}`, author, at: utc(time) })), ...extra,
  };
}
const react = (target: string, by: string | null, time: string, attribution: Reaction["attribution"] = "explicit"): Reaction =>
  ({ target, by, at: utc(time), attribution });
const run = (data: Dataset, from: string, to: string, more: Partial<Options> = {}) =>
  analyze(data, { from, to, timeZone: "UTC", ...more });
const who = (recap: Recap, id: string) => {
  const found = recap.people.find((p) => p.id === id);
  assert.ok(found, `${id} is missing`);
  return found;
};

const worked: Dataset = {
  ...chat([["ari", "2026-01-05 08:00"], ["bo", "2026-01-05 08:10"], ["bo", "2026-01-05 14:10"]]),
  people: ["ari", "bo", "cy", "dee"].map((id) => ({ id, name: id })),
  rosterComplete: true,
  reactions: [react("m0", "cy", "2026-01-13 12:00")],
};

test("worked example: scores with reactions", () => {
  const recap = run(worked, "2026-01-05", "2026-01-18");
  assert.equal(recap.weeks.length, 2);
  assert.equal(who(recap, "bo").starts, 1);
  assert.equal(who(recap, "ari").starts, 0);
  assert.equal(who(recap, "cy").activeWeeks, 1);
  assert.deepEqual(scoreRecap(recap).map((s) => [s.id, s.score, s.rank]),
    [["bo", 70, 1], ["ari", 37.5, 2], ["cy", 25, 3], ["dee", 0, 4]]);
});

test("worked example: scores when reactions are unavailable", () => {
  const recap = run({ ...worked, reactions: null }, "2026-01-05", "2026-01-18");
  assert.equal(recap.totals.reactions, null);
  assert.equal(who(recap, "bo").reactionsGiven, null);
  const scores = scoreRecap(recap);
  assert.deepEqual(scores.map((s) => [s.id, s.score, s.rank]),
    [["bo", 82.4, 1], ["ari", 38.2, 2], ["cy", 0, 3], ["dee", 0, 3]]);
  assert.equal(scores[0]!.parts.reactionsGiven, null);
});

test("a start needs the full quiet time; one millisecond less is not enough", () => {
  const base = utc("2026-01-05 08:00");
  const at = (gap: number) => run({ ...chat([]), messages: [
    { id: "a", author: "ari", at: base }, { id: "b", author: "bo", at: base + gap },
  ] }, "2026-01-05", "2026-01-05").totals.starts;
  assert.equal(at(6 * HOUR), 1);
  assert.equal(at(6 * HOUR - 1), 0);
});

test("the oldest known message is never a start, but earlier history is used when present", () => {
  const data = chat([["ari", "2026-01-04 09:00"], ["bo", "2026-01-05 09:00"], ["bo", "2026-01-06 09:00"]]);
  assert.equal(who(run(data, "2026-01-05", "2026-01-06"), "bo").starts, 2);
  const cut = { ...data, messages: data.messages.slice(1) };
  assert.equal(who(run(cut, "2026-01-05", "2026-01-06"), "bo").starts, 1);
});

test("a start is answered only by someone else, before the chat goes quiet", () => {
  const answered = (posts: [string, string][]) =>
    who(run(chat([["cy", "2026-01-01 00:00"], ...posts]), "2026-01-05", "2026-01-07"), "ari").answeredStarts;
  assert.equal(answered([["ari", "2026-01-05 09:00"], ["bo", "2026-01-05 14:00"]]), 1);
  assert.equal(answered([["ari", "2026-01-05 09:00"], ["ari", "2026-01-05 09:05"]]), 0);
  assert.equal(answered([["ari", "2026-01-05 09:00"], ["bo", "2026-01-05 15:00"]]), 0);
  assert.equal(answered([["ari", "2026-01-05 09:00"], ["ari", "2026-01-05 09:05"], ["bo", "2026-01-05 09:10"]]), 1);
  // A reply just after the period still counts.
  assert.equal(answered([["ari", "2026-01-07 23:00"], ["bo", "2026-01-08 01:00"]]), 1);
});

test("reactions do not break the silence", () => {
  const data = { ...chat([["ari", "2026-01-05 08:00"], ["bo", "2026-01-05 15:00"]]),
    reactions: [react("m0", "cy", "2026-01-05 12:00")] };
  assert.equal(who(run(data, "2026-01-05", "2026-01-05"), "bo").starts, 1);
});

test("turns group quick messages from one person until someone else posts", () => {
  const recap = run(chat([
    ["ari", "2026-01-05 08:00:00"], ["ari", "2026-01-05 08:02:00"], // same turn: exactly 2 min
    ["ari", "2026-01-05 08:04:01"], // new turn: over 2 min
    ["bo", "2026-01-05 08:04:30"], ["ari", "2026-01-05 08:04:40"], // new turn: interrupted
  ]), "2026-01-05", "2026-01-05");
  assert.equal(who(recap, "ari").messages, 4);
  assert.equal(who(recap, "ari").turns, 3);
  assert.equal(who(recap, "bo").turns, 1);
});

test("both ends of the period are included, in the chosen time zone", () => {
  const data = chat([["ari", "2026-01-05 07:59"], ["ari", "2026-01-05 08:00"], ["ari", "2026-01-07 07:59"], ["ari", "2026-01-07 08:00"]]);
  const recap = run(data, "2026-01-05", "2026-01-06", { timeZone: "America/Los_Angeles" });
  assert.equal(recap.totals.messages, 2);
});

test("daylight saving changes neither lose nor move a day", () => {
  const tz = { timeZone: "America/Los_Angeles" };
  // 23-hour Sunday 8 March 2026: first and last minute, local time.
  const spring = chat([["ari", "2026-03-08 07:59"], ["ari", "2026-03-08 08:00"], ["ari", "2026-03-09 06:59"], ["ari", "2026-03-09 07:00"]]);
  assert.equal(run(spring, "2026-03-08", "2026-03-08", tz).totals.messages, 2);
  // 25-hour Sunday 1 November 2026.
  const autumn = chat([["ari", "2026-11-01 06:59"], ["ari", "2026-11-01 07:00"], ["ari", "2026-11-02 07:59"], ["ari", "2026-11-02 08:00"]]);
  assert.equal(run(autumn, "2026-11-01", "2026-11-01", tz).totals.messages, 2);
});

test("weeks follow the chosen first day and mark partial ones", () => {
  const data = chat([["ari", "2026-09-14 12:00"], ["ari", "2026-09-15 12:00"]]);
  const tuesday = run(data, "2026-09-09", "2026-09-21", { weekStart: 2 });
  assert.deepEqual(tuesday.weeks, [
    { from: "2026-09-09", to: "2026-09-14", partial: true },
    { from: "2026-09-15", to: "2026-09-21", partial: false },
  ]);
  assert.deepEqual(who(tuesday, "ari").messagesByWeek, [1, 1]);
  assert.deepEqual(who(run(data, "2026-09-09", "2026-09-21", { weekStart: 1 }), "ari").messagesByWeek, [0, 2, 0]); // 21 September is a Monday
});

test("a reaction makes the giver active, not the receiver", () => {
  const recap = run(worked, "2026-01-05", "2026-01-18");
  assert.equal(who(recap, "ari").activeWeeks, 1);
  assert.equal(who(recap, "ari").reactionsReceived, 1);
  assert.equal(who(recap, "cy").activeDays, 1);
});

test("reactions left out are counted by reason", () => {
  const data = { ...chat([["ari", "2026-01-01 08:00"], ["ari", "2026-01-05 08:00"]]), reactions: [
    react("m1", "bo", "2026-01-05 09:00"),
    react("m1", "ari", "2026-01-05 09:00"),
    react("m1", null, "2026-01-05 09:00"),
    react("m1", null, "2026-01-05 09:01"),
    react("gone", "bo", "2026-01-05 09:00"),
    react("m0", "bo", "2026-01-05 09:00"),
    react("m1", "cy", "2026-01-09 09:00"), // reacted after the period
  ] };
  const recap = run(data, "2026-01-05", "2026-01-06");
  assert.equal(recap.totals.reactions, 1);
  assert.deepEqual(recap.quality, {
    duplicateMessages: 0, unknownAuthor: 0, inferredReactions: 0, unknownReactor: 2,
    unknownTarget: 1, targetOutsidePeriod: 1, selfReactions: 1,
  });
});

test("inferred reactions stay out unless asked for, and are always reported", () => {
  const data = { ...chat([["ari", "2026-01-05 08:00"]]), reactions: [react("m0", "bo", "2026-01-05 09:00", "inferred")] };
  const off = run(data, "2026-01-05", "2026-01-05");
  assert.equal(off.totals.reactions, 0);
  assert.equal(off.quality.inferredReactions, 1);
  const on = run(data, "2026-01-05", "2026-01-05", { includeInferred: true });
  assert.equal(on.totals.reactions, 1);
  assert.equal(who(on, "bo").inferredGiven, 1);
  assert.equal(who(on, "ari").reactionsReceived, 1);
});

test("an explicit reaction beats an inferred one for the same person and message", () => {
  const data = { ...chat([["ari", "2026-01-05 08:00"]]), reactions: [
    react("m0", "bo", "2026-01-05 09:00"), react("m0", "bo", "2026-01-05 10:00", "inferred"),
  ] };
  const recap = run(data, "2026-01-05", "2026-01-05", { includeInferred: true });
  assert.equal(recap.totals.reactions, 1);
  assert.equal(recap.quality.inferredReactions, 0);
});

test("repeated message ids count once, whatever order they arrive in", () => {
  const data = chat([["ari", "2026-01-05 08:00"], ["bo", "2026-01-05 09:00"]]);
  const doubled = { ...data, messages: [...data.messages, ...data.messages].reverse() };
  const recap = run(doubled, "2026-01-05", "2026-01-05");
  assert.equal(recap.totals.messages, 2);
  assert.equal(recap.quality.duplicateMessages, 2);
});

test("coverage warns when history starts inside the period", () => {
  const data = chat([["ari", "2026-01-07 08:00"]]);
  assert.equal(run(data, "2026-01-05", "2026-01-08").coverage.startsLate, true);
  assert.equal(run(data, "2026-01-07", "2026-01-08").coverage.startsLate, false);
});

test("an empty chat gives zeros, no highlights and no errors", () => {
  const recap = run({ ...chat([]), people: [{ id: "ari", name: "Ari" }] }, "2026-01-05", "2026-01-05");
  assert.equal(recap.totals.messages, 0);
  assert.deepEqual(highlights(recap), []);
  assert.equal(scoreRecap(recap)[0]!.score, 0);
});

test("bad periods and settings are rejected", () => {
  assert.throws(() => run(chat([]), "2026-01-06", "2026-01-05"), RangeError);
  assert.throws(() => run(chat([]), "2026-02-30", "2026-03-05"), RangeError);
  assert.throws(() => run(chat([]), "2026-01-05", "2026-01-06", { weekStart: 7 }), RangeError);
  assert.throws(() => run(chat([]), "2026-01-05", "2026-01-06", { quietHours: 0 }), RangeError);
});

test("settling: replaced, removed and re-added reactions", () => {
  const event = (at: number, kind: string, action: "add" | "remove", by = "bo") => ({ target: "m0", by, at, kind, action });
  const settle = (...events: ReturnType<typeof event>[]) => settleReactions(events).map((r) => [r.by, r.at]);
  assert.deepEqual(settle(event(1, "like", "add"), event(2, "love", "add")), [["bo", 2]]);
  assert.deepEqual(settle(event(1, "like", "add"), event(2, "like", "remove")), []);
  // Changing like to love can be logged as add love, then remove like.
  assert.deepEqual(settle(event(1, "like", "add"), event(2, "love", "add"), event(3, "like", "remove")), [["bo", 2]]);
  assert.deepEqual(settle(event(3, "like", "add"), event(2, "like", "remove"), event(1, "like", "add")), [["bo", 3]]);
  assert.deepEqual(settle(event(1, "like", "add"), event(1, "like", "add", "cy")), [["bo", 1], ["cy", 1]]);
});

test("highlights share small ties, break consistency ties by days, and drop big ties", () => {
  const recap = run(worked, "2026-01-05", "2026-01-18");
  assert.deepEqual(highlights(recap).map((h) => [h.key, h.ids, h.value]), [
    ["starter", ["bo"], 1], ["consistent", ["ari", "bo", "cy"], 1], ["hype", ["cy"], 1],
  ]);
  const crowd = chat(["a", "b", "c", "d"].map((id) => [id, "2026-01-05 08:00"]));
  assert.deepEqual(highlights(run(crowd, "2026-01-05", "2026-01-05")), []);
});

test("hidden names follow member order and never expose the real name", () => {
  const people = [{ id: "1", name: "Ari" }, { id: "2", name: "Ari" }, { id: "3", name: " " }];
  assert.deepEqual([...labels(people, false).values()], ["Member 1", "Member 2", "Member 3"]);
  assert.deepEqual([...labels(people, true).values()], ["Ari", "Ari (2)", "Member 3"]);
});

test("random chats: totals agree whatever the input order", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const ids = ["a", "b", "c", "d", "e"], pick = () => ids[Math.floor(random() * ids.length)]!;
  const start = utc("2026-01-01 00:00");
  for (let round = 0; round < 50; round++) {
    const messages = Array.from({ length: 80 }, (_, i) => ({ id: `m${i}`, author: pick(), at: start + Math.floor(random() * 30 * 24) * HOUR }));
    const reactions = Array.from({ length: 80 }, (): Reaction => {
      const target = messages[Math.floor(random() * 80)]!;
      return { target: target.id, by: random() < 0.1 ? null : pick(), at: target.at + Math.floor(random() * 100) * HOUR + Math.floor(random() * 1e6), attribution: random() < 0.2 ? "inferred" : "explicit" };
    });
    const data: Dataset = { people: ids.map((id) => ({ id, name: id })), rosterComplete: true, messages, reactions };
    const more = { includeInferred: round % 2 === 0, timeZone: "Asia/Kolkata" };
    const recap = run(data, "2026-01-05", "2026-01-25", more);
    const sum = (key: "reactionsGiven" | "reactionsReceived") => recap.people.reduce((n, p) => n + p[key]!, 0);
    assert.equal(sum("reactionsGiven"), sum("reactionsReceived"));
    for (const p of recap.people) {
      assert.equal(p.messagesByWeek.reduce((a, b) => a + b, 0), p.messages);
      assert.ok(p.turns <= p.messages && p.answeredStarts <= p.starts && p.starts <= p.messages);
      assert.ok(p.activeWeeks <= recap.weeks.length && p.activeWeeks <= p.activeDays);
    }
    assert.ok(scoreRecap(recap).every((s) => s.score >= 0 && s.score <= 100));
    const flipped = { ...data, messages: [...messages].reverse(), reactions: [...reactions].reverse() };
    assert.deepEqual(run(flipped, "2026-01-05", "2026-01-25", more), recap);
  }
});

test("a message from an unknown author breaks the silence but belongs to nobody", () => {
  const data = chat([["ari", "2026-01-05 00:00"], ["ari", "2026-01-05 08:00"], ["bo", "2026-01-05 15:00"]]);
  data.messages.push({ id: "x", author: null, at: utc("2026-01-05 12:00") });
  data.reactions = [react("x", "bo", "2026-01-05 13:00")];
  const recap = run(data, "2026-01-05", "2026-01-05");
  assert.equal(recap.totals.messages, 3);
  assert.equal(who(recap, "bo").starts, 0); // 15:00 is only 3 hours after the unknown post
  assert.equal(who(recap, "ari").starts, 1);
  assert.equal(who(recap, "ari").answeredStarts, 1); // by bo, not by the unknown post
  assert.equal(recap.quality.unknownAuthor, 1);
  assert.equal(recap.quality.unknownTarget, 1);
  const alone = { ...data, messages: data.messages.filter((m) => m.author !== "bo") };
  assert.equal(who(run(alone, "2026-01-05", "2026-01-05"), "ari").answeredStarts, 0);
});

test("one person can react to each photo in a message", () => {
  const data = { ...chat([["ari", "2026-01-05 08:00"]]), reactions: [
    { ...react("m0", "bo", "2026-01-05 09:00"), part: 0 }, { ...react("m0", "bo", "2026-01-05 09:01"), part: 1 },
    { ...react("m0", "bo", "2026-01-05 09:02"), part: 1 },
  ] };
  assert.equal(run(data, "2026-01-05", "2026-01-05").totals.reactions, 2);
});

test("settling keeps messages and their parts separate", () => {
  const add = (target: string, part: number, at: number) => ({ target, part, by: "bo", at, kind: "like", action: "add" as const });
  const left = settleReactions([add("m0", 0, 1), add("m0", 1, 2), add("m1", 0, 3), { ...add("m0", 1, 4), action: "remove" }]);
  assert.deepEqual(left.map((r) => [r.target, r.part]), [["m0", 0], ["m1", 0]]);
});

test("conflicting copies of a message resolve the same way in any order", () => {
  const copies = [
    { id: "m", author: "bo", at: utc("2026-01-05 00:01") }, { id: "m", author: "bo", at: utc("2026-01-04 23:59") },
    { id: "n", author: null, at: utc("2026-01-05 10:00") }, { id: "n", author: "cy", at: utc("2026-01-05 10:00") },
    { id: "n", author: "ari", at: utc("2026-01-05 10:00") },
  ];
  const result = (messages: typeof copies) => run({ ...chat([]), messages }, "2026-01-05", "2026-01-05");
  assert.deepEqual(result(copies), result([...copies].reverse()));
  assert.equal(who(result(copies), "ari").messages, 1);
  assert.equal(result(copies).quality.duplicateMessages, 2);
});

test("readers must list everyone once and give valid times", () => {
  const bad = (change: Partial<Dataset>) => assert.throws(
    () => run({ ...chat([["ari", "2026-01-05 08:00"]]), ...change }, "2026-01-05", "2026-01-05"), RangeError);
  bad({ people: [] });
  bad({ people: [{ id: "ari", name: "A" }, { id: "ari", name: "B" }] });
  bad({ reactions: [react("m0", "stranger", "2026-01-05 09:00")] });
  bad({ reactions: [react("m0", "bo", "2026-01-05 09:00"), { ...react("m0", "bo", "2026-01-05 09:00"), at: NaN }] });
  assert.throws(() => run(chat([]), "2026-01-05", "2026-01-05", { timeZone: "Not/A_Zone" }), RangeError);
  assert.throws(() => run(chat([]), "2026-01-05", "2026-01-05", { quietHours: Infinity }), RangeError);
});

test("a highlight shared by the whole group is dropped", () => {
  const all = chat([["ari", "2026-01-05 08:00"], ["bo", "2026-01-05 08:01"], ["cy", "2026-01-05 08:02"]]);
  assert.deepEqual(highlights(run(all, "2026-01-05", "2026-01-05")), []);
});

test("custom weights: only relative size matters, missing data is left out, nonsense is refused", () => {
  const people = [{ id: "a", name: "" }, { id: "b", name: "" }], at = (hour: number) => Date.UTC(2026, 2, 2, hour);
  const messages = [0, 1, 2, 3].map((n) => ({ id: `m${n}`, author: n < 3 ? "a" : "b", at: at(n) }));
  const reactions = [{ target: "m0", by: "b", at: at(4), attribution: "explicit" as const }];
  const recap = analyze({ people, rosterComplete: true, messages, reactions }, { from: "2026-03-02", to: "2026-03-02", timeZone: "UTC" });
  const none = { messages: 0, activeWeeks: 0, starts: 0, reactionsGiven: 0, reactionsReceived: 0 };
  assert.deepEqual(scoreRecap(recap, { ...none, reactionsGiven: 7 }).map((s) => [s.id, s.score]), [["b", 100], ["a", 0]]);
  const triple = Object.fromEntries(Object.entries(WEIGHTS).map(([part, n]) => [part, n * 3])) as Record<keyof typeof WEIGHTS, number>;
  assert.deepEqual(scoreRecap(recap, triple), scoreRecap(recap));
  assert.ok(scoreRecap(recap, none).every((s) => s.score === 0));
  assert.deepEqual(shares({ ...recap, reactionsAvailable: false }, { ...none, messages: 1, starts: 3, reactionsGiven: 90 }),
    { messages: 25, activeWeeks: 0, starts: 75, reactionsGiven: null, reactionsReceived: null });
  for (const bad of [-1, NaN, Infinity]) assert.throws(() => scoreRecap(recap, { ...WEIGHTS, starts: bad }), RangeError);
});
