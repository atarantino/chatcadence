import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { guide, Stopped } from "./guide.ts";
import { run, type Output } from "./run.ts";

const output: Output = {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
};

/** Without a command, asks questions, but only when someone is there to answer them. */
export async function start(args: string[]): Promise<number> {
  if (args.length || !process.stdin.isTTY || !process.stdout.isTTY) return run(args, output);
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  let stop = () => {}, stopped = false;
  lines.on("close", () => { stopped = true; stop(); });
  try {
    return await guide({
      ...output, terminal: terminalName(process.env["TERM_PROGRAM"]),
      ask: (question) => new Promise((resolve, reject) => {
        stop = () => reject(new Stopped());
        if (stopped) stop();
        else lines.question(question, resolve);
      }),
      open: (target) => {
        try {
          execFileSync("/usr/bin/open", [target], { stdio: "ignore" });
        } catch {
          output.out(`Open this yourself: ${target}`);
        }
      },
    });
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    output.out("\nStopped.");
    return 130;
  } finally {
    lines.close();
  }
}

/** The name to look for under Full Disk Access. */
function terminalName(program = ""): string | undefined {
  return { Apple_Terminal: "Terminal", "iTerm.app": "iTerm", vscode: "your code editor", ghostty: "Ghostty", WarpTerminal: "Warp" }[program];
}
