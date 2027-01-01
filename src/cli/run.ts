import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyze, formatDay, labels, localDay, parseDay, PARTS, scoreRecap, usualWeights, WEIGHTS, type Dataset, type Recap, type Weights } from "../engine/index.ts";
import { contactNames, CONTACTS_FOLDER } from "../readers/contacts.ts";
import { MESSAGES_DB, MessagesDatabase } from "../readers/imessage.ts";
import { identifying, ME, ReaderError, type GroupChat } from "../readers/reader.ts";
import { WHATSAPP_FOLDER, WhatsAppDatabase } from "../readers/whatsapp-mac.ts";
import { caveats, count, longDay, number, period, weightsNote } from "../web/copy.ts";
import { fillPage, pack } from "../web/package.ts";

const HELP = `ChatCadence: see who keeps the group chat alive.

  chatcadence                        Answer a few questions and open a report
  chatcadence doctor                 Check that your chats can be read
  chatcadence chats                  List your group chats
  chatcadence report --chat <id>     Count one group chat

The last three read iMessage. Add --whatsapp to any of them to read WhatsApp for Mac instead.

Report options:
  --chat <id>[,<id>]     Chat number from "chats". Give two to join records of one group
  --from, --to <date>    First and last day, YYYY-MM-DD (default: the last 30 full days)
  --as-of <time>         Ignore anything after this moment, such as 2026-12-28T13:57:45-08:00
  --week-start <day>     mon, tue, wed, thu, fri, sat or sun (default: mon)
  --timezone <name>      Such as America/New_York (default: this Mac's)
  --html <file>          Save an interactive report page, where you can also make the share image
  --contacts             Look up first names in this Mac's Contacts, for this chat only. With --whatsapp,
                         names from WhatsApp fill the gaps
  --name <number>=<name> Name someone yourself, such as --name 12=Sam for Member 12. Repeatable
  --score                Add the participation score. With --html, opens on the standings image
  --weights <5 numbers>  Change what the score rewards: messages, active weeks, starts, reactions given,
                         reactions received (default: 35,30,20,10,5). Turns the score on
  --include-inferred     Also count reactions whose sender was worked out rather than recorded
  --json                 Print the counts as JSON

Everything is read-only and stays on this Mac. Message text is never shown or saved.
A saved page holds message times and any names you add, so share the image, not the page.`;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export interface Output { out: (text: string) => void; err: (text: string) => void }
class UsageError extends Error {}

type Skipped = Partial<Record<keyof typeof SKIPPED, number>>;
/** One chat app on this Mac. */
interface Source {
  app: string;
  groups(): GroupChat[];
  read(chats: number[], before: number): { dataset: Dataset; skipped: Skipped; notes: string[] };
  /** Names the app itself knows. */
  names(people: string[]): Map<string, { first: string; last: string }>;
  close(): void;
}

/** Database errors can quote the value they stopped at, so they are replaced with one that does not. */
export function guarded(source: Source): Source {
  const safely = <T>(work: () => T): T => {
    try {
      return work();
    } catch (error) {
      if (error instanceof ReaderError || error instanceof UsageError) throw error;
      throw new ReaderError("unfamiliar", `The ${source.app} database holds something this version cannot read.`);
    }
  };
  return {
    ...source, groups: () => safely(() => source.groups()), names: (people) => safely(() => source.names(people)),
    read: (chats, before) => safely(() => source.read(chats, before)),
  };
}

export function openMessages(path: string = MESSAGES_DB): Source {
  const db = new MessagesDatabase(path);
  return {
    app: "Messages", groups: () => db.groups(), close: () => db.close(), names: () => new Map(),
    read: (chats, before) => ({ ...db.read(chats, before), notes: [] }),
  };
}

export function openWhatsApp(folder: string = WHATSAPP_FOLDER): Source {
  const db = new WhatsAppDatabase(folder);
  return {
    app: "WhatsApp", groups: () => db.groups(), close: () => db.close(), names: (people) => db.names(people),
    read: ([chat, ...more], before) => {
      if (more.length) throw new UsageError("With --whatsapp, give one chat.");
      const { dataset, skipped, unfamiliarKinds } = db.read(chat!, before);
      const notes = ["WhatsApp for Mac does not always keep your own reactions, so yours may be too low."];
      if (!db.knowsOwner) notes.push("WhatsApp did not say which member is you, so you may be listed twice.");
      if (skipped.unfamiliar) {
        notes.push(`${count(skipped.unfamiliar, "entry", "entries")} of a kind this version does not know ` +
          `${skipped.unfamiliar === 1 ? "was" : "were"} not counted (kind ${unfamiliarKinds.join(", ")}).`);
      }
      return { dataset, skipped, notes };
    },
  };
}

export function run(args: string[], { out, err }: Output): number {
  try {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true, options: {
        chat: { type: "string" }, from: { type: "string" }, to: { type: "string" }, "as-of": { type: "string" },
        "week-start": { type: "string", default: "mon" }, timezone: { type: "string" }, db: { type: "string" },
        whatsapp: { type: "boolean" }, "include-inferred": { type: "boolean" },
        html: { type: "string" }, contacts: { type: "boolean" }, "contacts-folder": { type: "string" },
        name: { type: "string", multiple: true }, score: { type: "boolean" }, weights: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
      },
    });
    const command = positionals[0];
    if (values.help || !command) { out(HELP); return command || values.help ? 0 : 1; }
    if (positionals.length > 1 || !["doctor", "chats", "report"].includes(command)) {
      throw new UsageError(`Unknown command: ${positionals.join(" ")}`);
    }
    const db = guarded(values.whatsapp ? openWhatsApp(values.db) : openMessages(values.db));
    try {
      const timeZone = values.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      const day = (at: number) => formatDay(localDay(at, timeZone));
      const groups = db.groups();
      if (command === "doctor") {
        out(`${db.app} can be read. ${count(groups.length, "group chat")} found.`);
        const oldest = groups.reduce((least, g) => Math.min(least, g.firstAt), Infinity);
        if (groups.length) out(`The oldest group message on this Mac is from ${longDay(day(oldest))}.`);
        return 0;
      }
      if (command === "chats") {
        out(table([["ID", "Name", "People", "Messages", "Latest"], ...groups.map((g) => [
          String(g.id), clean(g.name) || "(no name)", number(g.members), number(g.messages), day(g.lastAt),
        ])], [1]));
        const linked = groups.filter((g) => g.twins.length && g.id < Math.min(...g.twins));
        for (const g of linked) {
          out(`\n${clean(g.name) || "(no name)"} has ${g.twins.length + 1} records with the same people. ` +
            `To join them: --chat ${[g.id, ...g.twins].join(",")}`);
        }
        return 0;
      }

      const ids = (values.chat ?? "").split(",").map((id) => Number(id.trim() || NaN));
      const chosen = [...new Set(ids)].map((id) => groups.find((g) => g.id === id));
      if (chosen.some((g) => !g)) throw new UsageError('Give a group chat ID from "chats", such as --chat 12.');
      const weekStart = DAYS.findIndex((name) => [name, name.slice(0, 3)].includes(values["week-start"].toLowerCase()));
      if (weekStart < 0) throw new UsageError("--week-start must be a day, such as mon.");
      const asOf = values["as-of"] === undefined ? Date.now() : Date.parse(values["as-of"]);
      if (Number.isNaN(asOf)) throw new UsageError("--as-of must be a time, such as 2026-12-28T13:57:45-08:00.");

      const weights = values.weights === undefined ? { ...WEIGHTS } : parseWeights(values.weights);
      const score = Boolean(values.score || values.weights !== undefined);

      const yesterday = localDay(asOf, timeZone) - 1;
      // Today is only half over, so it is left out unless the period starts today.
      const to = values.to ?? formatDay(Math.max(yesterday, values.from ? Math.min(parseDay(values.from), yesterday + 1) : yesterday));
      const from = values.from ?? formatDay(parseDay(to) - 29);
      const missed = chosen.flatMap((g) => g!.twins).filter((id) => !ids.includes(id));
      if (missed.length) {
        err(`Note: this group has another record with the same people. To join them: --chat ${[...new Set([...ids, ...missed])].join(",")}`);
      }
      if (values.html === "") throw new UsageError("--html needs a file name, such as --html report.html.");
      if (values.html && values.json) throw new UsageError("Use --html or --json, not both.");
      const file = values.html === undefined ? null : resolve(values.html);
      if (file && existsSync(file)) throw new UsageError(`${file} already exists. Choose another name or delete it first.`);
      const { dataset, skipped, notes } = db.read([...new Set(ids)], asOf);
      const newest = dataset.messages.reduce((most, m) => Math.max(most, m.at), -Infinity);
      // The app only has what it has synced, so a report can be hours behind the phone.
      if (values["as-of"] === undefined && newest > -Infinity && day(newest) <= to) {
        const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone });
        notes.push(`Newest message: ${when.format(newest)}. If that looks old, open ${db.app} and let it sync, then try again.`);
      }
      if (values.contacts) {
        const known = lookUp(dataset.people.map((p) => p.id), values["contacts-folder"] ?? CONTACTS_FOLDER);
        // A contact can be saved under a phone number or an email.
        for (const [id, name] of known) if (identifying(name)) known.delete(id);
        fillGaps(known, db.names(dataset.people.map((p) => p.id).filter((id) => id !== ME && !known.has(id))));
        for (const p of dataset.people) p.name = known.get(p.id) ?? p.name;
      }
      for (const entry of values.name ?? []) {
        const [, position, name] = /^(\d+)=(.+)$/.exec(entry) ?? [];
        const named = dataset.people[Number(position) - 1];
        if (!named || !name?.trim()) throw new UsageError(`--name must look like 12=Sam, with a number from 1 to ${dataset.people.length}.`);
        named.name = name.trim();
      }
      for (const p of dataset.people) p.name = clean(p.name);
      const includeInferred = Boolean(values["include-inferred"]);
      const recap = analyze(dataset, { from, to, timeZone, weekStart, includeInferred });
      const names = labels(dataset.people, true), counted = { recap, names, skipped, notes, weights: score ? weights : null };
      if (file) {
        const firstAt = dataset.messages.reduce((least, m) => Math.min(least, m.at), asOf);
        const firstDay = [day(firstAt), from].sort()[0]!, lastDay = [day(asOf), to].sort()[1]!;
        const view = { from, to, firstDay, lastDay, timeZone, weekStart, score, weights, includeInferred,
          // Asking for names is choosing to see them.
          showNames: Boolean(values.contacts || values.name) };
        const page = fillPage(template(), pack(dataset, view));
        // Private to this account, and never over an existing file.
        try {
          writeFileSync(file, page, { mode: 0o600, flag: "wx" });
        } catch (error) {
          throw new UsageError(`${file} could not be saved (${(error as NodeJS.ErrnoException).code}). Check that the folder exists and you can write to it.`);
        }
        const unnamed = dataset.people.flatMap((p, i) => (p.name ? [] : [`Member ${i + 1}`]));
        out(`${period(from, to)}: ${count(recap.totals.messages, "message")}, ${count(recap.totals.reactions ?? 0, "reaction")}.`);
        out(`Saved ${file}`);
        const { inferredReactions } = recap.quality;
        if (inferredReactions && !includeInferred) {
          out(`${count(inferredReactions, "reaction")} without a recorded sender not counted. To count them, tick "Include inferred reactions" on the page.`);
        }
        if (unnamed.length) out(`No name for ${unnamed.join(", ")}. Add one on the page, or with --name ${unnamed[0]!.slice(7)}=Sam.`);
        for (const note of notes) out(note);
        return 0;
      }
      out(values.json ? JSON.stringify(asJson(counted), null, 2) : asText(counted));
      return 0;
    } finally {
      db.close();
    }
  } catch (error) {
    explain(error, err);
    return 1;
  }
}

/** Says what went wrong and what to do about it. `terminal` is the app this runs in, when known. */
export function explain(error: unknown, err: Output["err"], terminal?: string): void {
  if (error instanceof ReaderError) {
    err(error.message);
    if (error.problem === "denied") {
      err(`Open System Settings, then Privacy & Security, then Full Disk Access, and turn on ${terminal ?? "the app you run this from, such as Terminal"}. ` +
        "Quit and reopen it, then try again. You can turn it off afterwards.");
    }
  } else if (error instanceof UsageError || error instanceof RangeError ||
    String((error as NodeJS.ErrnoException).code).startsWith("ERR_PARSE_ARGS")) {
    err(`${(error as Error).message}\nAdd --help to see the options.`);
  } else throw error;
}

function parseWeights(text: string): Weights {
  const values = text.split(",").map((each) => (each.trim() ? Number(each) : NaN));
  if (values.length !== PARTS.length || values.some((n) => !(n >= 0 && n <= 100)) || !values.some((n) => n > 0)) {
    throw new UsageError("--weights needs 5 numbers from 0 to 100, not all 0, such as 35,30,20,10,5.");
  }
  return Object.fromEntries(PARTS.map((part, i) => [part, values[i]])) as Weights;
}

/** First names from Contacts, and the Mac account's own first name for you. */
export function lookUp(ids: string[], folder: string): Map<string, string> {
  let own = "", found: Map<string, string>;
  try {
    own = execFileSync("/usr/bin/id", ["-F"], { encoding: "utf8" }).trim().split(/\s+/)[0]!;
  } catch { /* Not a Mac, or no name set: stay "You". */ }
  try {
    found = contactNames(ids.filter((id) => id !== ME), folder, own);
  } catch {
    throw new UsageError("Contacts could not be read. Check Full Disk Access, or leave out --contacts.");
  }
  if (own) found.set(ME, own);
  return found;
}

/** Adds names from the app, telling two people with the same first name apart where it can. */
function fillGaps(known: Map<string, string>, more: Map<string, { first: string; last: string }>): void {
  const firsts = [...known.values(), ...[...more.values()].map((name) => name.first)].map((name) => name.toLowerCase());
  for (const [id, { first, last }] of more) {
    const clash = firsts.filter((name) => name === first.toLowerCase()).length > 1;
    known.set(id, clash && last ? `${first} ${[...last][0]}.` : first);
  }
}

interface Counted {
  recap: Recap; names: Map<string, string>; skipped: Skipped; notes: string[]; weights: Weights | null;
}

function template(): string {
  // Beside the built command, or in dist when run from the source.
  for (const place of ["./report.html", "../../dist/report.html"]) {
    const page = new URL(place, import.meta.url);
    if (existsSync(page)) return readFileSync(page, "utf8");
  }
  throw new UsageError('The report page has not been built yet. Run "npm run build" first.');
}

function asText({ recap, names, skipped, notes, weights }: Counted): string {
  const { totals, options } = recap;
  const people = [...recap.people].sort((a, b) => b.messages - a.messages);
  const lines = [
    `${period(options.from, options.to)}: ${count(totals.messages, "message")}, ${count(totals.reactions ?? 0, "reaction")}, ` +
      count(totals.starts, "conversation start"),
    "",
    table([["Person", "Messages", "Turns", "Weeks", "Days", "Starts", "Answered", "Given", "Received"],
      ...people.map((p) => [names.get(p.id)!, ...[
        p.messages, p.turns, p.activeWeeks, p.activeDays, p.starts, p.answeredStarts, p.reactionsGiven!, p.reactionsReceived!,
      ].map(number)])], [0]),
  ];
  if (weights) {
    lines.push("", table([["Person", "Score"], ...scoreRecap(recap, weights).map((s) => [names.get(s.id)!, s.score.toFixed(1)])], [0]));
    if (!usualWeights(weights)) lines.push(weightsNote(recap, weights));
  }
  const left = Object.entries(SKIPPED).filter(([key]) => skipped[key as keyof Skipped])
    .map(([key, [one, many]]) => count(skipped[key as keyof Skipped]!, one!, many));
  const { selfReactions, unknownTarget, targetOutsidePeriod } = recap.quality;
  lines.push("", "Based on history available on this device.", ...caveats(recap), ...notes);
  if (left.length) lines.push(`Not messages, across all history read: ${left.join(", ")}.`);
  const reactions = [
    selfReactions && `${number(selfReactions)} to the person's own message`,
    unknownTarget && `${number(unknownTarget)} to a message not found here`,
    targetOutsidePeriod && `${number(targetOutsidePeriod)} to a message outside the period`,
  ].filter(Boolean);
  if (reactions.length) lines.push(`Reactions not counted: ${reactions.join(", ")}.`);
  return lines.join("\n");
}

const SKIPPED = {
  system: ["system notice", "system notices"], failed: ["failed message", "failed messages"],
  scheduled: ["scheduled message", "scheduled messages"],
  unsent: ["unsent message", "unsent messages"], empty: ["empty entry", "empty entries"],
  pollVotes: ["poll vote or update", "poll votes or updates"],
  linkPreviews: ["duplicate link preview", "duplicate link previews"],
  stickers: ["sticker placed on a message", "stickers placed on messages"],
  calls: ["call", "calls"], deleted: ["deleted message", "deleted messages"],
  unfamiliar: ["unfamiliar entry", "unfamiliar entries"],
  unreadableReactions: ["reaction that could not be read", "reactions that could not be read"],
} satisfies Record<string, [string, string]>;

/** Phone numbers and emails are used as ids while counting, so they are swapped for labels here. */
function asJson({ recap, names, skipped, notes, weights }: Counted): object {
  const relabel = <T extends { id: string }>({ id, ...rest }: T) => ({ name: names.get(id)!, ...rest });
  return {
    ...recap, people: recap.people.map(relabel),
    ...(weights ? { weights, scores: scoreRecap(recap, weights).map(relabel) } : {}), skipped, notes,
  };
}

/** Chat names come from other people, so strip anything that could control the terminal. */
export const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

export function table(rows: string[][], leftAligned: number[]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  return rows.map((row) => row.map((cell, i) =>
    leftAligned.includes(i) ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!)).join("  ").trimEnd()).join("\n");
}
