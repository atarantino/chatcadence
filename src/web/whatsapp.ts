import { formatDay, localDay, parseDay } from "../engine/index.ts";
import { ExportError, exportText, parseWhatsApp, type DateOrder, type WhatsAppExport } from "../readers/whatsapp-export.ts";
import { count, period } from "./copy.ts";
import { start } from "./page.ts";

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const picker = get<HTMLInputElement>("file"), order = get<HTMLSelectElement>("date-order"), box = get("import");
const main = document.querySelector("main")!, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ORDERS: Record<DateOrder, string> = { "day-first": "Day first", "month-first": "Month first", "year-first": "Year first" };
/** Kept only while the page is open, so the dates can be read the other way. */
let text = "", latest = 0;
main.hidden = true;

async function open(file: File): Promise<void> {
  const mine = ++latest;
  say("Reading…");
  get("date-field").hidden = true;
  main.hidden = true;
  text = "";
  try {
    const found = await exportText(file);
    if (mine !== latest) return; // Another file was chosen meanwhile.
    show(parseWhatsApp(found, { timeZone }), false);
    text = found;
  } catch (error) {
    if (mine !== latest) return;
    say(error instanceof ExportError ? error.message : "This file could not be read. Export the chat again and choose the new file.", true);
  }
}

function show(chat: WhatsAppExport, keep: boolean): void {
  const { dataset, skipped } = chat, first = dataset.messages.reduce((n, m) => Math.min(n, m.at), Infinity);
  const firstDay = formatDay(localDay(first, timeZone));
  const lastDay = formatDay(localDay(dataset.messages.reduce((n, m) => Math.max(n, m.at), -Infinity), timeZone));
  // The last 90 days, or everything when there is less.
  const from = [firstDay, formatDay(parseDay(lastDay) - 89)].sort()[1]!;
  start({
    samples: [{ label: "", dataset }], hints: chat.hints, title: "",
    view: { from, to: lastDay, firstDay, lastDay, timeZone, weekStart: 1 },
    origin: `Based on a WhatsApp chat export.${chat.unsure ? " Some messages counted may be notices, such as people joining." : ""}`,
  }, keep);
  main.hidden = false;

  const left = [
    skipped.notices && count(skipped.notices, "notice"), skipped.deleted && count(skipped.deleted, "deleted message"),
    skipped.calls && count(skipped.calls, "call"), skipped.undated && count(skipped.undated, "line with an impossible date", "lines with impossible dates"),
  ].filter(Boolean);
  say([
    `Found ${count(dataset.messages.length, "message")} from ${count(dataset.people.length, "person", "people")}, ${period(firstDay, lastDay)}.`,
    ...(left.length ? [`Not counted: ${left.join(", ")}.`] : []),
    ...(chat.unsure ? [`${count(chat.unsure, "counted line")} may be notices, such as people joining. Only English notices are recognised.`] : []),
    ...(chat.otherOrder ? ["The dates can be read two ways, so check that they look right."] : []),
    "Look through Edit names before you show names: a chat log someone pasted can add people who are not in the group.",
    ...(chat.hints.size ? ["People not saved in your contacts can be named there too."] : []),
  ].join(" "));
  const orders = [chat.order, ...(chat.otherOrder ? [chat.otherOrder] : [])].sort();
  order.replaceChildren(...orders.map((each) => new Option(ORDERS[each], each, false, each === chat.order)));
  get("date-field").hidden = !chat.otherOrder;
}

function say(message: string, bad = false): void {
  get("import-status").textContent = message;
  get("import-status").classList.toggle("bad", bad);
}

picker.addEventListener("change", () => { if (picker.files?.[0]) void open(picker.files[0]); });
order.addEventListener("input", () => {
  const chosen = order.value as DateOrder;
  try {
    show(parseWhatsApp(text, { timeZone, order: chosen }), true);
  } catch {
    // Nothing could be counted that way, so the report stays as it was.
    order.value = [...order.options].find((o) => o.value !== chosen)!.value;
    say("The dates cannot be read that way, so nothing was changed.");
  }
});
// Dropping a file anywhere works too, and never replaces the page with the file.
for (const type of ["dragover", "drop", "dragleave"] as const) {
  document.addEventListener(type, (event) => {
    if (type !== "dragleave") event.preventDefault();
    box.classList.toggle("over", type === "dragover");
    const file = type === "drop" ? event.dataTransfer?.files[0] : undefined;
    if (file) {
      picker.value = "";
      void open(file);
    }
  });
}
