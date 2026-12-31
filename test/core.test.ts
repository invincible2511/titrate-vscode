import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, test } from "node:test";
import * as core from "../src/core.ts";
import { alive, installFake, until, WINDOWS, writeState } from "./fake.ts";

const box = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "titrate-test-")));
const folder = (...parts: string[]) => {
  const made = path.join(box, ...parts);
  fs.mkdirSync(made, { recursive: true });
  return made;
};
const PATIENT = 120_000; // for a busy computer
const nodeFolder = path.dirname(process.execPath);
const PATH = (...folders: string[]) => ({ PATH: [...folders, nodeFolder].join(path.delimiter) });
const link = (target: string, at: string) => { fs.symlinkSync(target, at, "junction"); };

// Not rmSync: in Node 22 that gives up at once when Windows still holds the folder of a program that was just ended.
after(() => fs.promises.rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));

describe("finding the command", () => {
  const home = folder("home");
  const project = folder("project");
  const find = (setting: string, env: NodeJS.ProcessEnv, workspace = [project]) => core.findCommand(setting, workspace, env, home);
  const isAt = (found: core.Found, where: string) => {
    assert.ok("command" in found, JSON.stringify(found));
    assert.ok([found.command.file, ...found.command.first].some((f) => core.isInside(where, f)), JSON.stringify(found));
  };

  test("nothing installed", () => {
    // The machine that runs this may have the real one in a fixed place, such as /usr/local/bin.
    if (WINDOWS) assert.deepEqual(find("", PATH(folder("empty"))), {});
  });
  test("on PATH, also in quotes and in a folder with spaces", () => {
    const at = folder("my programs");
    installFake(at);
    isAt(find("", PATH(at)), at);
    if (WINDOWS) isAt(find("", PATH(`"${at}"`)), at);
  });
  test("in a usual folder that is not on PATH", () => {
    const own = folder("home2");
    const at = WINDOWS ? path.join(own, "npm") : path.join(own, ".local", "bin");
    installFake(at);
    isAt(core.findCommand("", [], { ...PATH(), APPDATA: own }, own), at);
  });
  test("the setting comes first, and a wrong one is not skipped quietly", () => {
    const onPath = folder("on-path");
    const chosen = folder("chosen");
    installFake(onPath);
    isAt(find(installFake(chosen), PATH(onPath)), chosen);
    for (const wrong of [path.join(chosen, "gone"), chosen, "titrate", path.join(".", "titrate")]) {
      assert.match((find(wrong, PATH(onPath)) as { problem: string }).problem, /titrate\.path/);
    }
  });
  test("never from the open folder: PATH, the setting, a link, a relative entry", () => {
    const inside = folder("project", "bin");
    const file = installFake(inside);
    const problem = (found: core.Found) => (found as { problem?: string }).problem ?? "none";
    assert.match(problem(find("", PATH(inside))), /inside the open folder/);
    assert.match(problem(find(file, PATH())), /titrate\.path/);
    const alias = path.join(box, "alias");
    link(inside, alias);
    assert.match(problem(find("", PATH(alias))), /inside the open folder/);
    const before = process.cwd();
    process.chdir(project);
    try {
      const found = find("", PATH("bin", ".", ""));
      assert.ok(!("command" in found) || !core.isInside(project, found.command.file));
    } finally {
      process.chdir(before);
    }
  });
  test("one in the open folder does not hide a good one", () => {
    const good = folder("good");
    installFake(good);
    isAt(find("", PATH(path.join(project, "bin"), good)), good);
  });
  test("no network folders, and nothing that needs a shell", { skip: !WINDOWS }, () => {
    assert.deepEqual(find("", { PATH: "\\\\server\\share;\\bin;C:" }), {});
    const batch = folder("batch");
    fs.writeFileSync(path.join(batch, "titrate.cmd"), "@echo hello");
    assert.deepEqual(find("", PATH(batch)), {});
  });
  test("a file that may not be run is skipped", { skip: WINDOWS }, () => {
    const at = folder("not-executable");
    fs.chmodSync(installFake(at), 0o644);
    assert.match((find(path.join(at, "titrate"), {}) as { problem: string }).problem, /titrate\.path/);
  });
});

describe("version", () => {
  const ok = (text: string) => core.parseVersion(text)?.ok;
  test("0.10.0 or newer, development versions included", () => {
    for (const good of ["0.10.0", "0.10.0.dev0", "0.10.1", "0.11.0rc1", "1.0.0", "10.0.0"]) assert.equal(ok(`titrate ${good}\r\n`), true, good);
    for (const old of ["0.9.0", "0.9.99", "0.1.10", "0.0.0"]) assert.equal(ok(`titrate ${old}\n`), false, old);
  });
  test("titles and updates come with 0.11.0", () => {
    for (const [text, updates] of [["0.10.0", false], ["0.10.9", false], ["0.11.0", true], ["0.11.0.dev0", true], ["1.0.0", true]] as const) {
      assert.equal(core.parseVersion(`titrate ${text}`)?.updates, updates, text);
    }
  });
  test("anything else is not a version", () => {
    for (const bad of ["", "0.10.0", "titrate", "titrate 1", "titrate 1.2", "Python 3.12.1", "titrate 0.10.0 [x](command:y)", "x\ntitrate 0.10.0"]) {
      assert.equal(core.parseVersion(bad), undefined, bad);
    }
  });
});

describe("session names", () => {
  test("only Titrate's own shape", () => {
    for (const good of ["api", "cli-1", "a", "9", "a".repeat(32)]) assert.ok(core.isSessionName(good), good);
    const bad = ["", "-", "--yes", "-h", "a-", "a--b", "A", "a b", "a\n", "a;b", "a/b", "../a", "é", "a".repeat(33), 1, null, undefined, ["a"]];
    for (const name of bad) assert.ok(!core.isSessionName(name), JSON.stringify(name));
  });
});

describe("reading answers", () => {
  const good = {
    project: "c:/work/app", paused: false, unread: 0, wants: [], stopped: ["old", "--yes", 3], labels: { api: "Fix\nthe login", bare: 7 }, held: [{ id: "x", count: 3, at: 1 }],
    sessions: [
      { id: "1", name: "api", tool: "claude-code", started: 1, seen: 2, hooked: true, claims: [{ path: "src/a.ts", until: 5, reason: "x" }, { until: 1 }, 7] },
      { name: "--help", claims: [] }, null, "text", { name: 5 }, { name: "bare" },
    ],
  };
  test("without titles, a session is called by its tool and start", () => {
    const now = Math.floor(Date.now() / 1000);
    const started = [["claude-aaaa", "claude-code", now], ["claude-bbbb", "claude-code", now], ["cli-1", "", now], ["old", "codex", 86_400 * 40]] as const;
    const sessions = started.map(([name, tool, at]) => ({ name, tool, started: at, claims: [] }));
    const labels = core.parseStatus(JSON.stringify({ project: "p", sessions })).sessions.map((s) => s.label);
    assert.match(labels[0] ?? "", /^Claude Code, started \d{1,2}\D\d\d.* \(claude-aaaa\)$/);
    assert.match(labels[1] ?? "", /\(claude-bbbb\)$/);
    assert.match(labels[2] ?? "", /^AI session, started \d{1,2}\D\d\d[^(]*$/);
    assert.match(labels[3] ?? "", /^Codex, started .*(9|10|11)/); // the day too
  });
  test("status, leaving out what is damaged", () => {
    assert.deepEqual(core.parseStatus(JSON.stringify(good)), {
      project: "c:/work/app", paused: false, waiting: 1, wants: [], stopped: [{ name: "old", label: "old" }],
      sessions: [
        { name: "api", label: "Fix the login", tool: "claude-code", seen: 2, claims: [{ path: "src/a.ts", until: 5, reason: "x" }] },
        { name: "bare", label: "bare", tool: "", seen: 0, claims: [] },
      ],
    });
  });
  test("a file that two sessions want, each by its title", () => {
    const sessions = [{ name: "api" }, { name: "web" }];
    const held = [{ name: "api", path: "src" }, { name: "api", path: "src/a.ts" }, { name: "gone" }, 5];
    const wants = [{ name: "web", path: "src/a.ts", at: 1, held }, { name: "web", path: "b", held: [] }, { name: "--x", path: "c", held },
      { name: "web", path: 7, held }, { name: "web", path: "d" }, null];
    assert.deepEqual(core.parseStatus(JSON.stringify({ project: "p", sessions, wants, labels: { api: "Fix\nthe login" } })).wants,
      [{ path: "src/a.ts", names: ["web"], by: ["web"], holders: ["Fix the login"] }]);
    const two = [{ name: "web", path: "a", held }, { name: "cli", path: "a", held }];
    assert.deepEqual(core.parseStatus(JSON.stringify({ project: "p", sessions: [...sessions, { name: "cli" }], wants: two })).wants,
      [{ path: "a", names: ["web", "cli"], by: ["web", "cli"], holders: ["api"] }]);
    assert.deepEqual(core.parseStatus(JSON.stringify({ project: "p", sessions, wants: "none" })).wants, []);
  });
  test("an answer of another shape is an error with a plain message", () => {
    for (const bad of ["", "No sessions", "null", "[]", "{}", '{"project":1,"sessions":[]}', '{"project":"x","sessions":{}}', "{", '"x"']) {
      assert.throws(() => core.parseStatus(bad), /could not be read/, bad);
    }
    for (const read of [core.parseNotes, core.parseNoteText, core.parseNamespaces]) {
      for (const bad of ["", "{", "[]", "null", "{}", '{"items":1,"note":1,"visible":1}']) assert.throws(() => read(bad), /could not be read/);
    }
    for (const bad of ["", "{}", "null", "No skill"]) assert.throws(() => core.parseSkills(bad), /could not be read/);
  });
  test("odd times and far too many entries do no harm", () => {
    const many = { project: "x", sessions: Array.from({ length: 5000 }, (_, i) => ({ name: `s${String(i)}`, seen: i % 2 ? "soon" : 1e300, claims: "none" })) };
    const status = core.parseStatus(JSON.stringify(many));
    assert.equal(status.sessions.length, 500);
    assert.ok(status.sessions.every((s) => s.seen === 0 && s.claims.length === 0));
  });
  test("skills and notes", () => {
    assert.deepEqual(core.parseSkills('[{"name":"sql","summary":"Tune\\nit","path":"/x/SKILL.md"},{"name":""},4]'),
      [{ name: "sql", summary: "Tune it", path: "/x/SKILL.md" }]);
    assert.deepEqual(core.parseNotes('{"ok":true,"items":[{"id":"a","title":null,"snippet":"s","modified":"soon"},{"title":"no id"}]}'),
      [{ id: "a", title: "Untitled", snippet: "s", type: "", changed: 0 }]);
    assert.deepEqual(core.parseNotes('{"items":[{"id":"b","title":"T","type":"decision","modified":"1970-01-02T00:00:00+00:00"}]}'),
      [{ id: "b", title: "T", snippet: "", type: "decision", changed: 86400 }]);
  });
  test("text from sessions cannot hide anything or become a link or an icon", () => {
    assert.equal(core.plain("a\u202eb\u0000c\u200bd\r\ne"), "a b c d e");
    assert.equal(core.plain("[x](command:evil) $(flame)"), "[x] (command:evil) $ (flame)");
    assert.equal(core.plain("[x]\u200b(command:evil)"), "[x] (command:evil)");
    assert.equal(core.plain("y".repeat(5000)).length, 200);
    assert.equal(core.plain({ toString: () => "x" }), "");
  });
  test("only a dashboard address on this computer is opened", () => {
    const line = "Open this address within two minutes. It works once: http://127.0.0.1:8767/#enter=aB_-9\n";
    assert.equal(core.dashboardAddress(line), "http://127.0.0.1:8767/#enter=aB_-9");
    assert.equal(core.dashboardAddress(line.trim().slice(0, -2)), undefined); // still arriving
    for (const bad of ["http://127.0.0.1.evil.example/ ", "http://evil.example/ ", "http://127.0.0.1:1@evil.example/ ", "file:///etc/x "]) {
      assert.equal(core.dashboardAddress(bad), undefined, bad);
    }
  });
});

describe("claimed files", () => {
  const root = folder("app");
  const sub = folder("app", "sub");
  const outside = folder("outside");
  before(() => {
    fs.mkdirSync(path.join(root, ".git"));
    for (const f of [path.join(root, "a.ts"), path.join(sub, "b.ts"), path.join(outside, "c.ts")]) fs.writeFileSync(f, "");
    link(outside, path.join(root, "link"));
  });
  test("the project is the nearest folder with a .git", () => {
    assert.equal(core.projectRoot(sub), root);
    assert.equal(core.projectRoot(outside), outside);
  });
  test("inside the open folder only", () => {
    assert.deepEqual(core.claimed(root, "a.ts", [root]), { path: path.join(root, "a.ts"), isFolder: false });
    assert.deepEqual(core.claimed(root, "sub", [root]), { path: sub, isFolder: true });
    assert.deepEqual(core.claimed(root, "sub/b.ts", [sub]), { path: path.join(sub, "b.ts"), isFolder: false });
    const bad = ["../outside/c.ts", "link/c.ts", "gone.ts", "", ".", "..", path.join(outside, "c.ts"), "//server/share/x", "a.ts\u0000"];
    for (const claim of bad) assert.equal(core.claimed(root, claim, [root]), undefined, claim);
    assert.equal(core.claimed(root, "a.ts", [sub]), undefined);
  });
  test("spelled as on the disk", { skip: !WINDOWS }, () => {
    fs.writeFileSync(path.join(root, "Mixed.ts"), "");
    assert.equal(core.claimed(root, "mixed.ts", [root])?.path, path.join(root, "Mixed.ts"));
  });
  test("spelled as the user opened it when that is a link", () => {
    const alias = path.join(box, "app-alias");
    link(root, alias);
    assert.equal(core.claimed(core.projectRoot(alias), "a.ts", [alias])?.path, path.join(alias, "a.ts"));
  });
  test("a skill is a SKILL.md on this computer", () => {
    fs.writeFileSync(path.join(outside, "SKILL.md"), "");
    assert.ok(core.isSkillFile(path.join(outside, "SKILL.md")));
    for (const bad of ["SKILL.md", path.join(outside, "c.ts"), "\\\\server\\share\\SKILL.md", path.join(box, "SKILL.md")]) assert.ok(!core.isSkillFile(bad), bad);
  });
});

describe("running", () => {
  const state = folder("state");
  let command: core.Command;
  before(() => {
    process.env.FAKE_TITRATE = state;
    writeState(state);
    const found = core.findCommand(installFake(folder("run")), [], process.env, box);
    assert.ok("command" in found);
    command = found.command;
  });
  test("arguments arrive as they are, without a shell", async () => {
    const odd = ['a "b" c', "$(whoami)", "%PATH%", "a & b | c > d", "", "back\\", "é"];
    assert.deepEqual(JSON.parse(await core.run(command, ["echo", ...odd], box, PATIENT)), odd);
  });
  test("a failure says what Titrate said", async () => {
    await assert.rejects(core.run(command, ["coord", "stop", "nobody"], box, PATIENT), { message: "no session named 'nobody' in this project" });
  });
  test("a failed update shows Titrate's words, not the uv output before them", async () => {
    writeState(state, { update: "" });
    await assert.rejects(core.run(command, ["update", "--yes"], box, PATIENT), { message: "uv was not found; run this yourself: uv tool upgrade titrate-ai" });
  });
  test("a program that is gone", async () => {
    await assert.rejects(core.run({ file: path.join(box, "gone"), first: [] }, [], box), /could not be started/);
  });
  test("a command that hangs is ended", async () => {
    await assert.rejects(core.run(command, ["hang"], box, 3000), /did not answer within 3 seconds/);
  });
  test("a flood is cut off", async () => {
    await assert.rejects(core.run(command, ["flood"], box, PATIENT), /far more than expected/);
  });
  test("stopAll leaves nothing running", async () => {
    const child = core.start(command, ["ui"], box);
    await until("it runs", () => fs.existsSync(path.join(state, "ui.pid")));
    core.stopAll();
    await until("it ended", () => child.pid !== undefined && !alive(child.pid));
  });
});
