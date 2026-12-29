import { PropertyList } from "./plist.ts";

/**
 * Messages records "unsent" for each part of a message in a small binary property list
 * (`message_summary_info`). `otr` lists the original parts and `rp` the withdrawn ones.
 * The same record can hold earlier versions of edited text, so only those two are decoded.
 */
export function whollyUnsent(info: Uint8Array): boolean {
  try {
    const list = new PropertyList(info);
    const original = list.entry("otr"), withdrawn = list.entry("rp");
    if (original === undefined || withdrawn === undefined) return false;
    const parts = list.keys(original), gone = new Set(list.numbers(withdrawn));
    return parts.length > 0 && parts.every((part) => gone.has(Number(part)));
  } catch {
    return false; // An unfamiliar record is treated as a normal message.
  }
}
