#!/usr/bin/env node
// Checked before loading the rest, which an older Node.js cannot open.
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error(`ChatCadence needs Node.js 24 or newer, and this is ${process.versions.node}. Get it from https://nodejs.org`);
  process.exitCode = 1;
} else {
  const { start } = await import("./start.ts");
  process.exitCode = await start(process.argv.slice(2));
}

export {};
