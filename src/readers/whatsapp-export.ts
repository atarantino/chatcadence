import { momentOf, type Dataset, type Message } from "../engine/index.ts";

/** Reads a chat exported from WhatsApp on a phone. It runs in a browser, on any computer. */
export type DateOrder = "day-first" | "month-first" | "year-first";

export interface WhatsAppExport {
  dataset: Dataset;
  /** The end of an unsaved phone number, by person id, to help you recognise them. */
  hints: Map<string, string>;
  /** Left out. `undated` lines carry a date that does not exist, so they were probably pasted. */
  skipped: { notices: number; deleted: number; calls: number; undated: number };
  /** Counted as messages, though WhatsApp may have written them itself, such as notices in another language. */
  unsure: number;
  order: DateOrder;
  /** The other way to read the dates, when every date also exists that way. `order` is then only a good guess. */
  otherOrder: DateOrder | null;
}

export class ExportError extends Error {}

/** Invisible marks that set the direction of text. */
const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const LEAD = "[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]*";
const STAMP = new RegExp(
  `^${LEAD}(\\[)?(\\d{1,4})[-/.]\\s?(\\d{1,2})[-/.]\\s?(\\d{1,4})\\.?,?\\s+(?:klo\\s+)?` + // Date, then "klo" in Finnish.
  "(?:(上午|午前|오전)|(下午|午後|오후))?\\s?(\\d{1,2})[:.](\\d{2})(?:[:.](\\d{2}))?(?:\\s?([ap])\\.?\\s?m\\.?)?" +
  "(?:(\\])\\s?|(\\s[-–]\\s)|:\\s)", "i");

/** WhatsApp's own wording. On iPhone these lines also carry a sender, and start with an invisible mark. */
const MEDIA = /omitted|<attached:|^(?:POLL|LOCATION|EVENT):|^Waiting for this message/i;
const DELETED = /^(?:This message was deleted|You deleted this message|This message was deleted by (?:an )?admin .*)\.?$/i;
const CALL = /^(?:Missed )?(?:group )?(?:voice|video) call\b/i;
const NOTICE = new RegExp([
  "end-to-end encrypt", "\\bcreated (?:this |the )?(?:group|community)", "\\b(?:added|removed|invited)\\b", "\\bleft\\b", "\\bjoined\\b",
  "\\bchanged\\b", "\\bturned (?:on|off)\\b", "\\bpinned a message", "\\ban admin\\b", "security code", "disappearing messages",
  "\\brequested to join", "\\breset (?:this|the) group", "\\bdeleted (?:this|the) group", "\\bstarted a call",
].join("|"), "i");
/** Android notices have no sender, but a group name quoted in one can contain a colon. */
const QUOTING = /\b(?:created group|changed the (?:subject|group name|group description)|added you to|joined|pinned|to)\b/i;
/** Any script's digits, so a number is recognised however the phone writes it. */
const PHONE = /^\+?[\p{Nd}\s().\-\u2010-\u2015]{7,}$/u;
const LONGEST_NAME = 200, MOST_MESSAGES = 1_000_000;

interface Line { a: number; b: number; c: number; yearFirst: boolean; time: number; sender: string | null; text: string }

export function parseWhatsApp(
  file: string, { timeZone, order: chosen, now = Date.now() }: { timeZone: string; order?: DateOrder; now?: number },
): WhatsAppExport {
  const lines: Line[] = [];
  let style: string | undefined;
  for (const raw of eachLine(file)) {
    const m = STAMP.exec(raw);
    if (!m) continue; // The rest of a message with several lines.
    const [all, open, a, b, c, am, pm, hour, minute, second, half, close, dash] = m;
    const kind = open && close ? "iphone" : dash && !open ? "android" : open || close ? null : "old";
    if (!kind || (style && kind !== style)) continue; // Text pasted from elsewhere.
    const time = clockTime(Number(hour), Number(minute), Number(second ?? 0),
      am || half?.toLowerCase() === "a" ? "am" : pm || half ? "pm" : null);
    const lengths = `${a!.length > 2 ? a!.length : 2}${c!.length > 2 ? c!.length : 2}`;
    if (time === null || !["22", "24", "42"].includes(lengths)) continue;
    style = kind;
    if (lines.length >= MOST_MESSAGES) throw new ExportError("This chat has over a million messages, which is more than this page can count.");
    lines.push({ a: Number(a), b: Number(b), c: Number(c), yearFirst: a!.length > 2, time, ...parts(raw.slice(all.length), kind) });
  }
  if (!lines.length) {
    throw new ExportError("No WhatsApp messages were found in this file. Export the chat from WhatsApp on a phone, and choose the file it makes.");
  }

  const yearFirst = lines[0]!.yearFirst;
  const readings = (yearFirst ? ["year-first"] : ["day-first", "month-first"] as const)
    .map((order) => ({ order: order as DateOrder, ...judge(lines, order as DateOrder, now) }));
  readings.sort((x, y) => x.wrong - y.wrong || x.back - y.back || x.future - y.future || x.span - y.span);
  const [best, second] = readings, picked = readings.find((r) => r.order === chosen) ?? best!;

  const ids = new Map<string, string>(), people = new Map<string, Dataset["people"][number]>(), hints = new Map<string, string>();
  const messages: Message[] = [], skipped = { notices: 0, deleted: 0, calls: 0, undated: 0 };
  let unsure = 0, previous = -Infinity;
  for (const line of lines) {
    if (!line.sender) { skipped.notices++; continue; }
    // Numbered before looking at the date, so reading the dates the other way keeps everyone's id.
    if (!ids.has(line.sender)) ids.set(line.sender, `p${ids.size}`);
    const day = dayOf(line, picked.order), text = line.text.replace(MARKS, "").trim(), iphone = style === "iphone";
    if (day === null) { skipped.undated++; continue; }
    // On iPhone, WhatsApp marks the lines it wrote itself, so someone typing "Sam left" still counts.
    const generated = !iphone || /^\s*[\u200e\u200f]/.test(line.text);
    if (generated && DELETED.test(text)) { skipped.deleted++; continue; }
    if (generated && iphone && !MEDIA.test(text)) {
      if (CALL.test(text)) { skipped.calls++; continue; }
      if (NOTICE.test(text)) { skipped.notices++; continue; }
      unsure++;
    }
    const author = ids.get(line.sender)!;
    if (!people.has(author)) {
      // An unsaved number is never used as a name, so it cannot end up on an image.
      const number = PHONE.test(line.sender);
      if (number) hints.set(author, `Number ending ${line.sender.replace(/\P{Nd}/gu, "").slice(-4)}`);
      people.set(author, { id: author, name: number ? "" : line.sender });
    }
    const at = momentOf(day + line.time, timeZone, previous);
    // Fixed width keeps messages from the same minute in the order of the file.
    messages.push({ id: `m${String(messages.length).padStart(9, "0")}`, author, at });
    previous = at;
  }
  if (!messages.length) throw new ExportError("This export has no messages from people, only notices.");
  return {
    dataset: { people: [...people.values()], rosterComplete: false, messages, reactions: null }, hints, skipped, unsure,
    order: picked.order,
    otherOrder: second && second.wrong === best!.wrong ? readings.find((r) => r !== picked)!.order : null,
  };
}

/** Splits "Name: text". The sender is null for a notice. */
function parts(rest: string, kind: string): { sender: string | null; text: string } {
  const notice = { sender: null, text: rest };
  if (kind === "iphone") {
    // The group itself is the sender of some notices, and its name can contain a colon.
    const marked = /: ?[\u200e\u200f]/.exec(rest), text = marked ? rest.slice(marked.index + 1).replace(MARKS, "").trim() : "";
    if (marked && rest.slice(0, marked.index).includes(": ") && NOTICE.test(text) && !MEDIA.test(text)) return notice;
  }
  const split = /^(.+?):(?:\s|$)/.exec(rest);
  if (!split || split[1]!.length > LONGEST_NAME) return notice;
  const quote = Math.max(split[1]!.lastIndexOf('"'), split[1]!.lastIndexOf("“"));
  if (kind === "android" && quote > 0 && QUOTING.test(split[1]!.slice(0, quote))) return notice;
  const sender = split[1]!.replace(MARKS, "").replace(/^~\s*/, "").trim();
  return sender ? { sender, text: rest.slice(split[0].length) } : notice;
}

/** One line at a time, so a huge file never becomes a huge list. */
function* eachLine(text: string): Generator<string> {
  const end = /\r\n|\n|\r/g;
  let from = 0;
  for (let m = end.exec(text); m; m = end.exec(text)) {
    yield text.slice(from, m.index);
    from = end.lastIndex;
  }
  yield text.slice(from);
}

function clockTime(hour: number, minute: number, second: number, half: "am" | "pm" | null): number | null {
  if (minute > 59 || second > 59 || hour > 23 || (half && (hour > 12 && half === "am"))) return null;
  const h = half === "am" ? hour % 12 : half === "pm" && hour < 12 ? hour + 12 : hour;
  return ((h * 60 + minute) * 60 + second) * 1000;
}

/** Midnight of the line's date, written as UTC, or null when there is no such day. */
function dayOf({ a, b, c, yearFirst }: Line, order: DateOrder): number | null {
  if (yearFirst !== (order === "year-first")) return null;
  const [year, month, day] = order === "year-first" ? [a, b, c] : order === "day-first" ? [c, b, a] : [c, a, b];
  const full = year < 100 ? 2000 + year : year, at = Date.UTC(full, month - 1, day), date = new Date(at);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? at : null;
}

/** An export runs from old to new, so the right reading of its dates rarely goes backwards. */
function judge(lines: Line[], order: DateOrder, now: number) {
  let wrong = 0, back = 0, future = 0, previous: number | null = null, low = Infinity, high = -Infinity;
  for (const line of lines) {
    const day = dayOf(line, order);
    if (day === null) { wrong++; continue; }
    if (previous !== null && day < previous) back++;
    if (day > now + 86_400_000) future++;
    previous = day;
    low = Math.min(low, day);
    high = Math.max(high, day);
  }
  return { wrong, back, future, span: high - low };
}

const MOST_TEXT = 100 * 1024 * 1024, MOST_LIST = 32 * 1024 * 1024;

/** The chat's text, from the .txt file or from the .zip that contains it. Photos in a zip are never opened. */
export async function exportText(file: Blob): Promise<string> {
  const start = new DataView(await file.slice(0, 4).arrayBuffer());
  if (start.byteLength < 4 || start.getUint32(0, true) !== 0x04034b50) {
    if (file.size > MOST_TEXT) throw new ExportError("This file is too large to be a chat export.");
    return await file.text();
  }
  const texts = (await listZip(file)).filter(({ name }) => /\.txt$/i.test(name) && !name.startsWith("__MACOSX/"));
  // Chosen by name, because a text file someone sent to the group could be in there too.
  const named = [/(?:^|\/)_chat\.txt$/i, /whatsapp[^/]*\.txt$/i, /./].map((name) => texts.filter((t) => name.test(t.name))).find((t) => t.length);
  if (!named) throw new ExportError("No chat was found in this zip file. Choose the file WhatsApp made when you exported the chat.");
  if (named.length > 1) throw new ExportError("This zip file has several text files. Unzip it, then choose the one with the chat.");
  return unzip(file, named[0]!);
}

interface Entry { name: string; method: number; packed: number; size: number; crc: number; offset: number; locked: boolean }
const DAMAGED = "This zip file is damaged or incomplete. Export the chat again.";

async function listZip(file: Blob): Promise<Entry[]> {
  const tailAt = Math.max(0, file.size - 65_557), tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ExportError(DAMAGED);
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ExportError("This zip file is too large. Export the chat again without media.");
  if (size > MOST_LIST || at + size > file.size) throw new ExportError(DAMAGED);
  const list = new DataView(await file.slice(at, at + size).arrayBuffer()), entries: Entry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw new ExportError(DAMAGED);
    const nameLength = list.getUint16(p + 28, true), next = p + 46 + nameLength + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    if (next > list.byteLength) throw new ExportError(DAMAGED);
    entries.push({
      name: new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, nameLength)),
      locked: (list.getUint16(p + 8, true) & 1) === 1, method: list.getUint16(p + 10, true),
      crc: list.getUint32(p + 16, true), packed: list.getUint32(p + 20, true), size: list.getUint32(p + 24, true), offset: list.getUint32(p + 42, true),
    });
    p = next;
  }
  return entries;
}

/** The checksum table every zip file uses. */
const CRC = Int32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

async function unzip(file: Blob, { method, packed, size, crc, offset, locked }: Entry): Promise<string> {
  if (locked) throw new ExportError("This zip file has a password. Unzip it first, then choose the .txt file inside.");
  if (size > MOST_TEXT) throw new ExportError("This file is too large to be a chat export.");
  if (method === 8 && typeof DecompressionStream === "undefined") throw new ExportError("This browser is too old to open zip files. Update it, or unzip the file and choose the .txt file inside.");
  const head = new DataView(await file.slice(offset, offset + 30).arrayBuffer());
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50 || (method !== 0 && method !== 8)) throw new ExportError(DAMAGED);
  const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true), body = file.slice(from, from + packed);
  const stream = method === 0 ? body.stream() : body.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader(), decoder = new TextDecoder(), parts: string[] = [];
  let length = 0, sum = -1;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > size) break; // Never unpack more than the file said it holds.
      for (const byte of value) sum = CRC[(sum ^ byte) & 255]! ^ (sum >>> 8);
      parts.push(decoder.decode(value, { stream: true }));
    }
  } catch {
    throw new ExportError(DAMAGED);
  }
  if (length !== size || (~sum >>> 0) !== crc) throw new ExportError(DAMAGED);
  return parts.join("") + decoder.decode();
}
