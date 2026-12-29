import { chmodSync, closeSync, constants, copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Dataset, Message, Reaction } from "../engine/index.ts";
import { PropertyList } from "./plist.ts";
import { ME, ReaderError, type GroupChat } from "./reader.ts";
import { storedReactions } from "./whatsapp-reactions.ts";

export const WHATSAPP_FOLDER = join(homedir(), "Library/Group Containers/group.net.whatsapp.WhatsApp.shared");

/** Rows and reactions that are not counted, by reason. */
export interface Skipped {
  system: number; calls: number; deleted: number; empty: number; unfamiliar: number; unreadableReactions: number;
}

/**
 * `ZMESSAGETYPE`: text, photo, video, audio, contact, location, link, file, GIF and sticker;
 * then view-once photo and video, poll, view-once voice message and round video.
 */
const MESSAGE = [0, 1, 2, 3, 4, 5, 7, 8, 11, 15, 38, 39, 46, 53, 54];
const SYSTEM = [6, 10, 28, 55], DELETED = 14, CALL = 59;

const REQUIRED = {
  ZWACHATSESSION: ["Z_PK", "ZCONTACTJID", "ZPARTNERNAME"],
  ZWAMESSAGE: ["Z_PK", "ZCHATSESSION", "ZMESSAGEDATE", "ZISFROMME", "ZGROUPMEMBER", "ZFROMJID", "ZTEXT", "ZMESSAGETYPE",
    "ZSTANZAID", "ZMEDIAITEM", "ZMESSAGEINFO"],
  ZWAGROUPMEMBER: ["Z_PK", "ZCHATSESSION", "ZMEMBERJID", "ZISACTIVE"],
  ZWAMESSAGEINFO: ["Z_PK", "ZRECEIPTINFO"],
};
/** Dates are seconds since 2001. WhatsApp stores the years 1 and 4001 for "no date". */
const DATED = "m.ZMESSAGEDATE > 0 AND m.ZMESSAGEDATE < 4000000000";
const time = "CAST(round((m.ZMESSAGEDATE + 978307200) * 1000) AS INTEGER)";

export class WhatsAppDatabase {
  private readonly chats: DatabaseSync;
  /** WhatsApp's copy of the address book, when it can be read. */
  private readonly book: DatabaseSync | null = null;
  /** WhatsApp's hidden account ids, with the phone number of the same person. */
  private readonly phones = new Map<string, string>();
  private readonly own = new Set<string>();

  /** Opens private copies, which are gone from the disk again before this returns. The caller must `close` it. */
  constructor(folder: string = WHATSAPP_FOLDER) {
    this.chats = openCopy(join(folder, "ChatStorage.sqlite"));
    try {
      this.book = optional(join(folder, "ContactsV2.sqlite"));
      for (const [table, needed] of Object.entries(REQUIRED)) {
        const lacking = needed.find((column) => !columns(this.chats, table).has(column));
        if (lacking) throw new ReaderError("unfamiliar", `This WhatsApp database has no ${table}.${lacking}.`);
      }
      const pairs = optional(join(folder, "LID.sqlite"));
      try {
        this.pair(this.book, "ZWAADDRESSBOOKCONTACT", "ZLID", "ZWHATSAPPID");
        this.pair(pairs, "ZWAPHONENUMBERLIDPAIR", "ZLID", "ZPHONENUMBER");
        this.pair(pairs, "ZWAZACCOUNT", "ZIDENTIFIER", "ZPHONENUMBER");
      } finally {
        pairs?.close();
      }
      for (const address of this.ownAddresses(folder)) {
        const id = this.person(address);
        if (id) this.own.add(id);
      }
    } catch (error) {
      this.close();
      if (error instanceof ReaderError) throw error;
      throw new ReaderError("unfamiliar", "This file is not a readable WhatsApp database.");
    }
  }

  close(): void {
    this.chats.close();
    this.book?.close();
  }

  /** False when WhatsApp did not say which account is yours, so you may be listed twice. */
  get knowsOwner(): boolean {
    return this.own.size > 0;
  }

  /** Group chats with any history, most recent first. */
  groups(): GroupChat[] {
    return this.chats.prepare(`
      SELECT s.Z_PK AS id, trim(coalesce(s.ZPARTNERNAME, '')) AS name,
             sum(m.ZMESSAGETYPE IN (${MESSAGE.join()})) AS messages, min(${time}) AS firstAt, max(${time}) AS lastAt
      FROM ZWACHATSESSION s JOIN ZWAMESSAGE m ON m.ZCHATSESSION = s.Z_PK
      WHERE s.ZCONTACTJID LIKE '%@g.us' AND ${DATED} GROUP BY s.Z_PK ORDER BY lastAt DESC, id DESC`).all()
      .map((row) => ({
        id: Number(row["id"]), name: String(row["name"]), members: new Set([ME, ...this.roster(Number(row["id"]))]).size,
        messages: Number(row["messages"]), firstAt: Number(row["firstAt"]), lastAt: Number(row["lastAt"]), twins: [],
      }));
  }

  /** Reads one group. Whether a message has text is tested inside SQLite, and the text is never returned. */
  read(chat: number, before: number = Date.now()): { dataset: Dataset; skipped: Skipped; unfamiliarKinds: number[] } {
    const sort = columns(this.chats, "ZWAMESSAGE").has("ZSORT") ? "m.ZSORT, " : "";
    const rows = this.chats.prepare(`
      SELECT ${time} AS at, m.ZMESSAGETYPE AS type, m.ZISFROMME AS mine, m.ZSTANZAID AS stanza,
             g.ZMEMBERJID AS member, m.ZFROMJID AS sender, i.ZRECEIPTINFO AS receipt,
             (length(coalesce(m.ZTEXT, '')) > 0 OR m.ZMEDIAITEM IS NOT NULL) AS content
      FROM ZWAMESSAGE m LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER
      LEFT JOIN ZWAMESSAGEINFO i ON i.Z_PK = m.ZMESSAGEINFO
      WHERE m.ZCHATSESSION = ? AND ${DATED} AND ${time} < ? ORDER BY at, ${sort}m.Z_PK`).all(chat, before);

    const skipped: Skipped = { system: 0, calls: 0, deleted: 0, empty: 0, unfamiliar: 0, unreadableReactions: 0 };
    const messages: Message[] = [], reactions: Reaction[] = [], ids = new Map<string, string>(), kinds = new Set<number>();
    for (const [i, row] of rows.entries()) {
      const type = Number(row["type"]), at = Number(row["at"]);
      if (SYSTEM.includes(type)) { skipped.system++; continue; }
      if (type === CALL) { skipped.calls++; continue; }
      if (type === DELETED) { skipped.deleted++; continue; }
      if (!MESSAGE.includes(type)) { skipped.unfamiliar++; kinds.add(type); continue; }
      if (type === 0 && !row["content"]) { skipped.empty++; continue; }

      const author = row["mine"] ? ME : this.person(row["member"]) ?? this.person(row["sender"]);
      // Numbered in WhatsApp's own order, which settles messages sent in the same second.
      const key = row["stanza"] ? JSON.stringify([row["stanza"], author]) : `row ${i}`;
      const id = ids.get(key) ?? `m${String(i).padStart(9, "0")}`, copy = ids.has(key);
      ids.set(key, id);
      messages.push({ id, author, at });
      if (copy) continue; // The same message stored twice carries the same reactions.
      const found = storedReactions(row["receipt"], before);
      skipped.unreadableReactions += found.unreadable;
      reactions.push(...this.settle(id, found.entries));
    }

    const roster = this.roster(chat);
    const active = [...messages.map((m) => m.author), ...reactions.map((r) => r.by)].filter((id) => id !== null);
    const people = [...new Set([ME, ...roster, ...active.sort()])].map((id) => ({ id, name: id === ME ? "You" : "" }));
    return {
      dataset: { people, rosterComplete: roster.length > 0, messages, reactions },
      skipped, unfamiliarKinds: [...kinds].sort((a, b) => a - b),
    };
  }

  /** Names from WhatsApp's address book, or else the ones people chose for themselves. */
  names(people: string[]): Map<string, { first: string; last: string }> {
    const fields = this.book ? columns(this.book, "ZWAADDRESSBOOKCONTACT") : new Set<string>();
    const saved = ["ZLID", "ZWHATSAPPID", "ZFULLNAME"].every((column) => fields.has(column))
      ? this.book!.prepare("SELECT ZFULLNAME AS name FROM ZWAADDRESSBOOKCONTACT WHERE ZFULLNAME <> '' AND (ZWHATSAPPID = ?1 OR ZLID = ?1)") : null;
    const chosen = columns(this.chats, "ZWAPROFILEPUSHNAME").has("ZPUSHNAME")
      ? this.chats.prepare("SELECT ZPUSHNAME AS name FROM ZWAPROFILEPUSHNAME WHERE ZPUSHNAME <> '' AND ZJID = ?1 ORDER BY Z_PK DESC") : null;
    const result = new Map<string, { first: string; last: string }>();
    for (const id of people) {
      const addresses = id.endsWith("@lid") ? [id]
        : [`${id}@s.whatsapp.net`, ...[...this.phones].filter(([, phone]) => phone === id).map(([hidden]) => hidden)];
      const name = [saved, chosen].flatMap((source) => addresses.flatMap((address) => source?.all(address) ?? []))
        .map((row) => properName(String(row["name"]))).find((found) => found !== null);
      if (name) result.set(id, name);
    }
    return result;
  }

  /** Current members, with each person once however WhatsApp refers to them. */
  private roster(chat: number): string[] {
    const rows = this.chats.prepare("SELECT ZMEMBERJID AS id FROM ZWAGROUPMEMBER WHERE ZCHATSESSION = ? AND ZISACTIVE = 1 ORDER BY Z_PK").all(chat);
    return [...new Set(rows.map((row) => this.person(row["id"])).filter((id) => id !== null))];
  }

  /** Each person's latest reaction to one message, leaving out the ones they took back. */
  private settle(target: string, entries: ReturnType<typeof storedReactions>["entries"]): Reaction[] {
    const latest = new Map<string, { reaction: Reaction; removed: boolean }>(), unknown: Reaction[] = [];
    // Your own reactions are often stored with no name at all. That only points to you if there is exactly one.
    const nameless = entries.filter((entry) => entry.by === "nobody").length;
    for (const { by, at, removed } of entries) {
      const person = by === "owner" ? ME : by === "nobody" ? (nameless === 1 ? ME : null) : this.person(by.address);
      const reaction: Reaction = { target, by: person, at, attribution: by === "nobody" && person ? "inferred" : "explicit" };
      if (person === null) {
        if (!removed) unknown.push(reaction);
        continue;
      }
      const earlier = latest.get(person);
      // A reaction that says it is yours beats one that only seems to be.
      const better = !earlier || (earlier.reaction.attribution === reaction.attribution
        ? at >= earlier.reaction.at : reaction.attribution === "explicit");
      if (better) latest.set(person, { reaction, removed });
    }
    return [...[...latest.values()].filter((each) => !each.removed).map((each) => each.reaction), ...unknown];
  }

  /** One id per person: the phone number when WhatsApp knows it, or else their hidden account id. */
  private person(address: unknown): string | null {
    const [, user, server] = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us|lid)$/.exec(String(address ?? "").trim()) ?? [];
    if (!user) return null;
    const id = server === "lid" ? this.phones.get(`${user}@lid`) ?? `${user}@lid` : user;
    return this.own.has(id) ? ME : id;
  }

  private pair(db: DatabaseSync | null, table: string, hidden: string, phone: string): void {
    if (!db || ![hidden, phone].every((column) => columns(db, table).has(column))) return;
    for (const row of db.prepare(`SELECT ${hidden} AS hidden, ${phone} AS phone FROM ${table}`).all()) {
      const lid = /^(\d+)(?::\d+)?(?:@lid)?$/.exec(String(row["hidden"] ?? ""))?.[1];
      const number = /^\+?(\d+)(?::\d+)?(?:@s\.whatsapp\.net|@c\.us)?$/.exec(String(row["phone"] ?? ""))?.[1];
      if (lid && number) this.phones.set(`${lid}@lid`, number);
    }
  }

  /** No table says which member is you. WhatsApp's settings do, and so does whom its notices are addressed to. */
  private ownAddresses(folder: string): unknown[] {
    try {
      const settings = new PropertyList(readFileSync(join(folder, "Library/Preferences/group.net.whatsapp.WhatsApp.shared.plist")));
      const found = ["OwnJabberID", "LastOwnJabberID", "lid"].map((key) => settings.string(key)).filter((value) => value);
      if (found.length) return found;
    } catch { /* Missing or in another format: try the notices. */ }
    if (!columns(this.chats, "ZWAMESSAGE").has("ZTOJID")) return [];
    const rows = this.chats.prepare(`
      SELECT ZTOJID AS id FROM ZWAMESSAGE WHERE ZISFROMME = 0 AND ZMESSAGETYPE IN (6, 10) AND ZTOJID LIKE '%@s.whatsapp.net'
      GROUP BY ZTOJID ORDER BY count(*) DESC LIMIT 1`).all();
    return rows.map((row) => row["id"]);
  }
}

/**
 * Opens a copy, because even a read-only connection would write to the `-shm` file WhatsApp keeps beside its
 * database. The copy is deleted while it is open, so nothing is left behind even if this program is stopped.
 */
function openCopy(path: string): DatabaseSync {
  try {
    closeSync(openSync(path, "r"));
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "EPERM" || code === "EACCES") throw new ReaderError("denied", "macOS did not allow access to WhatsApp.");
    throw new ReaderError("missing", "No WhatsApp database was found. Install WhatsApp for Mac, link it to your phone and let it sync.");
  }
  const folder = mkdtempSync(join(tmpdir(), "chatcadence-")); // Only this account can open it.
  try {
    const copy = join(folder, "copy.sqlite");
    for (let attempt = 1; ; attempt++) {
      const before = state(path);
      for (const end of ["", "-wal"]) {
        rmSync(copy + end, { force: true });
        if (!existsSync(path + end)) continue;
        copyFileSync(path + end, copy + end, constants.COPYFILE_FICLONE);
        chmodSync(copy + end, 0o600);
      }
      if (state(path) === before) break;
      if (attempt === 5) throw new ReaderError("busy", "WhatsApp is busy. Try again in a moment.");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    const db = new DatabaseSync(copy);
    try {
      // Folds in the newest messages, which WhatsApp keeps in the separate `-wal` file.
      db.exec("PRAGMA journal_mode = DELETE; PRAGMA temp_store = MEMORY; PRAGMA query_only = ON");
      db.prepare("SELECT count(*) FROM sqlite_schema").get();
    } catch {
      db.close();
      throw new ReaderError("unfamiliar", "This file is not a readable WhatsApp database.");
    }
    return db;
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError("busy", `WhatsApp's database could not be copied (${(error as NodeJS.ErrnoException).code}). Try again in a moment.`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Without these, names and pairs are missing, but messages can still be counted. */
function optional(path: string): DatabaseSync | null {
  try {
    return openCopy(path);
  } catch (error) {
    if (error instanceof ReaderError && ["missing", "unfamiliar"].includes(error.problem)) return null;
    throw error;
  }
}

/** Size and time of the database and its log, which change whenever WhatsApp writes. */
function state(path: string): string {
  return [path, `${path}-wal`].map((each) => {
    const info = statSync(each, { bigint: true, throwIfNoEntry: false });
    return info ? `${info.size} ${info.mtimeNs}` : "none";
  }).join();
}

const columns = (db: DatabaseSync, table: string) =>
  new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row["name"])));

/** First and last name, or null for anything that could be a phone number or an address. */
function properName(text: string): { first: string; last: string } | null {
  const words = text.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/^[~\s]+/, "").trim().split(/\s+/);
  if (!/\p{L}/u.test(words[0]!) || text.includes("@") || /\p{Nd}.*\p{Nd}.*\p{Nd}.*\p{Nd}/su.test(text)) return null;
  return { first: words[0]!, last: words.length > 1 ? words.at(-1)! : "" };
}
