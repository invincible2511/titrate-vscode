// Everything that does not need VS Code: finding and running `titrate`, and reading what it prints.
// What it prints holds text written by AI sessions, so it is checked and cleaned here before anything shows or uses it.
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const WINDOWS = process.platform === "win32";
const MINIMUM = [0, 10, 0];
const UPDATES = [0, 11, 0]; // the first that sends session titles and can update itself
export const MINIMUM_TEXT = MINIMUM.join(".");

/** A program and the arguments that always come first, which are there only when node has to run a script. */
export interface Command {
  file: string;
  first: string[];
}

export type Found = { command: Command } | { problem?: string };

// ---- Finding the command

export function findCommand(setting: string, workspace: string[], env: NodeJS.ProcessEnv, home: string): Found {
  if (setting) {
    const command = usable(setting) && !isInAny(workspace, setting) ? asCommand(setting, workspace, env) : undefined;
    return command ? { command } : { problem: `The titrate.path setting cannot be used: ${plain(setting)}` };
  }
  let skipped = "";
  for (const folder of new Set([...pathFolders(env), ...usualFolders(env, home)])) {
    for (const name of WINDOWS ? ["titrate.exe", "titrate.cmd"] : ["titrate"]) {
      const file = path.join(folder, name);
      if (!usable(file)) continue;
      if (isInAny(workspace, file)) {
        skipped = file;
        continue;
      }
      const command = asCommand(file, workspace, env);
      if (command) return { command };
    }
  }
  return skipped
    ? { problem: `Titrate was found at ${plain(skipped)}, but programs inside the open folder are not run. Set titrate.path to a copy outside it.` }
    : {};
}

/** Another program, on PATH or in the usual folders given, but never one that lies in the open folder. */
export function findProgram(name: string, usual: (string | undefined)[], workspace: string[], env: NodeJS.ProcessEnv): string | undefined {
  const folders = [...pathFolders(env), ...usual.filter((f) => f !== undefined).filter(isLocal)];
  return folders.map((f) => path.join(f, name)).find((f) => usable(f) && !isInAny(workspace, f));
}

/** PATH without the open folder and anything in it. */
export function safePath(workspace: string[], env: NodeJS.ProcessEnv): string {
  return pathFolders(env).filter((f) => !workspace.includes(f) && !isInAny(workspace, f)).join(path.delimiter);
}

/** Absolute folders only: a relative one would mean a folder of the project. A network folder could ask for a sign-in. */
function pathFolders(env: NodeJS.ProcessEnv): string[] {
  return (env.PATH ?? "").split(path.delimiter).map((f) => f.replace(/^"(.*)"$/, "$1")).filter(isLocal);
}

function usualFolders(env: NodeJS.ProcessEnv, home: string): string[] {
  const places = WINDOWS
    ? [
        path.join(home, ".local", "bin"), // uv and pipx
        path.join(env.SCOOP || path.join(home, "scoop"), "shims"),
        path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "npm"),
      ]
    : [
        path.join(home, ".local", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/home/linuxbrew/.linuxbrew/bin",
        path.join(home, ".npm-global", "bin"),
      ];
  return [env.UV_TOOL_BIN_DIR, env.XDG_BIN_HOME, env.PIPX_BIN_DIR, ...places].filter((f) => f !== undefined).filter(isLocal);
}

function isLocal(file: string): boolean {
  return WINDOWS ? /^[a-z]:[\\/]/i.test(file) : path.isAbsolute(file);
}

function usable(file: string): boolean {
  try {
    if (!WINDOWS) fs.accessSync(file, fs.constants.X_OK);
  } catch {
    return false;
  }
  return isLocal(file) && look(file)?.isFile() === true;
}

function look(file: string): fs.Stats | undefined {
  try {
    return fs.statSync(file);
  } catch {
    return undefined;
  }
}

function asCommand(file: string, workspace: string[], env: NodeJS.ProcessEnv): Command | undefined {
  if (!WINDOWS || /\.exe$/i.test(file)) return { file, first: [] };
  // npm makes a batch file, which only a shell can run, so node is given the script behind it instead.
  const folder = path.dirname(file);
  const script = path.join(folder, "node_modules", "titrate-ai", "bin", "titrate.js");
  const node = [folder, ...pathFolders(env)].map((f) => path.join(f, "node.exe")).find((f) => usable(f) && !isInAny(workspace, f));
  return /\.cmd$/i.test(file) && usable(script) && node ? { file: node, first: [script] } : undefined;
}

// ---- Paths

export function isInside(folder: string, file: string): boolean {
  const rest = path.relative(folder, file);
  return rest !== "" && rest !== ".." && !rest.startsWith(".." + path.sep) && !path.isAbsolute(rest);
}

function real(file: string): string {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return file;
  }
}

/** Whether a file is in one of the folders, as written or once links are followed. */
function isInAny(folders: string[], file: string): boolean {
  return folders.some((f) => isInside(f, file) || isInside(real(f), real(file)));
}

/** Titrate's idea of a project: the nearest folder with a .git in it, or the folder itself. */
export function projectRoot(folder: string): string {
  const start = real(folder);
  for (let at = start; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, ".git"))) return at;
    if (at === path.dirname(at)) return start;
  }
}

/** Where a claimed path is, spelled as in the open folder that holds it; undefined when it is missing or outside them all. */
export function claimed(root: string, claim: string, workspace: string[]): { path: string; isFolder: boolean } | undefined {
  const file = path.join(root, claim);
  for (const folder of workspace) {
    const base = real(folder);
    if (!isInside(base, file)) continue; // before the disk is touched
    const target = real(file);
    const info = isInside(base, target) ? look(target) : undefined;
    if (info) return { path: path.join(folder, path.relative(base, target)), isFolder: info.isDirectory() };
  }
  return undefined;
}

export function isSkillFile(file: string): boolean {
  return isLocal(file) && path.basename(file) === "SKILL.md" && look(file)?.isFile() === true;
}

// ---- Running it

const TIMEOUT = 30_000; // long, because the computer may be busy with builds of several sessions
const MAX_OUTPUT = 8 * 1024 * 1024;
const running = new Set<ChildProcess>();

export function start(command: Command, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): ChildProcess {
  const child = spawn(command.file, [...command.first, ...args], {
    cwd,
    windowsHide: true,
    // On Windows the programs a killed launcher started end with it. Elsewhere they need a group that can be ended.
    detached: !WINDOWS,
    stdio: ["ignore", "pipe", "pipe"],
    // Without this, Windows looks for programs in the current folder first.
    env: { ...process.env, ...env, NoDefaultCurrentDirectoryInExePath: "1" },
  });
  running.add(child);
  child.once("exit", () => running.delete(child));
  child.once("error", () => running.delete(child));
  return child;
}

export function stop(child: ChildProcess): void {
  try {
    if (WINDOWS || child.pid === undefined) child.kill();
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // it has ended already
  }
}

export function stopAll(): void {
  running.forEach(stop);
}

/** What the command printed. A failure, a timeout or far too much output is an Error with one clean line for the user. */
export function run(command: Command, args: string[], cwd: string, timeout = TIMEOUT,
  { name = "Titrate", log, env }: { name?: string; log?: (text: string) => void; env?: NodeJS.ProcessEnv } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = start(command, args, cwd, env);
    let size = 0;
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const end = (problem?: string) => {
      clearTimeout(timer);
      if (problem === undefined) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new Error(problem));
    };
    const giveUp = (problem: string) => {
      stop(child);
      end(problem);
    };
    const timer = setTimeout(() => giveUp(`${name} did not answer within ${timeout / 1000} seconds.`), timeout);
    const keep = (parts: Buffer[]) => (data: Buffer) => {
      size += data.length;
      log?.(data.toString("utf8"));
      if (size > MAX_OUTPUT) giveUp(`${name} printed far more than expected.`);
      else parts.push(data);
    };
    child.stdout?.on("data", keep(out));
    child.stderr?.on("data", keep(err));
    child.once("error", (error) => end(`${name} could not be started: ${plain(error.message)}`));
    child.once("close", (code) => {
      if (code === 0) {
        end();
        return;
      }
      const errors = Buffer.concat(err).toString("utf8");
      // what uv or npm printed on the way comes before Titrate's own words
      const said = plain(errors.split("\n").find((l) => l.startsWith("titrate: "))?.slice(9) ?? errors);
      // `titrate memory read` explains itself in its JSON
      end(said || jsonError(Buffer.concat(out).toString("utf8")) || `${name} stopped with code ${String(code)}.`);
    });
  });
}

function jsonError(text: string): string {
  try {
    const data: unknown = JSON.parse(text);
    return isRecord(data) ? plain(data.error) : "";
  } catch {
    return "";
  }
}

// ---- Reading what it prints

export interface Session {
  name: string;
  /** What to show a person: its title, or its tool and start time. */
  label: string;
  tool: string;
  seen: number;
  claims: { path: string; until: number; reason: string }[];
}

export interface Status {
  project: string;
  sessions: Session[];
  /** Sessions the user put out. Purge still finds them. */
  stopped: { name: string; label: string }[];
  /** Files that sessions want while others hold them, each file once. */
  wants: Want[];
  paused: boolean;
  /** Heavy commands held back on this computer, whatever the project. */
  waiting: number;
}

export interface Want {
  path: string;
  /** Short names of those who want it, for telling a new clash from a known one. */
  names: string[];
  /** Their labels, and the labels of those who hold it. */
  by: string[];
  holders: string[];
}

export interface Skill {
  name: string;
  summary: string;
  path?: string;
}

export interface Note {
  id: string;
  title: string;
  /** From a search. The list of the newest notes has a type and a time instead. */
  snippet: string;
  type: string;
  changed: number;
}

const UNREADABLE = "Titrate's answer could not be read.";

/** The version, whether it is new enough, and whether it has titles and can update itself. A development version counts as the
 *  release it leads to. */
export function parseVersion(text: string): { text: string; ok: boolean; updates: boolean } | undefined {
  const match = /^titrate ((\d{1,6})\.(\d{1,6})\.(\d{1,6})[\w.+-]{0,30})\s*$/.exec(text);
  if (!match?.[1]) return undefined;
  const numbers = match.slice(2, 5).map(Number);
  const isFrom = (least: number[]) => {
    const differs = numbers.findIndex((n, i) => n !== least[i]);
    return differs < 0 || (numbers[differs] ?? 0) > (least[differs] ?? 0);
  };
  return { text: match[1], ok: isFrom(MINIMUM), updates: isFrom(UPDATES) };
}

/** Titrate's own rule for session names. None can be mistaken for an option. */
export function isSessionName(name: unknown): name is string {
  return typeof name === "string" && name.length <= 32 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
}

function label(labels: unknown, name: string, otherwise = name): string {
  return (isRecord(labels) && Object.hasOwn(labels, name) && plain(labels[name], 120)) || otherwise;
}

/** For Titrate before 0.11.0, which has no labels: "Claude Code, started 12:12". */
function toolAndStart(tool: string, started: number, name: string): string {
  if (!started) return name;
  const words = tool.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  const at = new Date(started * 1000);
  const day: Intl.DateTimeFormatOptions = at.toDateString() === new Date().toDateString() ? {} : { day: "numeric", month: "short" };
  return `${words || "AI session"}, started ${at.toLocaleString([], { ...day, hour: "2-digit", minute: "2-digit" })}`;
}

/** The short name goes with a label that two sessions share. */
function distinct(sessions: Session[]): Session[] {
  return sessions.map((s) => (sessions.some((o) => o !== s && o.label === s.label) ? { ...s, label: `${s.label} (${s.name})` } : s));
}

export function parseStatus(text: string): Status {
  const data = parse(text);
  if (!isRecord(data) || typeof data.project !== "string" || !Array.isArray(data.sessions)) throw new Error(UNREADABLE);
  const sessions = distinct(records(data.sessions).flatMap((s) =>
    isSessionName(s.name)
      ? [{
          name: s.name,
          label: label(data.labels, s.name, toolAndStart(plain(s.tool, 40), time(s.started), s.name)),
          tool: plain(s.tool, 40),
          seen: time(s.seen),
          claims: records(s.claims).flatMap((c) =>
            typeof c.path === "string" && c.path ? [{ path: c.path, until: time(c.until), reason: plain(c.reason) }] : []),
        }]
      : []));
  const called = (name: unknown) => sessions.find((s) => s.name === name)?.label;
  const wants = new Map<string, Want>();
  for (const w of records(data.wants)) {
    const by = called(w.name);
    const holders = records(w.held).flatMap((h) => called(h.name) ?? []);
    if (typeof w.name !== "string" || typeof w.path !== "string" || !w.path || !by || !holders.length) continue;
    const known = wants.get(w.path);
    wants.set(w.path, {
      path: w.path,
      names: [...(known?.names ?? []), w.name],
      by: [...(known?.by ?? []), by],
      holders: [...new Set([...(known?.holders ?? []), ...holders])],
    });
  }
  return {
    project: data.project,
    sessions,
    wants: [...wants.values()],
    stopped: Array.isArray(data.stopped) ? data.stopped.filter(isSessionName).map((name) => ({ name, label: label(data.labels, name) })) : [],
    paused: data.paused === true,
    waiting: Array.isArray(data.held) ? data.held.length : 0,
  };
}

export function parseSkills(text: string): Skill[] {
  const data = parse(text);
  if (!Array.isArray(data)) throw new Error(UNREADABLE);
  return records(data).flatMap((s) =>
    typeof s.name === "string" && s.name
      ? [{ name: plain(s.name), summary: plain(s.summary, 400), ...(typeof s.path === "string" ? { path: s.path } : {}) }]
      : []);
}

export function parseNotes(text: string): Note[] {
  const data = parse(text);
  if (!isRecord(data) || !Array.isArray(data.items)) throw new Error(UNREADABLE);
  return records(data.items).flatMap((n) =>
    typeof n.id === "string" && n.id ? [{
        id: n.id, title: plain(n.title) || "Untitled", snippet: plain(n.snippet, 400), type: plain(n.type, 40),
        changed: typeof n.modified === "string" ? time(Date.parse(n.modified) / 1000) : 0,
      }]
      : []);
}

export function parseNoteText(text: string): string {
  const data = parse(text);
  if (!isRecord(data) || !isRecord(data.note) || typeof data.note.text !== "string") throw new Error(UNREADABLE);
  return data.note.text;
}

/** The namespaces whose notes belong to a folder, from `titrate memory where`. */
export function parseNamespaces(text: string): string[] {
  const data = parse(text);
  if (!isRecord(data) || !Array.isArray(data.visible)) throw new Error(UNREADABLE);
  return data.visible.filter((n) => typeof n === "string");
}

/** The address `titrate ui` prints when it could not open a browser itself. */
export function dashboardAddress(text: string): string | undefined {
  return /(?:^|\s)(http:\/\/127\.0\.0\.1:\d{1,5}\/[\w#=&?/-]*)\s/.exec(text)?.[1];
}

/** Text from outside as one line that VS Code shows as it is: no hidden characters, links or icons. */
export function plain(text: unknown, max = 200): string {
  if (typeof text !== "string") return "";
  const line = text
    .slice(0, max * 4)
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .replace(/\]\(/g, "] (")
    .replace(/\$\(/g, "$ (")
    .trim();
  return line.length > max ? line.slice(0, max - 3) + "..." : line;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(UNREADABLE);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** At most 500, so a damaged answer cannot fill the panel. */
function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord).slice(0, 500) : [];
}

function time(value: unknown): number {
  return typeof value === "number" && value >= 0 && value < 3e10 ? value : 0;
}
