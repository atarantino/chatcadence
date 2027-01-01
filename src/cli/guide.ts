import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatDay, localDay, parseDay } from "../engine/index.ts";
import { CONTACTS_FOLDER } from "../readers/contacts.ts";
import { ME, ReaderError, identifying, type GroupChat } from "../readers/reader.ts";
import { number, period } from "../web/copy.ts";
import { clean, explain, guarded, lookUp, openMessages, openWhatsApp, run, table, type Output } from "./run.ts";

/** How people start ChatCadence without downloading it first. */
export const COMMAND = "npx github:atarantino/chatcadence";
const WEB_PAGE = "https://atarantino.github.io/chatcadence/";
const SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
const SHOWN = 15;

/** The person ended the input, such as with Control-C. */
export class Stopped extends Error {}

export interface Guide extends Output {
  /** Asks one question. Throws `Stopped` when there will be no answer. */
  ask(question: string): Promise<string>;
  /** Opens a file or a settings page on this Mac. */
  open(target: string): void;
  platform?: string;
  terminal?: string;
  now?: number;
  timeZone?: string;
  /** Where the report is saved. */
  folder?: string;
  messages?: string;
  whatsapp?: string;
  contacts?: string;
}

/** Asks what to count, then makes the same report as the `report` command and opens it. */
export async function guide(options: Guide): Promise<number> {
  const { ask, out, err, open, platform = process.platform, now = Date.now() } = options;
  const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = (at: number) => formatDay(localDay(at, timeZone));
  const yes = async (question: string, usual: boolean): Promise<boolean> => {
    for (;;) {
      const answer = (await ask(`${question} [${usual ? "Y/n" : "y/N"}] `)).trim().toLowerCase();
      if (!answer) return usual;
      if (["y", "yes"].includes(answer)) return true;
      if (["n", "no"].includes(answer)) return false;
      out("Type y or n.");
    }
  };
  const pick = async (title: string, choices: string[]): Promise<number> => {
    out(`\n${title}`);
    choices.forEach((choice, i) => out(`  ${i + 1}. ${choice}`));
    for (;;) {
      const answer = (await ask("Number [1]: ")).trim() || "1";
      if (/^\d+$/.test(answer) && Number(answer) >= 1 && Number(answer) <= choices.length) return Number(answer) - 1;
      out(`Type a number from 1 to ${choices.length}.`);
    }
  };

  out("ChatCadence: see who keeps the group chat alive.");
  if (platform !== "darwin") {
    err(`Reading chats from an app needs a Mac. To use a WhatsApp export on any computer or phone, open ${WEB_PAGE}`);
    return 1;
  }
  out("Everything is read-only and stays on this Mac. Press Control-C to stop.");

  const whatsapp = await pick("Which app is the group chat in?", ["Messages (iMessage)", "WhatsApp for Mac"]) === 1;
  let groups: GroupChat[];
  try {
    const source = guarded(whatsapp ? openWhatsApp(options.whatsapp) : openMessages(options.messages));
    // Closed before the next question, so nothing stays open while waiting for an answer.
    try { groups = source.groups(); } finally { source.close(); }
  } catch (error) {
    explain(error, err, options.terminal);
    if (error instanceof ReaderError && error.problem === "denied" && await yes("\nOpen that settings page now?", true)) open(SETTINGS);
    return 1;
  }
  // Records of one group are shown once, and counted together.
  groups = groups.flatMap((group, i) => {
    const records = [group, ...groups.filter((other) => group.twins.includes(other.id))];
    if (groups.findIndex((other) => records.includes(other)) < i) return [];
    return [{
      ...group, messages: records.reduce((sum, r) => sum + r.messages, 0),
      firstAt: Math.min(...records.map((r) => r.firstAt)), lastAt: Math.max(...records.map((r) => r.lastAt)),
    }];
  });
  if (!groups.length) {
    err(`No group chats were found in ${whatsapp ? "WhatsApp" : "Messages"} on this Mac.`);
    return 1;
  }

  let contacts = await yes(`\nShow first names, from ${whatsapp ? "Contacts and WhatsApp" : "Contacts"} on this Mac?`, true);
  let known = new Map<string, string>();
  if (contacts) {
    try {
      const unnamed = groups.filter((g) => !clean(g.name)).flatMap((g) => g.others ?? []);
      known = lookUp([...new Set(unnamed)], options.contacts ?? CONTACTS_FOLDER);
    } catch {
      contacts = false;
      out("Contacts could not be read, so people will be numbered instead. You can name them on the page.");
    }
  }
  const label = (group: GroupChat): string => {
    const own = clean(group.name);
    if (own) return own;
    const names = (group.others ?? []).flatMap((id) => {
      const name = id === ME ? "" : clean(known.get(id) ?? "");
      return name && !identifying(name) ? [name] : [];
    }).slice(0, 3);
    const rest = group.members - 1 - names.length;
    return names.length ? `${names.join(", ")}${rest > 0 ? ` and ${number(rest)} more` : ""}` : "(no name)";
  };

  const chat = await chooseChat(groups.map((group) => ({ group, label: label(group) })));
  const together = [chat.id, ...chat.twins];

  const yesterday = localDay(now, timeZone) - 1;
  let from: string, to = formatDay(yesterday);
  const range = await pick("Which days?", ["Last 30 days", "Last 90 days", "Everything on this Mac", "Choose the dates"]);
  if (range === 3) {
    from = await chooseDay("First day, such as 2026-09-08: ", (at) => at > yesterday + 1 ? "That day is in the future." : "");
    to = await chooseDay(`Last day [${from > to ? from : to}]: `,
      (at) => at < parseDay(from) ? "That is before the first day." : at > yesterday + 1 ? "That day is in the future." : "", from > to ? from : to);
  } else if (range === 2) {
    from = day(chat.firstAt);
    if (from > to) to = from;
  } else from = formatDay(yesterday - (range === 1 ? 89 : 29));

  const score = await yes("\nAdd a score out of 100 for each person? It is just for fun.", false);

  const args = ["report", ...(whatsapp ? ["--whatsapp"] : []), "--chat", together.join(","), "--from", from, "--to", to,
    ...(contacts ? ["--contacts"] : []), ...(score ? ["--score"] : [])];
  const file = freeName(options.folder ?? downloads(), `chatcadence-${from}-to-${to}`);
  const places = [
    ...(options.messages && !whatsapp ? ["--db", options.messages] : []), ...(options.whatsapp && whatsapp ? ["--db", options.whatsapp] : []),
    ...(options.contacts && contacts ? ["--contacts-folder", options.contacts] : []), ...(options.timeZone ? ["--timezone", timeZone] : []),
  ];
  out(`\nCounting ${period(from, to)}...`);
  const code = run([...args, "--html", file, ...places], { out, err });
  if (code) return code;
  open(file);
  out("\nThe report should now be open in your browser. Make the image to share there, and share that, not the report file.");
  out(`To make this report again:\n  ${COMMAND} ${args.join(" ")} --html report.html`);
  return 0;

  async function chooseChat(all: { group: GroupChat; label: string }[]): Promise<GroupChat> {
    let listed = all;
    for (;;) {
      const shown = listed.slice(0, SHOWN);
      out(`\n${table([["", "Group", "People", "Messages", "Latest"], ...shown.map(({ group, label }, i) => [
        `${i + 1}.`, label.length > 40 ? `${[...label].slice(0, 39).join("")}…` : label, number(group.members), number(group.messages), day(group.lastAt),
      ])], [1])}`);
      if (listed.length > SHOWN) out(`${number(listed.length - SHOWN)} more not shown.`);
      for (;;) {
        const answer = (await ask(`Number${all.length > SHOWN ? ", or part of the group's name" : ""}: `)).trim();
        if (/^\d+$/.test(answer) && shown[Number(answer) - 1]) return shown[Number(answer) - 1]!.group;
        const matches = answer ? all.filter((each) => each.label.toLowerCase().includes(answer.toLowerCase())) : [];
        if (matches.length) { listed = matches; break; }
        out(answer && !/^\d+$/.test(answer) ? "No group matches that." : `Type a number from 1 to ${shown.length}.`);
      }
    }
  }

  async function chooseDay(question: string, problem: (day: number) => string, usual = ""): Promise<string> {
    for (;;) {
      const answer = (await ask(question)).trim() || usual;
      try {
        const at = parseDay(answer), wrong = problem(at);
        if (!wrong) return formatDay(at);
        out(wrong);
      } catch {
        out("Type a date as year-month-day, such as 2026-09-08.");
      }
    }
  }
}

/** Downloads, because Documents and Desktop are often copied to iCloud. */
function downloads(): string {
  const folder = join(homedir(), "Downloads");
  return existsSync(folder) ? folder : homedir();
}

function freeName(folder: string, name: string): string {
  for (let i = 1; ; i++) {
    const path = join(folder, `${name}${i > 1 ? `-${i}` : ""}.html`);
    if (!existsSync(path)) return path;
  }
}
