import * as fs from "node:fs";
import * as path from "node:path";

export const WINDOWS = process.platform === "win32";

/** Puts the stand-in where npm would put titrate, and returns the path of the command. */
export function installFake(folder: string): string {
  const script = path.join(import.meta.dirname, "fake-titrate.cjs");
  const file = path.join(folder, WINDOWS ? "titrate.cmd" : "titrate");
  const target = WINDOWS ? path.join(folder, "node_modules", "titrate-ai", "bin", "titrate.js") : file;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(script, target);
  if (WINDOWS) fs.writeFileSync(file, "@exit /b 1\r\n"); // never run: only its name counts
  else fs.chmodSync(file, 0o755);
  return file;
}

export function claims(...paths: string[]) {
  const until = Date.now() / 1000 + 1800;
  return paths.map((p) => ({ path: p, until, reason: "" }));
}

export function writeState(folder: string, change: object = {}): void {
  fs.mkdirSync(folder, { recursive: true });
  const seen = Date.now() / 1000;
  const state = {
    version: "titrate 0.10.0.dev0",
    status: { sessions: [{ name: "api", tool: "claude-code", seen, claims: claims("src/a.txt") }], stopped: [], paused: false, held: [] },
    skills: [{ name: "sql-pro", summary: "Tunes SQL queries", path: path.join(folder, "SKILL.md") }],
    ...change,
  };
  fs.writeFileSync(path.join(folder, "state.json"), JSON.stringify(state));
  fs.writeFileSync(path.join(folder, "SKILL.md"), "# SQL\n");
}

export function calls(folder: string): { args: string[]; cwd: string }[] {
  const file = path.join(folder, "calls.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; cwd: string });
}

export async function until(what: string, test: () => boolean | Promise<boolean>, seconds = 120): Promise<void> {
  const end = Date.now() + seconds * 1000;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`Waited ${seconds} seconds in vain: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
