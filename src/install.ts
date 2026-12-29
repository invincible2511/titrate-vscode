// Installing Titrate for someone who has agreed to it, and removing it again. Nothing here needs VS Code, because the
// script that runs after the extension was removed uses it too.
import * as fs from "node:fs";
import * as path from "node:path";
import * as core from "./core.ts";

const WINDOWS = process.platform === "win32";
const LONG = 15 * 60_000; // downloads, perhaps on a slow line

/** What is kept on this computer about an installation by this extension. */
export interface Own {
  /** When the user agreed, and to which version of the extension. */
  agreed: string;
  extension: string;
  /** The programs, and a file inside Titrate's own folder that goes when that installation goes. */
  titrate: string;
  uv: string;
  mark: string;
  /** Whether the AI tools were connected too. */
  connected: boolean;
  /** Whether Titrate goes too when the extension is removed. The user can change it. */
  remove: boolean;
  /** The extension folders of the editors that have this one. */
  editors: string[];
  /** Where things are, for the script that runs without the settings of the user's shell. */
  env: Record<string, string>;
}

const PLACES = ["PATH", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME",
  "UV_TOOL_DIR", "UV_TOOL_BIN_DIR"];

export const placesIn = (env: NodeJS.ProcessEnv): Record<string, string> =>
  Object.fromEntries(PLACES.flatMap((name) => (env[name] ? [[name, env[name]]] : [])));

function settingsFolder(env: NodeJS.ProcessEnv, home: string): string {
  if (WINDOWS) return path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "titrate");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "titrate");
  return path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "titrate");
}

/** Not where XDG_CONFIG_HOME says: the script that runs later may not know about that. */
const ownFile = (env: NodeJS.ProcessEnv, home: string) =>
  path.join(settingsFolder({ ...env, XDG_CONFIG_HOME: undefined }, home), "vscode-extension.json");

/** Titrate's list of what it changed in other tools. There is none when every tool is disconnected. */
const isConnected = ({ env, home }: Place) => fs.existsSync(path.join(settingsFolder(env, home), "installed.json"));

/** Undefined when this extension did not install Titrate, when that Titrate is gone, or when nobody can tell. */
export function readOwn(env: NodeJS.ProcessEnv, home: string): Own | undefined {
  try {
    const own = JSON.parse(fs.readFileSync(ownFile(env, home), "utf8")) as Partial<Own> | null;
    const texts = [own?.agreed, own?.extension, own?.titrate, own?.uv, own?.mark];
    if (!own || !texts.every((t) => typeof t === "string") || typeof own.remove !== "boolean" || !Array.isArray(own.editors) ||
      typeof own.env !== "object") return undefined;
    return fs.readFileSync(own.mark ?? "", "utf8") === own.agreed ? own as Own : undefined;
  } catch {
    return undefined;
  }
}

export function writeOwn(own: Own | undefined, env: NodeJS.ProcessEnv, home: string): void {
  const file = ownFile(env, home);
  if (!own) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fresh = `${file}.${process.pid}`; // two windows may write at the same time
  fs.writeFileSync(fresh, JSON.stringify(own, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(fresh, file);
}

/** Deletes the record of a Titrate that went some other way. */
export function forgetGone(env: NodeJS.ProcessEnv, home: string): void {
  try {
    const { mark } = JSON.parse(fs.readFileSync(ownFile(env, home), "utf8")) as Own;
    if (!fs.existsSync(mark)) writeOwn(undefined, env, home);
  } catch {
    // there is none, or another window is writing it
  }
}

function findUv(workspace: string[], env: NodeJS.ProcessEnv, home: string): string | undefined {
  const usual = [env.UV_INSTALL_DIR, env.XDG_BIN_HOME, env.XDG_DATA_HOME && path.join(env.XDG_DATA_HOME, "..", "bin"),
    path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];
  return core.findProgram(WINDOWS ? "uv.exe" : "uv", usual, workspace, env);
}

/** uv's own installer, the same line as on its website. */
function uvInstaller({ workspace, env }: Place): [core.Command, string[], NodeJS.ProcessEnv] {
  if (!WINDOWS) {
    const get = "if command -v curl >/dev/null; then curl -LsSf $0; else wget -qO- $0; fi | sh";
    return [{ file: "/bin/sh", first: [] }, ["-c", get, "https://astral.sh/uv/install.sh"], { PATH: core.safePath(workspace, env) }];
  }
  const file = path.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return [{ file, first: [] }, ["-NoProfile", "-ExecutionPolicy", "ByPass", "-Command", "irm https://astral.sh/uv/install.ps1 | iex"],
    { PSModulePath: undefined }]; // PowerShell 7 leaves its own there, which this one cannot load
}

export interface Place { workspace: string[]; env: NodeJS.ProcessEnv; home: string }

/** Installs what is missing and connects the AI tools. `tell` hears each step, `log` what the programs print. Once the program
 *  is there this is written down, so that it can be removed again even if connecting the tools fails. */
export async function install(place: Place, about: Pick<Own, "extension" | "remove" | "editors">, tell: (step: string) => void,
  log: (text: string) => void): Promise<void> {
  const { workspace, env, home } = place;
  const run = async (name: string, command: core.Command, args: string[], more?: NodeJS.ProcessEnv) => {
    log(`> ${[command.file, ...command.first, ...args].join(" ")}\n`);
    return core.run(command, args, home, LONG, { name, log, env: more });
  };
  let uv = findUv(workspace, env, home);
  if (!uv) {
    tell("Installing uv, which installs Titrate...");
    await run("The uv installer", ...uvInstaller(place));
    uv = findUv(workspace, env, home);
    if (!uv) throw new Error("uv could not be installed. Check your internet connection.");
  }
  const tool = { file: uv, first: [] };
  const folder = path.join((await run("uv", tool, ["tool", "dir"])).trim(), "titrate-ai");
  // One that is here already, but was not found, stays the user's own.
  const before = readOwn(env, home);
  const ours = before !== undefined || (!fs.existsSync(path.join(folder, "uv-receipt.toml")) && !isConnected(place));
  tell("Installing Titrate...");
  await run("uv", tool, ["tool", "install", "--upgrade", "titrate-ai[mcp]"]);
  const bin = (await run("uv", tool, ["tool", "dir", "--bin"])).trim();
  const titrate = path.join(bin, WINDOWS ? "titrate.exe" : "titrate");
  const own: Own = {
    ...about, editors: [...new Set([...before?.editors ?? [], ...about.editors])], agreed: new Date().toISOString(), titrate, uv, mark: path.join(folder, "vscode-extension"), connected: false,
    env: placesIn(env),
  };
  if (ours) {
    fs.writeFileSync(own.mark, own.agreed);
    writeOwn(own, env, home);
  }
  tell("Connecting your AI tools...");
  await run("Titrate", { file: titrate, first: [] }, ["install", "--recommended", "--yes", "--exe", titrate]);
  if (ours) writeOwn({ ...own, connected: true }, env, home);
}

/** Windows cannot delete a program that runs, and uv would stop halfway. */
async function isFree(own: Own, seconds: number): Promise<boolean> {
  const programs = [own.titrate, path.join(path.dirname(own.mark), "Scripts", "python.exe")];
  const isBusy = (file: string) => {
    try {
      fs.closeSync(fs.openSync(file, "r+"));
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
  };
  for (const end = Date.now() + seconds * 1000; WINDOWS && programs.some(isBusy);) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return true;
}

/** Disconnects every AI tool first, so that none is left calling a program that is gone. Then the program. Notes always stay.
 *  `isWanted` is for when nobody can be asked to close anything: it waits for the programs to end, and then asks that again. */
export async function remove(place: Place, own: Own, { deleteData = false, isWanted }: { deleteData?: boolean; isWanted?: () => boolean },
  log: (text: string) => void): Promise<void> {
  const { workspace, env, home } = place;
  const uv = fs.existsSync(own.uv) ? own.uv : findUv(workspace, env, home);
  if (!uv) throw new Error("uv, which removes Titrate, was not found, so nothing was changed.");
  const busy = "Titrate is still in use. Close your AI tools and its dashboard, then try again.";
  if (!isWanted && !(await isFree(own, 10))) throw new Error(busy);
  await core.run({ file: own.titrate, first: [] }, ["uninstall", deleteData ? "--delete-data" : "--keep-data", "--yes"], home, 5 * 60_000, { name: "Titrate", log });
  if (isConnected(place)) throw new Error("Not every AI tool could be disconnected, so Titrate was not removed.");
  writeOwn({ ...own, connected: false }, env, home); // still ours, should the rest fail
  if (!(await isFree(own, isWanted ? 600 : 10))) throw new Error(busy);
  const now = readOwn(env, home); // the user may have installed it again meanwhile
  if (now?.agreed !== own.agreed || now.connected || isWanted?.() === false) return;
  await core.run({ file: uv, first: [] }, ["tool", "uninstall", "titrate-ai"], home, 5 * 60_000, { name: "uv", log });
  writeOwn(undefined, env, home);
}

/** Whether an editor has the extension in any of its profiles. When that cannot be read, it counts as there. */
export function isIn(editor: string, id: string): boolean {
  let folders: string[];
  try {
    folders = fs.readdirSync(editor).map((f) => f.toLowerCase()).filter((f) => f.startsWith(`${id}-`));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
  if (!folders.length) return false;
  try { // what was removed is listed here until its folder is deleted
    const gone = Object.keys(JSON.parse(fs.readFileSync(path.join(editor, ".obsolete"), "utf8")) as object).map((f) => f.toLowerCase());
    return folders.some((f) => !gone.includes(f));
  } catch {
    return true;
  }
}

/** The extension folders of all editors like VS Code on this computer: ~/.vscode/extensions, ~/.cursor/extensions and so on. */
export function editorsIn(home: string): string[] {
  return fs.readdirSync(home).filter((f) => f.startsWith(".")).map((f) => path.join(home, f, "extensions")).filter((f) => fs.existsSync(f));
}
