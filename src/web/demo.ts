import { DEMO_FIRST_DAY, DEMO_PERIOD, DEMO_TITLE, demoDataset, demoExport } from "../demo/data.ts";
import { start } from "./page.ts";

start({
  samples: [{ label: "With reactions", dataset: demoDataset() }, { label: "Without reactions", dataset: demoExport() }],
  view: { ...DEMO_PERIOD, firstDay: DEMO_FIRST_DAY, lastDay: DEMO_PERIOD.to, timeZone: "UTC", weekStart: 2, score: true, showNames: true },
  title: DEMO_TITLE, logo: "football", origin: "Demo with made-up people.",
});
