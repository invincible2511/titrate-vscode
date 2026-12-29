import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { editorsIn, forgetGone, install, isIn, readOwn, remove, writeOwn } from "../src/install.ts";
import { until, WINDOWS } from "./fake.ts";

const box = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "titrate-install-")));
const home = path.join(box, "home");
const bin = path.join(home, ".local", "bin");
const log = path.join(box, "asked.txt");
const exe = (name: string) => path.join(bin, WINDOWS ? `${name}.exe` : name);
const settings = process.platform === "darwin" ? path.join(home, "Library", "Application Support", "titrate") : path.join(home, "config", "titrate");
// Only stand-ins are on this PATH: the computer that runs this may have a real Titrate.
const env: NodeJS.ProcessEnv = {
  PATH: bin, HOME: home, USERPROFILE: home, APPDATA: path.join(home, "config"), XDG_CONFIG_HOME: path.join(home, "config"),
  FAKE_TOOLS: log, FAKE_PROGRAM: path.join(box, "program"), FAKE_LIST: path.join(settings, "installed.json"),
  NODE_OPTIONS: `--require "${path.join(import.meta.dirname, "fake-tools.cjs").replaceAll("\\", "/")}"`,
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
};
const place = { workspace: [], env, home };
const about = { extension: "0.2.0", remove: true, editors: [path.join(box, "editor")] };
const asked = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
const quiet = () => undefined;
const own = () => readOwn(env, home);
const uninstalled = ["titrate uninstall --keep-data --yes", "uv tool uninstall titrate-ai"];

/** What the user does in a terminal. */
const uv = (...args: string[]) => execFileSync(exe("uv"), ["tool", ...args, "titrate-ai"], { env });
async function installed(more: Partial<typeof about> = {}) {
  await install(place, { ...about, ...more }, quiet, quiet);
  fs.rmSync(log);
  const now = own();
  assert.ok(now);
  return now;
}

const old = { ...process.env };
before(() => {
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(process.execPath, exe("uv"));
  fs.copyFileSync(process.execPath, path.join(box, "program")); // Windows cannot delete a link to one that runs
  Object.assign(process.env, env); // programs get the environment of VS Code
});
beforeEach(() => {
  delete process.env.FAKE_FAILS;
  delete process.env.FAKE_STUCK;
  for (const f of [log, exe("titrate"), path.join(box, "tools"), path.join(home, "config"), settings, path.join(home, ".config")]) {
    fs.rmSync(f, { recursive: true, force: true });
  }
});
after(async () => {
  process.env = old;
  await fs.promises.rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

describe("installing", () => {
  test("installs, then connects the tools", async () => {
    const steps: string[] = [];
    await install(place, about, (s) => steps.push(s), quiet);
    assert.deepEqual(asked(), ["uv tool dir", "uv tool install --upgrade titrate-ai[mcp]", "uv tool dir --bin",
      `titrate install --recommended --yes --exe ${exe("titrate")}`]);
    assert.deepEqual(steps, ["Installing Titrate...", "Connecting your AI tools..."]);
    const now = own();
    assert.deepEqual([now?.titrate, now?.uv, now?.connected, now?.env.PATH, now?.editors], [exe("titrate"), exe("uv"), true, bin, about.editors]);
  });
  test("a failure says why, and nothing is counted as installed", async () => {
    process.env.FAKE_FAILS = "uv tool install";
    await assert.rejects(install(place, about, quiet, quiet), /no internet/);
    assert.equal(own(), undefined);
  });
  test("when only connecting fails, a second try finishes it", async () => {
    process.env.FAKE_FAILS = "titrate install";
    await assert.rejects(install(place, about, quiet, quiet), /no internet/);
    assert.equal(own()?.connected, false);
    delete process.env.FAKE_FAILS;
    assert.equal((await installed()).connected, true);
  });
  test("a Titrate that was here already, but was not found, stays the user's own", async () => {
    uv("install");
    await install(place, about, quiet, quiet);
    assert.equal(own(), undefined);
    uv("uninstall"); // now one from elsewhere, which has connected the tools
    await install(place, about, quiet, quiet);
    assert.equal(own(), undefined);
  });
});

describe("removing", () => {
  test("disconnects the tools before the program goes", async () => {
    await remove(place, await installed(), {}, quiet);
    assert.deepEqual([asked(), own()], [uninstalled, undefined]);
  });
  test("the program stays when a tool could not be disconnected", async () => {
    const now = await installed();
    process.env.FAKE_STUCK = "1";
    await assert.rejects(remove(place, now, { deleteData: true }, quiet), /Not every AI tool/);
    assert.deepEqual(asked(), ["titrate uninstall --delete-data --yes"]);
    assert.ok(own());
  });
  test("when uv fails, it can be tried again", async () => {
    const now = await installed();
    process.env.FAKE_FAILS = "uv tool uninstall";
    await assert.rejects(remove(place, now, {}, quiet), /no internet/);
    assert.equal(own()?.connected, false);
    delete process.env.FAKE_FAILS;
    await remove(place, now, {}, quiet);
    assert.equal(own(), undefined);
  });
  test("nothing changes while Titrate is running", { skip: !WINDOWS }, async () => {
    const now = await installed();
    const running = spawn(exe("titrate"), ["-e", "setTimeout(() => {}, 60000)"], { env: { ...env, FAKE_TOOLS: "" } });
    try {
      await once(running, "spawn");
      await assert.rejects(remove(place, now, {}, quiet), /still in use/);
      assert.deepEqual([asked(), own()?.connected], [[], true]);
    } finally {
      running.kill();
      await once(running, "exit");
    }
  });
  test("one that the user installed later in the same place is not ours", async () => {
    await installed();
    forgetGone(env, home);
    assert.ok(own());
    uv("uninstall");
    uv("install");
    assert.ok(fs.existsSync(exe("titrate")));
    assert.equal(own(), undefined);
    forgetGone(env, home);
    assert.deepEqual(fs.readdirSync(home, { recursive: true, encoding: "utf8" }).filter((f) => f.includes("vscode-extension")), []);
  });
  test("the program stays when the extension is back meanwhile", async () => {
    await remove(place, await installed(), { isWanted: () => false }, quiet);
    assert.deepEqual([asked(), own()?.connected], [uninstalled.slice(0, 1), false]);
  });
  test("the program stays when it was installed again during the wait", { skip: !WINDOWS }, async () => {
    const now = await installed();
    const running = spawn(exe("titrate"), ["-e", "setTimeout(() => {}, 60000)"], { env: { ...env, FAKE_TOOLS: "" } });
    await once(running, "spawn");
    const removing = remove(place, now, { isWanted: () => true }, quiet);
    await until("the tools are disconnected", () => own()?.connected === false, 60);
    fs.writeFileSync(now.mark, "later");
    writeOwn({ ...now, agreed: "later" }, env, home);
    running.kill();
    await removing;
    assert.deepEqual([asked(), own()?.agreed], [uninstalled.slice(0, 1), "later"]);
  });
  test("a uv that has moved is found again, and without one nothing changes", async () => {
    const now = await installed();
    // elsewhere, the usual folders of this computer may have one
    if (WINDOWS) await assert.rejects(remove({ ...place, env: { ...env, PATH: "" }, home: path.join(box, "empty") }, { ...now, uv: exe("moved") }, {}, quiet), /uv.*not found/);
    assert.deepEqual(asked(), []);
    await remove(place, { ...now, uv: exe("moved") }, {}, quiet);
    assert.deepEqual(asked(), uninstalled);
  });
  test("a damaged record counts as none", async () => {
    await installed();
    const file = fs.readdirSync(home, { recursive: true, encoding: "utf8" }).find((f) => f.endsWith("vscode-extension.json")) ?? "";
    for (const text of ["", "null", "[]", '{"agreed":1}']) {
      fs.writeFileSync(path.join(home, file), text);
      assert.equal(own(), undefined);
    }
  });
});

describe("after the extension was removed", () => {
  const ID = "invincible2511.titrate";
  const editor = (name: string, versions: string[], obsolete?: string) => {
    const folder = path.join(box, name);
    fs.rmSync(folder, { recursive: true, force: true });
    for (const v of ["x.y-1.0.0", ...versions]) fs.mkdirSync(path.join(folder, v), { recursive: true });
    if (obsolete !== undefined) fs.writeFileSync(path.join(folder, ".obsolete"), obsolete);
    return folder;
  };
  /** Runs the script, and waits until the process it leaves behind has had time to act. */
  const script = async (seconds: number) => {
    execFileSync(process.execPath, [path.join(import.meta.dirname, "../src/uninstall.ts")], { env });
    await new Promise((r) => setTimeout(r, seconds * 1000));
  };

  test("the Titrate that the extension installed goes too", async () => {
    await installed({ editors: [editor("editor", [`${ID}-0.2.0`], `{"${ID}-0.2.0":true}`)] });
    await script(0);
    await until("the program is gone", () => !fs.existsSync(exe("titrate")) && !own(), 60);
    assert.deepEqual(asked(), uninstalled);
  });
  test("it stays when the user wants to keep it, and one that is not ours stays too", async () => {
    await installed({ remove: false, editors: [editor("editor", [])] });
    await script(0);
    await until("it is no longer ours", () => !own(), 60);
    await script(2);
    assert.deepEqual(asked(), []);
  });
  test("it stays while another editor has the extension", async () => {
    await installed({ editors: [editor("editor", [])] });
    editor("home/.other/extensions", [`${ID}-0.2.0`]);
    await script(8);
    assert.deepEqual([asked(), own()?.connected], [[], true]);
    fs.rmSync(path.join(home, ".other"), { recursive: true });
  });
  test("which editors have it", () => {
    assert.equal(isIn(editor("e", []), ID), false);
    assert.equal(isIn(path.join(box, "nowhere"), ID), false);
    assert.equal(isIn(editor("e", ["Invincible2511.titrate-0.2.0"]), ID), true);
    assert.equal(isIn(editor("e", [`${ID}-0.1.0`, `${ID}-0.2.0`], `{"${ID}-0.1.0":true}`), ID), true); // an update
    assert.equal(isIn(editor("e", [`${ID}-0.2.0`], `{"${ID}-0.2.0":true}`), ID), false);
    assert.equal(isIn(editor("e", [`${ID}-0.2.0`], "{half"), ID), true); // cannot be read
    const folder = editor("home/.code/extensions", []);
    assert.deepEqual(editorsIn(home), [folder]);
    fs.rmSync(path.dirname(folder), { recursive: true });
  });
});
