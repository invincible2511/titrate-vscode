// Starts a real VS Code with a throwaway profile and a stand-in for titrate, and runs suite.ts in it.
// `npm run test:vscode -- 1.100.0` tests that version; TITRATE_REAL=<path of titrate> tests against the real program.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import { buildSync } from "esbuild";
import { alive, installFake, until, WINDOWS, writeState } from "./fake.ts";

const root = path.dirname(import.meta.dirname);
const version = process.argv[2] ?? "stable";
const real = process.env.TITRATE_REAL ?? "";
// Short, because macOS allows few characters in the path of VS Code's own socket.
const box = fs.realpathSync.native(fs.mkdtempSync(path.join(WINDOWS || process.platform === "darwin" ? os.tmpdir() : "/tmp", "tv-")));
const at = (...parts: string[]) => path.join(box, ...parts);

for (const f of ["home", "one/.git", "one/src", "two/.git", "profile/User", "state", "temp"]) fs.mkdirSync(at(f), { recursive: true });
fs.writeFileSync(at("one/src/a.txt"), "text\n");
fs.writeFileSync(at("keys.js"), `process.stdin.setRawMode?.(true);
process.stdin.on("data", (d) => require("fs").appendFileSync(${JSON.stringify(at("typed.txt"))}, d));
`);
fs.writeFileSync(at("test.code-workspace"), JSON.stringify({ folders: [{ path: "one" }, { path: "one/src" }] }));
writeState(at("state"));
const command = real || installFake(at("bin"));
const system = WINDOWS ? "windows" : process.platform === "darwin" ? "osx" : "linux";
fs.writeFileSync(at("profile/User/settings.json"), JSON.stringify({
  "titrate.path": command,
  // The terminal's shell only writes down what is typed into it.
  [`terminal.integrated.profiles.${system}`]: { keys: { path: process.execPath, args: [at("keys.js")] } },
  [`terminal.integrated.defaultProfile.${system}`]: "keys",
  "terminal.integrated.allowChords": false,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "extensions.autoCheckUpdates": false,
  "workbench.startupEditor": "none",
  "chat.disableAIFeatures": true,
  "security.workspace.trust.startupPrompt": "never",
}));
// In the extension's folder, so that VS Code gives both the same API object and the suite can watch it.
const suite = path.join(root, ".vscode-test", `suite-${String(process.pid)}.cjs`);
buildSync({ entryPoints: [path.join(root, "test/suite.ts")], bundle: true, platform: "node", format: "cjs", external: ["vscode"],
  outfile: suite, define: { "import.meta.dirname": JSON.stringify(import.meta.dirname) }, logLevel: "error" });

const env = {
  FAKE_TITRATE: at("state"),
  TEST_BOX: box,
  TITRATE_REAL: real,
  HOME: at("home"), USERPROFILE: at("home"), APPDATA: at("home"), LOCALAPPDATA: at("home"), TEMP: at("temp"), TMP: at("temp"),
  XDG_CONFIG_HOME: at("home"), XDG_DATA_HOME: at("home"), XDG_CACHE_HOME: at("home"), XDG_STATE_HOME: at("home"),
};
if (real) {
  const run = (...args: string[]) => execFileSync(real, args, { cwd: at("one"), env: { ...process.env, ...env }, encoding: "utf8" });
  const key = /^Key: (\S+)/m.exec(run("coord", "join", "--name", "api"))?.[1] ?? "";
  run("coord", "claim", "src/a.txt", "--key", key);
}

try {
  const start = (enableWorkspaceTrust: boolean, more = {}) => runTests({
    enableWorkspaceTrust,
    version,
    extensionDevelopmentPath: root,
    extensionTestsPath: suite,
    extensionTestsEnv: { ...env, ...more },
    launchArgs: [at("test.code-workspace"), "--disable-extensions", "--disable-gpu",
      // the throwaway home has no keychain, and macOS would ask about that in a dialog that nobody answers
      "--use-inmemory-secretstorage",
      // a window that is covered or minimised must go on working
      "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
      `--user-data-dir=${at("profile")}`,
      `--extensions-dir=${at("extensions")}`],
  });
  if (!real) await start(true, { TEST_UNTRUSTED: "1" });
  await start(false);
  if (!real) {
    const pid = Number(fs.readFileSync(at("state/ui.pid"), "utf8"));
    await until("the dashboard ends with VS Code", () => !alive(pid), 15);
    console.log("ok: the dashboard ended with VS Code");
  }
} finally {
  fs.rmSync(suite, { force: true });
  await fs.promises.rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
