import { unpack, type Package } from "./package.ts";
import { start } from "./page.ts";

const saved = JSON.parse(document.getElementById("data")!.textContent) as Package;
// The title starts empty: a chat's real name could identify people whose names are hidden.
start({
  samples: [{ label: "", dataset: unpack(saved) }], view: saved.view,
  title: "", origin: "Based on history available on this device.",
});
