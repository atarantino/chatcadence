import { closeSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { settleReactions, type Dataset, type Message, type Reaction, type ReactionEvent } from "../engine/index.ts";
import { whollyUnsent } from "./unsent.ts";

export const MESSAGES_DB = join(homedir(), "Library/Messages/chat.db");
export const ME = "me";

export type Problem = "missing" | "denied" | "busy" | "unfamiliar";
export class ReaderError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem, message: string) {
    super(message);
    this.problem = problem;
  }
}

export interface GroupChat {
  id: number;
  name: string;
  /** Includes the owner of this Mac. */
  members: number;
  messages: number;
  firstAt: number;
  lastAt: number;
  /** Other records with the same name and exactly the same members. */
  twins: number[];
}

/** Rows that are not messages, by reason. */
export interface Skipped {
  system: number; failed: number; scheduled: number; unsent: number; empty: number;
  pollVotes: number; linkPreviews: number; stickers: number;
}

const REQUIRED = {
  message: ["guid", "date", "is_from_me", "handle_id", "text", "associated_message_type", "associated_message_guid"],
  chat: ["display_name"],
  handle: ["id"],
  chat_message_join: ["chat_id", "message_id"],
  chat_handle_join: ["chat_id", "handle_id"],
};
/** Dates are nanoseconds since 2001, or seconds in very old rows. */
const EPOCH_2001 = 978_307_200_000;
const time = (column: string) =>
  `(CASE WHEN abs(${column}) < 100000000000 THEN ${column} * 1000 ELSE ${column} / 1000000 END + ${EPOCH_2001})`;
const LINK_PREVIEW = "com.apple.messages.URLBalloonProvider";
const PREVIEW_WINDOW = 5_000;
/** `chat.style` for a group, whoever is still in it. */
const GROUP = 43;

export class MessagesDatabase {
  private readonly db: DatabaseSync;
  private readonly columns = new Map<string, Set<string>>();

  /** Opens the database read-only. The caller must `close` it. */
  constructor(path: string = MESSAGES_DB) {
    try {
      closeSync(openSync(path, "r"));
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "EPERM" || code === "EACCES") throw new ReaderError("denied", "macOS did not allow access to Messages.");
      throw new ReaderError("missing", "No Messages database was found.");
    }
    try {
      this.db = new DatabaseSync(path, { readOnly: true, timeout: 5_000 });
    } catch {
      throw new ReaderError("denied", "The Messages database could not be opened.");
    }
    try {
      this.db.exec("PRAGMA query_only = ON");
      for (const [table, needed] of Object.entries(REQUIRED)) {
        const found = new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row["name"])));
        const lacking = needed.filter((column) => !found.has(column));
        if (lacking.length) throw new ReaderError("unfamiliar", `This Messages database has no ${table}.${lacking[0]}.`);
        this.columns.set(table, found);
      }
    } catch (error) {
      this.db.close();
      if (error instanceof ReaderError) throw error;
      const code = (error as { errcode?: number }).errcode ?? 0;
      if ((code & 255) === 5) throw new ReaderError("busy", "Messages is busy. Try again in a moment.");
      if ((code & 255) === 14) throw new ReaderError("denied", "The Messages database could not be opened.");
      throw new ReaderError("unfamiliar", "This file is not a readable Messages database.");
    }
  }

  close(): void {
    this.db.close();
  }

  /** Group chats with any history, most recent first. */
  groups(): GroupChat[] {
    const rows = this.db.prepare(`
      SELECT c.ROWID AS id, trim(coalesce(c.display_name, '')) AS name,
             sum(coalesce(m.associated_message_type, 0) < 1000 AND ${this.column("item_type", "0")} = 0) AS messages,
             ${this.columns.get("chat")!.has("style") ? "c.style" : "NULL"} AS style,
             min(${time("m.date")}) AS firstAt, max(${time("m.date")}) AS lastAt
      FROM chat c JOIN chat_message_join j ON j.chat_id = c.ROWID JOIN message m ON m.ROWID = j.message_id
      WHERE m.date > 0 GROUP BY c.ROWID ORDER BY lastAt DESC, id DESC`).all();
    const members = new Map<number, string[]>();
    for (const row of this.db.prepare(`
      SELECT j.chat_id AS chat, h.id AS handle FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id`).all()) {
      const chat = Number(row["chat"]);
      members.set(chat, [...(members.get(chat) ?? []), person(String(row["handle"]))]);
    }
    const chats = rows.map((row) => {
      const id = Number(row["id"]), others = [...new Set(members.get(id))].sort();
      return {
        id, name: String(row["name"]), members: others.length + 1, messages: Number(row["messages"]),
        firstAt: Number(row["firstAt"]), lastAt: Number(row["lastAt"]), key: JSON.stringify([row["name"], others]),
        group: Number(row["style"]) === GROUP || others.length > 1,
      };
    }).filter((chat) => chat.group);
    return chats.map(({ key, group: _, ...chat }) => ({
      ...chat, twins: chats.filter((other) => other.key === key && other.id !== chat.id).map((other) => other.id),
    }));
  }

  /**
   * Reads one conversation. Give several ids only when they are records of the same group.
   * Message text is tested inside SQLite and never returned.
   */
  read(chatIds: number[], before: number = Date.now()): { dataset: Dataset; skipped: Skipped } {
    const holes = chatIds.map(() => "?").join(", ");
    const has = (column: string) => this.columns.get("message")!.has(column);
    const link = ["text", ...(has("attributedBody") ? ["attributedBody"] : [])]
      .flatMap((column) => ["http", "Http", "HTTP"].map((scheme) =>
        `instr(CAST(coalesce(m.${column}, '') AS BLOB), CAST('${scheme}' AS BLOB)) > 0`)).join(" OR ");
    // Links typed without "http" are found by looking for the preview's own text in the message.
    const quotes = this.db.prepare(`
      SELECT instr(lower(coalesce(m.text, '')), p.link) > 0
             OR instr(lower(CAST(${has("attributedBody") ? "coalesce(m.attributedBody, '')" : "''"} AS TEXT)), p.link) > 0 AS found
      FROM message m, (SELECT lower(trim(coalesce(text, ''), ' /')) AS link FROM message WHERE ROWID = ?) p
      WHERE m.ROWID = ? AND p.link <> ''`);
    // Attachments and app messages leave a placeholder or no text at all, so check those too.
    const content = [
      "length(coalesce(m.text, '')) > 0",
      ...(has("attributedBody") ? ["length(coalesce(m.attributedBody, '')) > 0"] : []),
      ...(has("cache_has_attachments") ? ["coalesce(m.cache_has_attachments, 0) <> 0"] : []),
      ...(has("balloon_bundle_id") ? ["coalesce(m.balloon_bundle_id, '') <> ''"] : []),
    ].join(" OR ");
    const summary = has("message_summary_info") && has("date_edited")
      ? "CASE WHEN m.date_edited > 0 THEN m.message_summary_info END" : "NULL";
    const rows = this.db.prepare(`
      SELECT j.chat_id AS chat, m.ROWID AS row, upper(coalesce(m.guid, 'row-' || m.ROWID)) AS guid,
             ${time("m.date")} AS at, m.is_from_me AS mine, h.id AS handle,
             coalesce(m.associated_message_type, 0) AS type, m.associated_message_guid AS target,
             ${this.column("associated_message_emoji", "NULL")} AS emoji,
             ${this.column("balloon_bundle_id", "NULL")} AS balloon,
             (${this.column("item_type", "0")} <> 0 OR ${this.column("is_system_message", "0")} <> 0
               OR ${this.column("is_service_message", "0")} <> 0) AS system,
             (m.is_from_me <> 0 AND ${this.column("error", "0")} <> 0 AND ${this.column("is_sent", "0")} = 0) AS failed,
             (m.is_from_me <> 0 AND ${this.column("schedule_type", "0")} <> 0 AND ${this.column("is_sent", "0")} = 0) AS scheduled,
             ${this.column("date_retracted", "0")} > 0 AS retracted, ${summary} AS summary,
             (${content}) AS content, (${link}) AS link
      FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id LEFT JOIN handle h ON h.ROWID = m.handle_id
      WHERE j.chat_id IN (${holes}) AND m.date > 0 AND ${time("m.date")} < ?
      ORDER BY m.ROWID, j.chat_id`).all(...chatIds, before);

    const skipped: Skipped = { system: 0, failed: 0, scheduled: 0, unsent: 0, empty: 0, pollVotes: 0, linkPreviews: 0, stickers: 0 };
    const messages: Message[] = [], unknown: Reaction[] = [], events: ReactionEvent[] = [];
    const previewOf = new Map<string, string>(), seen = new Set<number>();
    /** Each person's last message in each chat, which their next link preview may belong to. */
    const latest = new Map<string, { row: number; guid: string; at: number; link: boolean; plain: boolean }>();

    for (const row of rows) {
      if (seen.has(Number(row["row"]))) continue; // One message can belong to both records.
      seen.add(Number(row["row"]));
      const type = Number(row["type"]), at = Number(row["at"]), guid = String(row["guid"]), chat = Number(row["chat"]);
      const author = row["mine"] ? ME : row["handle"] === null ? null : person(String(row["handle"]));
      if (row["failed"]) { skipped.failed++; continue; }
      if (row["scheduled"]) { skipped.scheduled++; continue; }

      if (type >= 2000 && type < 4000) {
        const { target, part } = targetOf(String(row["target"] ?? ""));
        const add = type < 3000;
        if (author === null) {
          if (add) unknown.push({ target, part, by: null, at, attribution: "explicit" });
          continue;
        }
        events.push({ target, part, by: author, at, kind: `${type % 1000}:${row["emoji"] ?? ""}`, action: add ? "add" : "remove" });
        continue;
      }
      if (type >= 4000) { skipped.pollVotes++; continue; }
      if (type >= 1000) { skipped.stickers++; continue; }
      if (row["system"]) { skipped.system++; continue; }
      const info = row["summary"];
      if (row["retracted"] || (info instanceof Uint8Array && whollyUnsent(info))) { skipped.unsent++; continue; }
      if (!row["content"]) { skipped.empty++; continue; }

      const turn = JSON.stringify([chat, author]), previous = latest.get(turn);
      if (row["balloon"] === LINK_PREVIEW && previous?.plain && at >= previous.at && at - previous.at <= PREVIEW_WINDOW &&
        (previous.link || quotes.get(Number(row["row"]), previous.row)?.["found"])) {
        previewOf.set(guid, previous.guid);
        skipped.linkPreviews++;
        continue;
      }
      latest.set(turn, { row: Number(row["row"]), guid, at, link: Boolean(row["link"]), plain: !row["balloon"] });
      messages.push({ id: guid, author, at });
    }

    // Reacting to a link's preview is reacting to the message that carried the link.
    const settle = <T extends { target: string; part?: number }>(reaction: T): T => {
      const owner = previewOf.get(reaction.target);
      return owner ? { ...reaction, target: owner, part: 0 } : reaction;
    };
    const reactions = [...settleReactions(events.map(settle)), ...unknown.map(settle)];

    const roster = this.db.prepare(`
      SELECT h.id AS handle FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id
      WHERE j.chat_id IN (${holes}) ORDER BY h.ROWID`).all(...chatIds).map((row) => person(String(row["handle"])));
    const active = [...messages.map((m) => m.author), ...reactions.map((r) => r.by)].filter((id) => id !== null);
    const people = [...new Set([ME, ...roster, ...active.sort()])]
      .map((id) => ({ id, name: id === ME ? "You" : "" }));
    return { dataset: { people, rosterComplete: true, messages, reactions }, skipped };
  }

  private column(name: string, otherwise: string): string {
    return this.columns.get("message")!.has(name) ? `coalesce(m.${name}, ${otherwise})` : otherwise;
  }
}

/** Matches one phone number or email however it was written. */
function person(handle: string): string {
  const text = handle.trim().toLowerCase();
  if (text.includes("@")) return text;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 10) return text;
  // Always with a country code, so +45 12 34 56 78 is not taken for a US number. Without one, 10 digits are US or Canada.
  return digits.length === 10 && !text.startsWith("+") ? `1${digits}` : digits;
}

/** `p:1/GUID` is the second part of a message, and `bp:GUID` its app or link bubble. */
function targetOf(reference: string): { target: string; part: number } {
  const match = /^(?:p:(\d+)\/|bp:)?(.*)$/s.exec(reference)!;
  return { target: match[2]!.toUpperCase(), part: Number(match[1] ?? 0) };
}
