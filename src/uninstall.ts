// VS Code runs this once the extension was removed and VS Code was started again. It cannot ask anything, and it is ended
// after five seconds, so the work goes on in a process of its own.
import { spawn } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { editorsIn, isIn, readOwn, remove, writeOwn } from "./install.ts";

const ID = "invincible2511.titrate";
const home = os.homedir();

async function clean(): Promise<void> {
  const own = readOwn(process.env, home);
  if (!own) return; // Titrate was here before the extension, or is gone
  const isStillIn = () => [...own.editors, ...editorsIn(home)].some((e) => isIn(e, ID));
  for (let tries = 0; isStillIn(); tries++) {
    if (tries === 5) return; // the last editor to lose the extension does it
    await new Promise((r) => setTimeout(r, 1000)); // VS Code may be writing its list
  }
  if (!own.remove) {
    writeOwn(undefined, process.env, home);
    return;
  }
  const PATH = [own.env.PATH, process.env.PATH].filter(Boolean).join(path.delimiter);
  Object.assign(process.env, own.env, { PATH });
  await remove({ workspace: [], env: process.env, home }, own, { isWanted: () => !isStillIn() }, () => undefined);
}

if (process.argv.includes("--clean")) {
  process.send?.("ready"); // this file has been read, so the extension's folder may go
  process.disconnect();
  clean().catch(() => { process.exitCode = 1; });
} else {
  const child = spawn(process.execPath, [path.resolve(process.argv[1] ?? ""), "--clean"], {
    cwd: home, detached: true, windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.once("message", () => { child.unref(); child.disconnect(); });
}
