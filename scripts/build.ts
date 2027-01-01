import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { ICONS } from "../src/web/icons.ts";

/** Builds the command, and self-contained pages whose own policy blocks every network request. */
const root = fileURLToPath(new URL("..", import.meta.url));
const bundle = async (entry: string) => {
  const result = await build({
    entryPoints: [root + entry], bundle: true, minify: true, write: false,
    format: "iife", target: "es2022", charset: "utf8", legalComments: "none",
  });
  return result.outputFiles[0]!.text.trim();
};
const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

const style = await readFile(`${root}src/web/style.css`, "utf8");
const template = await readFile(`${root}src/web/index.html`, "utf8");

async function page(name: string, title: string, intro: string, { dataBlock = "", importer = "" } = {}): Promise<void> {
  const script = (await bundle(`src/web/${name}.ts`)).replaceAll("</script", "<\\/script");
  const policy = [
    "default-src 'none'", `script-src ${hash(script)}`, `style-src ${hash(style)}`,
    "base-uri 'none'", "form-action 'none'",
  ].join("; ");
  const parts: Record<string, string> = {
    "%CSP%": policy, "%STYLE%": style, "%SCRIPT%": script, "%TITLE%": title, "%INTRO%": intro, "%DATABLOCK%": dataBlock, "%IMPORT%": importer, "%RAT%": ICONS.get("rat")!.path,
  };
  const html = template.replace(/%[A-Z]+%/g, (key) => parts[key] ?? key);
  await writeFile(`${root}dist/${name}.html`, html);
  console.log(`dist/${name}.html ${(html.length / 1024).toFixed(0)} KB`);
}

/** Installed packages must be JavaScript. Two files, so the first can run on an old Node.js and say so. */
async function command(): Promise<void> {
  await rm(`${root}dist/cli`, { recursive: true, force: true });
  await build({
    entryPoints: [`${root}src/cli/main.ts`], outdir: `${root}dist/cli`, bundle: true, splitting: true, chunkNames: "[name]",
    platform: "node", format: "esm", target: "node18", charset: "utf8",
  });
  await writeFile(`${root}dist/cli/report.html`, await readFile(`${root}dist/report.html`));
  await chmod(`${root}dist/cli/main.js`, 0o755);
  console.log("dist/cli/main.js");
}

await mkdir(`${root}dist`, { recursive: true });
await Promise.all([
  page("demo", "Chat Rat demo",
    "This demo uses a made-up fantasy football league. The page runs entirely in your browser and is blocked from using the network. <a href=\"whatsapp.html\">Use your own WhatsApp chat</a>."),
  // `chatrat report --html` fills in %DATA%.
  page("report", "Chat Rat report",
    "This page is private to you: it is a file on your computer and is blocked from using the network. It holds message times and any names you added, but no message text.",
    { dataBlock: '<script type="application/json" id="data">%DATA%</script>\n' }),
  page("whatsapp", "Chat Rat for WhatsApp",
    "Choose a chat you exported from WhatsApp. It is read inside this page, which is blocked from using the network, so nothing is uploaded or saved. <a href=\"demo.html\">See a demo first</a>.",
    { importer: await readFile(`${root}src/web/import.html`, "utf8") }),
]);
await command();
