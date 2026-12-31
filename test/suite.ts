// Runs inside VS Code, started by vscode.ts.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Shown } from "../src/extension.ts";
import { readOwn, writeOwn } from "../src/install.ts";
import { calls, claims, until, writeState } from "./fake.ts";

const box = process.env.TEST_BOX ?? "";
const real = process.env.TITRATE_REAL ?? "";
const state = path.join(box, "state");
const run = (name: string, ...args: unknown[]) => vscode.commands.executeCommand(`titrate.${name}`, ...args);
const isOurs = (e: vscode.Extension<unknown>) => (e.packageJSON as { name: string }).name === "titrate";
const asked = (...args: string[]) => calls(state).filter((c) => args.every((a, i) => c.args[i] === a));

interface Seen { modals: { text: string; detail: string }[]; said: string[]; answer?: string; ticks?: number }

/** VS Code cannot show a test what is on the screen, so the calls that put it there are watched. */
const seen: Seen = { modals: [], said: [] };
let shown: Shown | undefined;
let pick: vscode.QuickPick<vscode.QuickPickItem> | undefined;

function watch(): void {
  const w = vscode.window as unknown as Record<string, (...args: unknown[]) => unknown>;
  const wrap = (name: string, make: (old: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown) => {
    w[name] = make(w[name]?.bind(vscode.window) as (...args: unknown[]) => unknown);
  };
  wrap("createQuickPick", (old) => () => {
    pick = old() as vscode.QuickPick<vscode.QuickPickItem>;
    pick.ignoreFocusOut = true; // someone may be using the computer meanwhile
    return pick;
  });
  // Answers the list with that many of its lines ticked, or closes it when `ticks` is not set.
  wrap("showQuickPick", () => (items) =>
    Promise.resolve(seen.ticks === undefined ? undefined : (items as vscode.QuickPickItem[]).slice(0, seen.ticks)));
  const say = () => (text: unknown, options: unknown) => {
    const modal = options as vscode.MessageOptions | undefined;
    if (modal?.modal) seen.modals.push({ text: String(text), detail: modal.detail ?? "" });
    else seen.said.push(String(text));
    return Promise.resolve(modal?.modal ? seen.answer : undefined);
  };
  for (const name of ["showWarningMessage", "showErrorMessage", "showInformationMessage"]) wrap(name, say);
}

const lines = () => shown?.lines() ?? [];
const badge = async (...parts: string[]) => {
  const found = await shown?.marks.provideFileDecoration(vscode.Uri.file(path.join(box, ...parts)), new vscode.CancellationTokenSource().token);
  return found && [found.badge, found.tooltip];
};
const session = (name: string) => lines().find((l) => l.session?.name === name);

/** Presses Enter until it has worked: the list on the screen is a moment behind the one here. */
async function choose(index: number, opened: () => boolean): Promise<void> {
  if (pick) pick.activeItems = [pick.items[index] as vscode.QuickPickItem];
  await until("the choice is open", async () => {
    if (!opened()) await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    return opened();
  });
}

const tests: [string, () => Promise<void>][] = [
  ["shows the session and its file once for two folders of one project", async () => {
    const extension = vscode.extensions.all.find(isOurs);
    assert.ok(extension);
    const before = performance.now();
    shown = (await extension.activate()) as Shown;
    console.log(`measured: activation ${(performance.now() - before).toFixed(1)} ms`);
    await run("refresh");
    const all = lines();
    assert.deepEqual(all.map((l) => l.label), ["api"]);
    assert.deepEqual(all[0]?.children.map((l) => l.label), ["src/a.txt"]);
    assert.match(shown.bar.text, /1$/);
    assert.match(shown.bar.tooltip as string, /1 AI session at work/);
  }],
  ["a refresh asks once for each project", async () => {
    const asks = asked("coord", "status").length;
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const before = performance.now();
      await run("refresh");
      times.push(performance.now() - before);
    }
    console.log(`measured: refresh ${times.map((t) => t.toFixed(0)).join(", ")} ms`);
    if (!real) assert.ok(asked("coord", "status").length - asks <= 6); // the timer may add one
  }],
  ["refreshes never overlap", async () => {
    if (real) return;
    const before = asked("coord", "status").length;
    await Promise.all(Array.from({ length: 10 }, () => run("refresh")));
    assert.ok(asked("coord", "status").length - before <= 2);
  }],
  ["a click opens the claimed file", async () => {
    const line = session("api")?.children[0];
    assert.ok(line?.command);
    await vscode.commands.executeCommand(line.command.command, ...((line.command.arguments ?? []) as unknown[]));
    await until("the file is open", () => vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("a.txt") === true);
  }],
  ["a held file is marked, and the status bar says who holds the open one", async () => {
    assert.deepEqual(await badge("one", "src", "a.txt"), ["AI", "Held by api"]);
    assert.equal(await badge("one", "src"), undefined);
    assert.match(shown?.holder.text ?? "", /api$/);
    assert.match(shown?.holder.tooltip as string, /AI session api holds this file/);
    const settings = vscode.workspace.getConfiguration("titrate");
    await settings.update("markHeldFiles", false, vscode.ConfigurationTarget.Global);
    await until("the mark is gone", async () => (await badge("one", "src", "a.txt")) === undefined, 20);
    await settings.update("markHeldFiles", undefined, vscode.ConfigurationTarget.Global);
    await until("the mark is back", async () => (await badge("one", "src", "a.txt")) !== undefined, 20);
  }],
  ["the view opens from the status bar", async () => {
    await vscode.commands.executeCommand(shown?.bar.command as string);
    await until("it is visible", () => shown?.view.visible === true);
  }],
  ["the newest notes: only while they are open, once, and as text", async () => {
    const lists = () => asked("memory", "read", "list");
    const notes = () => shown?.notes().lines ?? [];
    if (!real) {
      await run("refresh");
      assert.equal(lists().length, 0); // closed until someone opens it
    }
    await vscode.commands.executeCommand("titrate.notes.focus");
    if (real) return until("it says that memory is off", () => shown?.notes().state === "off");
    await until("a note is there", () => notes()[0]?.label === "A note");
    assert.deepEqual(lists()[0]?.args, ["memory", "read", "list", "--limit=20", "--ns=here", "--ns=global"]);
    assert.match(String(notes()[0]?.description), /^decision, .*30/);
    assert.equal(lists().length, 1);
    await vscode.commands.executeCommand("workbench.view.explorer");
    await until("it is hidden", () => shown?.notesView.visible === false, 20);
    await vscode.commands.executeCommand("titrate.notes.focus");
    await until("it is back", () => shown?.notesView.visible === true, 20);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(lists().length, 1);
    const open = notes()[0]?.command;
    assert.ok(open);
    await vscode.commands.executeCommand(open.command, ...((open.arguments ?? []) as unknown[]));
    await until("it is open", () => vscode.window.activeTextEditor?.document.getText() === "the text of a note");
    writeState(state, { memory: "off" });
    await run("refresh");
    assert.deepEqual(shown?.notes(), { state: "off", lines: [] });
    assert.equal(shown.notesView.message, "");
    // switched on elsewhere: opening the notes again is enough, and does not ask about the sessions
    writeState(state);
    await vscode.commands.executeCommand("workbench.view.explorer");
    await until("it is hidden", () => shown?.notesView.visible === false, 20);
    await vscode.commands.executeCommand("titrate.notes.focus");
    await until("they are back", () => notes().length === 1, 20);
  }],
  ["skill search opens the skill", async () => {
    await run("searchSkills");
    await until("the list is there", () => (pick?.items.length ?? 0) > 1);
    if (pick) pick.value = "--make this SQL query faster";
    await until("the best are there", () => pick?.items[0]?.label === "Best for this request");
    if (!real) assert.deepEqual(asked("route").at(-1)?.args, ["route", "--json", "--candidates", "make this SQL query faster"]);
    await choose(1, () => vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("SKILL.md") === true);
  }],
  ["a skill chosen from the list opens too", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await run("searchSkills");
    await until("the list is there", () => (pick?.items.length ?? 0) > 1);
    await choose(1, () => vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("SKILL.md") === true);
  }],
  ["note search opens a read-only note, or says that memory is off", async () => {
    await run("searchNotes");
    if (pick) pick.value = "sql";
    if (real) return until("it says so", () => /memory is off/.test(pick?.items[0]?.label ?? ""));
    await until("a note is there", () => pick?.items[0]?.label === "A note");
    assert.ok(asked("memory", "read", "search")[0]?.args.includes("--ns=here"));
    await choose(0, () => vscode.window.activeTextEditor?.document.getText() === "the text of a note");
  }],
  ["delete asks first, and No changes nothing", async () => {
    const line = session("api");
    seen.answer = undefined;
    await run("deleteSession", line);
    assert.equal(seen.modals.length, 1);
    assert.match(seen.modals[0]?.text ?? "", /^Delete session "api" in one\?$/);
    assert.match(seen.modals[0]?.detail ?? "", /close it in its own window first/);
    assert.ok(session("api"));
  }],
  ["delete, then purge", async () => {
    seen.answer = "Delete session";
    await run("deleteSession", session("api"));
    assert.equal(session("api"), undefined);
    const out = lines()[0]?.children[0];
    assert.equal(out?.contextValue, "deleted");
    seen.answer = "Purge session";
    await run("purgeSession", out);
    assert.match(seen.modals.at(-1)?.detail ?? "", /cannot be undone[^]*saved notes and the AI tool's own chat history are not touched/);
    assert.deepEqual(lines(), []);
    if (real) return;
    assert.deepEqual(asked("coord", "stop").map((c) => c.args), [["coord", "stop", "api"]]);
    assert.deepEqual(asked("coord", "purge").map((c) => c.args), [["coord", "purge", "api", "--yes"]]);
  }],
  ["the buttons take nothing but a line of the panel", async () => {
    const before = [seen.modals.length, calls(state).length];
    for (const wrong of [undefined, "api", { session: { name: "--all", folder: box } }]) await run("purgeSession", wrong);
    assert.deepEqual([seen.modals.length, calls(state).length], before);
  }],
  ["a session that is gone already", async () => {
    if (real) return;
    writeState(state);
    await run("refresh");
    const line = session("api");
    writeState(state, { status: { sessions: [], stopped: [], held: [] } });
    seen.answer = "Delete session";
    await run("deleteSession", line);
    assert.match(seen.said.at(-1) ?? "", /no session named/);
  }],
  ["waiting commands, a pause, and claims outside the folder", async () => {
    if (real) return;
    writeState(state, { status: {
      sessions: [{ name: "web", tool: "x", seen: 1, claims: claims("../two/x.ts", "[a](command:b)", "src") }, { name: "--evil", claims: [] }],
      stopped: [], paused: true, held: [{ id: "1" }, { id: "2" }],
    } });
    await run("refresh");
    const all = lines();
    assert.deepEqual(all.map((l) => l.label), ["2 heavy commands waiting", "web"]);
    assert.deepEqual(all[1]?.children.map((l) => l.command?.command), [undefined, undefined, "revealInExplorer"]);
    assert.match(shown?.bar.text ?? "", /\$\(clock\) 2$/);
    assert.match(String(shown?.view.message), /paused/);
  }],
  ["two sessions that want one file: a line, and a notice once", async () => {
    if (real) return;
    const held = [{ name: "api", path: "src", until: 9e9 }];
    const sessions = [{ name: "api", tool: "x", seen: 1, claims: claims("src") }, ...["web", "cli"].map((name) => ({ name, tool: "x", seen: 1, claims: [] }))];
    const labels = { api: "Fix the login" };
    const want = (name: string) => ({ name, path: "src/a.txt", at: 1, held });
    const status = { sessions, wants: [want("web")], stopped: [], held: [], labels };
    const notices = () => seen.said.filter((s) => /^"web".* want/.test(s));
    writeState(state, { status });
    await run("refresh");
    await run("refresh");
    assert.deepEqual(notices(), ["\"web\" wants src/a.txt, and \"Fix the login\" holds it."]);
    assert.equal(lines()[0]?.label, "2 sessions want src/a.txt");
    assert.equal(lines()[0]?.command?.command, "titrate.dashboard");
    assert.match(shown?.bar.tooltip as string, /1 file wanted by more than one session/);
    writeState(state, { status: { ...status, wants: [want("web"), want("cli")] } });
    await run("refresh");
    assert.equal(seen.said.at(-1), "\"web\" and \"cli\" want src/a.txt, and \"Fix the login\" holds it.");
    assert.deepEqual(lines().map((l) => l.label).filter((l) => typeof l === "string" && l.includes("want")), ["3 sessions want src/a.txt"]);
    assert.match(shown?.bar.tooltip as string, /1 file wanted by more/);
    // the folder is held, so an open file in it is too
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(box, "one", "src", "a.txt")));
    await until("it says who", () => shown?.holder.text.endsWith("Fix the login") === true, 20);
    assert.deepEqual(await badge("one", "src"), ["AI", "Held by Fix the login"]);
    writeState(state, { status: { ...status, wants: [] } });
    await run("refresh");
    const settings = vscode.workspace.getConfiguration("titrate");
    await settings.update("notifyOnConflict", false, vscode.ConfigurationTarget.Global);
    writeState(state, { status });
    await run("refresh");
    assert.equal(notices().length, 2);
    await settings.update("notifyOnConflict", undefined, vscode.ConfigurationTarget.Global);
    writeState(state, { status: { ...status, wants: [] } });
    await run("refresh");
  }],
  ["two projects are kept apart", async () => {
    if (real) return;
    const two = vscode.Uri.file(path.join(box, "two"));
    vscode.workspace.updateWorkspaceFolders(2, 0, { uri: two });
    await until("both are there", () => lines().filter((l) => l.children[0]?.session).length === 2);
    vscode.workspace.updateWorkspaceFolders(2, 1);
    await until("one is left", () => lines().some((l) => l.session?.name === "web"));
  }],
  ["answers that cannot be read, and an old version", async () => {
    if (real) return;
    writeState(state, { raw: "No sessions have joined" });
    await run("refresh");
    assert.match(String(shown?.view.message), /could not be read/);
    assert.match(shown?.bar.text ?? "", /warning/);
    writeState(state, { version: "titrate 0.9.0" });
    await run("refresh");
    assert.match(String(shown?.view.message), /0\.9\.0 is installed.*0\.10\.0 or newer.*uv tool upgrade/);
    await run("dashboard");
    assert.match(seen.said.at(-1) ?? "", /0\.9\.0 is installed/);
    assert.equal(asked("ui").length, 0);
    writeState(state);
    await run("refresh");
    assert.equal(shown?.view.message, "");
  }],
  ["an older Titrate gets a line that says how to update it", async () => {
    if (real) return;
    writeState(state, { raw: "nothing" }); // an answer that cannot be read makes it ask for the version again
    await run("refresh");
    writeState(state, { version: "titrate 0.10.0" });
    await run("refresh");
    assert.deepEqual(lines().map((l) => l.label), ["Update Titrate to see session titles", "api"]);
    assert.equal(lines()[0]?.description, "0.10.0 is installed");
    seen.answer = "Copy command";
    await run("update");
    assert.match(seen.modals.at(-1)?.detail ?? "", /Close your AI tools and VS Code/);
    assert.equal(await vscode.env.clipboard.readText(), "uv tool upgrade titrate-ai");
    assert.equal(asked("update").length, 0);
  }],
  ["a newer Titrate updates itself, and has no such line", async () => {
    if (real) return;
    writeState(state, { version: "titrate 0.11.0", update: "Titrate is updated to 0.12.0. Restart your AI tools to use it." });
    await run("refresh");
    assert.deepEqual(lines().map((l) => l.label), ["api"]);
    await run("update");
    assert.deepEqual(asked("update").map((c) => c.args), [["update", "--yes"]]);
    assert.equal(seen.said.at(-1), "Titrate is updated to 0.12.0. Restart your AI tools to use it.");
  }],
  ["install says what it does, and does nothing without a yes", async () => {
    if (real) return;
    const settings = vscode.workspace.getConfiguration("titrate");
    const command = settings.get<string>("path");
    const old = process.env.PATH;
    seen.said.length = 0;
    await run("install");
    assert.deepEqual(seen.said, ["Titrate is installed already."]);
    assert.ok(!seen.modals.some((m) => m.text.startsWith("Install")));
    try {
      process.env.PATH = "";
      await settings.update("path", "", vscode.ConfigurationTarget.Global);
      await run("refresh");
      assert.equal(shown?.bar.text.includes("warning"), false);
      seen.modals.length = 0;
      seen.answer = undefined;
      await run("install");
      const asks = seen.modals.at(-1);
      assert.ok(asks);
      assert.equal(asks.text, "Install Titrate on this computer?");
      for (const words of [/PyPI/, /uv and Python/, /astral\.sh/, /your PATH/, /1,500 tokens/, /no telemetry/, /If you remove this extension/, /MIT licence and the privacy policy/]) {
        assert.match(asks.detail, words);
      }
      assert.deepEqual(fs.readdirSync(path.join(box, "home")).filter((f) => /titrate|uv|\.local/i.test(f)), []);
    } finally {
      process.env.PATH = old;
      await settings.update("path", command, vscode.ConfigurationTarget.Global);
    }
    await run("refresh");
    assert.equal(lines().length, 1);
  }],
  ["remove leaves a Titrate alone that the extension did not install", async () => {
    if (real) return;
    const before = calls(state).length;
    seen.said.length = 0;
    await run("remove");
    assert.match(seen.said.at(-1) ?? "", /not installed by this extension/);
    assert.ok(!calls(state).slice(before).some((c) => c.args.includes("uninstall")));
  }],
  ["what the script needs after a removal follows the setting", async () => {
    if (real) return;
    const mark = path.join(box, "mark");
    const kept = () => readOwn(process.env, os.homedir());
    fs.writeFileSync(mark, "now");
    writeOwn({ agreed: "now", extension: "0.2.0", titrate: path.join(box, "bin", "none"), uv: "uv", mark, connected: true, remove: true,
      editors: [box], env: {} }, process.env, os.homedir());
    const settings = vscode.workspace.getConfiguration("titrate");
    try {
      await settings.update("removeWithExtension", false, vscode.ConfigurationTarget.Global);
      await until("it is switched off", () => kept()?.remove === false, 20);
      assert.equal(kept()?.editors.length, 2);
      assert.ok(kept()?.env.PATH);
      await settings.update("removeWithExtension", undefined, vscode.ConfigurationTarget.Global);
      await until("it is switched on", () => kept()?.remove === true, 20);
    } finally {
      writeOwn(undefined, process.env, os.homedir());
    }
  }],
  ["set up runs titrate install in a terminal, and shares sessions only when that is ticked", async () => {
    if (real) return;
    const codes: (number | undefined)[] = [];
    vscode.tasks.onDidEndTaskProcess((e) => codes.push(e.exitCode));
    for (const ticks of [undefined, 0, 1]) {
      seen.ticks = ticks;
      await run("setup");
      await until("it has ended", () => codes.length === (ticks ?? -1) + 1, 60);
    }
    assert.deepEqual(codes, [0, 0]);
    const plain = process.platform === "win32" ? ["install"] : ["install", "--exe", path.join(box, "bin", "titrate")];
    assert.deepEqual(asked("install").map((c) => c.args), [plain, [...plain, "--coord"]]);
    assert.ok(vscode.window.terminals.some((t) => t.name.includes("Set up Titrate")));
  }],
  ["the dashboard runs until VS Code closes", async () => {
    if (real) return;
    await run("dashboard");
    await until("it runs", () => fs.existsSync(path.join(state, "ui.pid")));
  }],
];

const untrusted: typeof tests = [
  ["does nothing until the folder is trusted", async () => {
    assert.equal(vscode.workspace.isTrusted, false);
    // VS Code starts an extension under development even here, so this tests the extension's own check.
    await until("it is started", () => vscode.extensions.all.some((e) => isOurs(e) && e.isActive));
    await new Promise((r) => setTimeout(r, 3000));
    await assert.rejects(Promise.resolve(run("refresh")));
    assert.deepEqual(calls(state), []);
  }],
];

export async function run_(): Promise<void> {
  watch();
  let failed = 0;
  const chosen = process.env.TEST_UNTRUSTED ? untrusted : tests;
  for (const [name, test] of chosen) {
    try {
      await test();
      console.log(`ok: ${name}`);
    } catch (error) {
      failed++;
      console.error(`said: ${JSON.stringify(seen.said)}, panel: ${String(shown?.view.message)}, list: ${String(pick?.items[0]?.label)}`);
      console.error(`FAILED: ${name}\n${error instanceof Error ? error.stack ?? "" : String(error)}`);
    }
  }
  console.log(`${String(chosen.length - failed)} of ${String(chosen.length)} passed`);
  if (failed) throw new Error(`${String(failed)} failed`);
}
export { run_ as run };
