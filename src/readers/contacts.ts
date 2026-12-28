import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const CONTACTS_FOLDER = join(homedir(), "Library/Application Support/AddressBook");

/**
 * First names for the given phone numbers and emails, from this Mac's Contacts.
 * Only rows matching those people are returned by the database. Anyone who is not
 * saved, or who matches contacts with different names, is left out. Phone numbers
 * must include their country code. `own` is your first name, so a contact who
 * shares it is told apart from you.
 */
export function contactNames(handles: string[], folder: string = CONTACTS_FOLDER, own = ""): Map<string, string> {
  const found = new Map<string, Map<string, { first: string; last: string }>>();
  for (const path of databases(folder)) {
    const db = new DatabaseSync(path, { readOnly: true, timeout: 5_000 });
    try {
      db.exec("PRAGMA query_only = ON");
      const phone = lookup(db, "ZABCDPHONENUMBER", "ZFULLNUMBER", `substr(${digits("c.ZFULLNUMBER")}, -10)`);
      const email = lookup(db, "ZABCDEMAILADDRESS", "ZADDRESS", "lower(trim(c.ZADDRESS))");
      for (const handle of handles) {
        const isEmail = handle.includes("@");
        if (!isEmail && !/^\d{10,}$/.test(handle)) continue; // Short codes and business names.
        for (const row of (isEmail ? email : phone)?.all(isEmail ? handle.trim().toLowerCase() : handle.slice(-10)) ?? []) {
          if (!isEmail && !sameNumber(String(row["value"]), handle)) continue;
          const first = String(row["first"] ?? "").trim(), last = String(row["last"] ?? "").trim();
          const name = first || last;
          if (!name) continue;
          if (!found.has(handle)) found.set(handle, new Map());
          found.get(handle)!.set(`${first} ${last}`.toLowerCase(), first ? { first, last } : { first: last, last: "" });
        }
      }
    } catch (error) {
      // One damaged account should not hide the others. Anyone it held is reported as unnamed.
      if (![CORRUPT, NOT_A_DATABASE].includes(Number((error as { errcode?: number }).errcode))) throw error;
    } finally {
      db.close();
    }
  }

  const people = new Map<string, { first: string; last: string }>();
  for (const [handle, options] of found) {
    const all = [...options.values()], firsts = new Set(all.map((n) => n.first.toLowerCase()));
    if (firsts.size === 1) people.set(handle, all.length === 1 ? all[0]! : { first: all[0]!.first, last: "" });
  }
  const shared = [own.toLowerCase(), ...[...people.values()].map((n) => n.first.toLowerCase())];
  return new Map([...people].map(([handle, { first, last }]) => {
    const clash = shared.filter((name) => name === first.toLowerCase()).length > 1;
    return [handle, clash && last ? `${first} ${[...last][0]}.` : first];
  }));
}

function databases(folder: string): string[] {
  const file = "AddressBook-v22.abcddb", sources = join(folder, "Sources");
  readdirSync(folder); // Throws when macOS refuses access, rather than looking like "no contacts".
  const folders = existsSync(sources) ? readdirSync(sources).map((name) => join(sources, name)) : [];
  return [folder, ...folders].map((each) => join(each, file)).filter((path) => existsSync(path));
}

function lookup(db: DatabaseSync, table: string, column: string, key: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row["name"]);
  if (!columns.includes(column) || !columns.includes("ZOWNER")) return undefined;
  return db.prepare(`
    SELECT c.${column} AS value, r.ZFIRSTNAME AS first, r.ZLASTNAME AS last
    FROM ${table} c JOIN ZABCDRECORD r ON r.Z_PK = c.ZOWNER WHERE ${key} = ?`);
}

const CORRUPT = 11, NOT_A_DATABASE = 26;

/** The last 10 digits already match. Whatever else was saved, such as a country code, must match too. */
function sameNumber(saved: string, handle: string): boolean {
  const digits = saved.replace(/\D/g, "");
  if (/^\D*\+/.test(saved)) return digits === handle || saved.replace("(0)", "").replace(/\D/g, "") === handle;
  const abroad = /^(?:00|011)([1-9]\d{10,})$/.exec(digits);
  // All the digits, not only the last 10: 1-770-090-0123 is not +44 7700 900123.
  return abroad ? abroad[1] === handle : handle.endsWith(digits.replace(/^0/, ""));
}

/** SQL that drops the usual punctuation from a phone number. */
const digits = (column: string) =>
  ["' '", "'+'", "'-'", "'('", "')'", "'.'", "'/'", "char(160)", "char(8209)", "char(8211)",
    "char(8206)", "char(8207)", "char(8234)", "char(8236)", "char(8237)"]
    .reduce((sql, mark) => `replace(${sql}, ${mark}, '')`, column);
