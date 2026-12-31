import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import * as core from "./core.ts";
import { forgetGone, install, placesIn, readOwn, remove as removeTitrate, writeOwn, type Own, type Place } from "./install.ts";

const VISIBLE_EVERY = 15_000;
const HIDDEN_EVERY = 60_000;
const NOTES_EVERY = 60_000;
const NOTES_TIMEOUT = 15_000; // the sessions wait for it
const NOTE_SCHEME = "titrate-note";
const UPDATE = "https://github.com/invincible2511/titrate-vscode#update-titrate";
const PRIVACY = "https://github.com/invincible2511/titrate-vscode/blob/main/PRIVACY.md";

type State =
  | { kind: "ready"; command: core.Command }
  | { kind: "missing" }
  | { kind: "problem"; text: string };

/** One line in the side panel. Only a session's line has `session`, and only this extension makes these. */
export class Line extends vscode.TreeItem {
  children: Line[] = [];
  session?: { name: string; label: string; seen: number; live: boolean; folder: string; project: string };

  constructor(label: string, id: string, icon?: string) {
    super(label);
    this.id = id;
    if (icon) this.iconPath = new vscode.ThemeIcon(icon);
  }

  holds(children: Line[], open: boolean): this {
    this.children = children;
    if (children.length) {
      this.collapsibleState = open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
    }
    return this;
  }
}

/** What the tests look at. Nobody else gets it. */
export interface Shown {
  view: vscode.TreeView<Line>;
  bar: vscode.StatusBarItem;
  holder: vscode.StatusBarItem;
  marks: vscode.FileDecorationProvider;
  lines: () => Line[];
  notesView: vscode.TreeView<Line>;
  notes: () => { state: string; lines: Line[] };
}

/** Who holds a file or folder of the open folders. */
interface Mark {
  who: string[];
  isFolder: boolean;
  path: string;
}

export function activate(context: vscode.ExtensionContext): Shown | undefined {
  if (!vscode.workspace.isTrusted) {
    // package.json tells VS Code to keep the extension off here, but a setting of the user's can overrule that.
    context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => void activate(context)));
    return undefined;
  }
  let checked = ""; // the command whose version is known to be new enough
  let old = ""; // its version, when it has no session titles yet and cannot update itself
  let lines: Line[] = [];
  let refreshing: Promise<void> | undefined;
  let last = 0;

  const changed = new vscode.EventEmitter<void>();
  const view = vscode.window.createTreeView<Line>("titrate.sessions", {
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      getTreeItem: (line) => line,
      getChildren: (line) => (line ? line.children : lines),
    },
  });
  const bar = vscode.window.createStatusBarItem("titrate.sessions", vscode.StatusBarAlignment.Left);
  bar.name = "Titrate";
  bar.command = "titrate.sessions.focus";

  const setting = (name: string) => vscode.workspace.getConfiguration("titrate").get(name, true);

  // ---- Files that a session holds

  let marks = new Map<string, Mark>();
  const marked = new vscode.EventEmitter<vscode.Uri[]>();
  const decorations: vscode.FileDecorationProvider = {
    onDidChangeFileDecorations: marked.event,
    provideFileDecoration: (uri) => {
      const mark = marks.get(uri.toString());
      return mark && new vscode.FileDecoration("AI", `Held by ${mark.who.join(" and ")}`);
    },
  };
  const holder = vscode.window.createStatusBarItem("titrate.holder", vscode.StatusBarAlignment.Left);
  holder.name = "Titrate: who holds this file";
  holder.command = "titrate.sessions.focus";

  function markHeld(): void {
    const now = setting("markHeldFiles") ? held(lines) : new Map<string, Mark>();
    const differs = [...new Set([...marks.keys(), ...now.keys()])]
      .filter((k) => marks.get(k)?.who.join("\n") !== now.get(k)?.who.join("\n"));
    marks = now;
    if (differs.length) marked.fire(differs.map((k) => vscode.Uri.parse(k, true)));
    showHolder();
  }

  /** Says who holds the file in the editor, itself or with its folder. */
  function showHolder(): void {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const who = uri?.scheme !== "file" ? [] : [...new Set([...marks.values()].flatMap((m) =>
      path.relative(m.path, uri.fsPath) === "" || (m.isFolder && core.isInside(m.path, uri.fsPath)) ? m.who : []))];
    if (!who.length) {
      holder.hide();
      return;
    }
    const text = `${who.length > 1 ? "AI sessions" : "AI session"} ${who.join(" and ")} ${who.length > 1 ? "hold" : "holds"} this file`;
    holder.text = `$(account) ${core.plain(who.join(", "), 40)}`;
    holder.tooltip = `Titrate: ${text}`;
    holder.accessibilityInformation = { label: `Titrate: ${text}` };
    holder.show();
  }

  // ---- Two sessions that want one file

  let told = new Set<string>();

  /** Once for each clash, until it is over. */
  function tell(projects: Project[]): void {
    const all = projects.flatMap((p) => p.status.wants.map((want) =>
      ({ keys: want.names.map((name) => [p.status.project, name, want.path].join("\n")), want })));
    const fresh = all.filter((w) => w.keys.some((k) => !told.has(k)));
    told = new Set(all.flatMap((w) => w.keys));
    const want = fresh[0]?.want;
    if (!want || !setting("notifyOnConflict")) return;
    const more = fresh.length > 1 ? ` ${some(fresh.length - 1, "more file")} like this.` : "";
    const [open, never] = ["Open dashboard", "Do not show again"];
    void vscode.window.showInformationMessage(
      `${clash(want)}${more}`, open, never,
    ).then(async (answer) => {
      if (answer === open) return openDashboard();
      if (answer) await vscode.workspace.getConfiguration("titrate").update("notifyOnConflict", false, vscode.ConfigurationTarget.Global);
    }).then(undefined, (error: unknown) => vscode.window.showErrorMessage(message(error)));
  }

  // ---- The newest notes

  let notes: Line[] = [];
  let notesState = "";
  let notesAt = 0; // 0 asks for them at the next refresh
  const notesChanged = new vscode.EventEmitter<void>();
  const notesView = vscode.window.createTreeView<Line>("titrate.notes", {
    treeDataProvider: { onDidChangeTreeData: notesChanged.event, getTreeItem: (line) => line, getChildren: (line) => (line ? [] : notes) },
  });

  /** Only when someone looks at them: a question more at every refresh would be work for nothing. */
  async function loadNotes(command: core.Command): Promise<void> {
    if (notesAt || !notesView.visible) return;
    notesAt = Date.now();
    let problem = "";
    try {
      const args = ["memory", "read", "list", "--limit=20", ...(await namespaces(command, here(), NOTES_TIMEOUT))];
      const found = core.parseNotes(await core.run(command, args, here(), NOTES_TIMEOUT));
      notesState = "ready";
      notes = found.map((note) => {
        const line = new Line(note.title, note.id, "note");
        const day = note.changed ? new Date(note.changed * 1000).toLocaleDateString([], { day: "numeric", month: "short" }) : "";
        line.description = [note.type, day].filter(Boolean).join(", ");
        line.tooltip = note.title;
        // Always as text: a preview the user chose for Markdown would follow links and pictures in it.
        line.command = { command: "vscode.openWith", title: "Open", arguments: [noteUri(note), "default"] };
        return line;
      });
    } catch (error) {
      notes = [];
      notesState = message(error).startsWith("memory is off") ? "off" : "problem";
      if (notesState === "problem") problem = message(error);
    }
    notesView.message = problem;
    void vscode.commands.executeCommand("setContext", "titrate.notes", notesState);
    notesChanged.fire();
  }

  /** The notes without the sessions, for when someone opens them or comes back from the dashboard. */
  async function askNotes(): Promise<void> {
    if (!notesView.visible || (notes.length && Date.now() - notesAt < NOTES_EVERY)) return;
    notesAt = 0;
    await refreshing; // which may have asked for them
    if (notesAt || busy) return;
    refreshing ??= find().then((state) => (state.kind === "ready" ? loadNotes(state.command) : undefined)).finally(() => {
      refreshing = undefined;
    });
    await refreshing;
  }

  // ---- The command

  async function find(): Promise<State> {
    const setting = vscode.workspace.getConfiguration("titrate").get<string>("path", "").trim();
    const look = (file: string) => core.findCommand(file, folders(), process.env, os.homedir());
    let found = look(setting);
    const { titrate } = own() ?? {};
    if (!("command" in found) && !found.problem && titrate && fs.existsSync(titrate)) found = look(titrate); // in an unusual place
    if (!("command" in found)) return found.problem ? { kind: "problem", text: found.problem } : { kind: "missing" };
    const { command } = found;
    const which = [command.file, ...command.first].join("\n");
    if (which === checked && !old) return { kind: "ready", command };
    let version;
    try {
      version = core.parseVersion(await core.run(command, ["--version"], os.homedir()));
    } catch (error) {
      return { kind: "problem", text: message(error) };
    }
    if (!version) return { kind: "problem", text: `This is not Titrate: ${core.plain(command.file)}` };
    if (!version.ok) {
      return {
        kind: "problem",
        text: `Titrate ${version.text} is installed, and this extension needs ${core.MINIMUM_TEXT} or newer. ` +
          "Update it the way you installed it, for example with: uv tool upgrade titrate-ai",
      };
    }
    checked = which;
    old = version.updates ? "" : version.text;
    return { kind: "ready", command };
  }

  /** Runs something the user asked for, and says so when it cannot be done. */
  async function withTitrate(action: (command: core.Command) => Promise<void> | void): Promise<void> {
    try {
      const state = await find();
      if (state.kind === "ready") {
        await action(state.command);
      } else if (state.kind === "problem") {
        void vscode.window.showErrorMessage(state.text);
      } else if (await vscode.window.showErrorMessage("The Titrate command was not found on this computer.", "Install Titrate")) {
        await agreeAndInstall();
      }
    } catch (error) {
      void vscode.window.showErrorMessage(message(error));
    }
  }

  // ---- Installing and removing Titrate

  const editor = path.dirname(context.extensionPath);
  const own = () => readOwn(process.env, os.homedir());
  const removes = () => vscode.workspace.getConfiguration("titrate").get("removeWithExtension", true);
  let output: vscode.OutputChannel | undefined;
  let busy = false;

  /** One long job at a time, with its steps in a message and everything the programs print in the output panel. */
  async function job(again: () => Promise<void>, work: (tell: (step: string) => void, log: (text: string) => void) => Promise<void>): Promise<boolean> {
    if (busy) {
      void vscode.window.showInformationMessage("Titrate is being installed or removed. Wait until that has ended.");
      return false;
    }
    busy = true; // nothing else starts Titrate meanwhile, because Windows cannot replace or delete a program that runs
    await refreshing;
    const channel = (output ??= vscode.window.createOutputChannel("Titrate"));
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Titrate" }, (progress) =>
        work((step) => progress.report({ message: step }), (text) => channel.append(text)));
      return true;
    } catch (error) {
      channel.appendLine(message(error));
      void vscode.window.showErrorMessage(message(error), "Try again", "Show details").then((answer) => {
        if (answer === "Try again") void again();
        else if (answer) channel.show();
      });
      return false;
    } finally {
      busy = false;
      checked = "";
      await refreshAgain();
    }
  }

  async function agreeAndInstall(): Promise<void> {
    const state = await find();
    if (state.kind !== "missing" && own()?.connected !== false) { // never replaces one that is there
      void vscode.window.showInformationMessage(state.kind === "ready" ? "Titrate is installed already." : state.text);
      return;
    }
    if (folders().some((f) => core.isInside(f, path.join(os.homedir(), ".local", "bin")))) {
      void vscode.window.showInformationMessage(
        "Your home folder is open, and programs inside the open folder are not run. Open the folder of a project, then install Titrate there.");
      return;
    }
    const agree = "Agree and install";
    const detail = [
      "This downloads Titrate from PyPI, and first uv and Python if you do not have them. uv comes from astral.sh and adds its folder to " +
        "your PATH. All are free and open source.",
      "Then it connects the AI tools it finds on this computer, such as Claude Code and Cursor, by adding Titrate to their settings. Skills, memory, session sharing and overload protection are on, which adds about 1,500 tokens to each AI " +
        "session. You can switch parts off in the dashboard.",
      "Your notes and settings stay on this computer. There is no telemetry and no account.",
      "If you remove this extension, Titrate goes too. Your notes stay. You can change that in the settings.",
      "By continuing you agree to the MIT licence and the privacy policy.",
    ].join("\n\n");
    const answer = await vscode.window.showInformationMessage("Install Titrate on this computer?", { modal: true, detail }, agree, "Read the privacy policy");
    if (answer !== agree) {
      if (answer) void vscode.env.openExternal(vscode.Uri.parse(PRIVACY));
      return;
    }
    await installAgreed();
  }

  async function installAgreed(): Promise<void> {
    const { version } = context.extension.packageJSON as { version: string };
    const done = await job(installAgreed, (tell, log) =>
      install(place(), { extension: version, remove: removes(), editors: [editor] }, tell, log));
    if (!done) return;
    const open = "Open dashboard";
    if (await vscode.window.showInformationMessage("Titrate is ready. Restart your AI tools to use it.", open)) await openDashboard();
  }

  async function removeAll(): Promise<void> {
    const installed = own();
    if (!installed) {
      void vscode.window.showInformationMessage(
        "Titrate was not installed by this extension, so remove it in a terminal: titrate uninstall. It also says how to remove the program.");
      return;
    }
    const [keep, all] = ["Remove, keep settings and data", "Remove settings and data too"];
    const answer = await vscode.window.showWarningMessage("Remove Titrate from this computer?", {
      modal: true,
      detail: "Your AI tools stop using Titrate, and the program is removed. Close your AI tools first. Your notes stay in any case. " +
        "This extension stays until you remove it.",
    }, keep, all);
    if (answer !== keep && answer !== all) return;
    if (await job(removeAll, async (tell, log) => {
      tell("Removing...");
      core.stopAll(); // the dashboard
      await removeTitrate(place(), installed, { deleteData: answer === all }, log);
    })) void vscode.window.showInformationMessage("Titrate was removed. Your notes were kept.");
  }

  async function update(): Promise<void> {
    await withTitrate(async (command) => {
      if (old) {
        const [copy, others] = ["Copy command", "Installed another way?"];
        const answer = await vscode.window.showInformationMessage(`Update Titrate ${old} in a terminal, this one time`, {
          modal: true,
          detail: [
            "1. Copy the command: uv tool upgrade titrate-ai",
            "2. Close your AI tools and VS Code, because a program in use may not be replaced.",
            "3. Run the command in a terminal outside VS Code, then open your tools again.",
            "After that, this button updates Titrate for you.",
          ].join("\n"),
        }, copy, others);
        if (answer === copy) await vscode.env.clipboard.writeText("uv tool upgrade titrate-ai");
        else if (answer === others) void vscode.env.openExternal(vscode.Uri.parse(UPDATE));
        return;
      }
      let said = "";
      // A window that was open when uv was installed does not have it on PATH yet; it is where Titrate is.
      const near = [command.file, own()?.uv].filter((f) => f !== undefined).map((f) => path.dirname(f));
      const env = { PATH: [core.safePath(folders(), process.env), ...near].join(path.delimiter) };
      if (await job(update, async (tell, log) => {
        tell("Updating...");
        said = await core.run(command, ["update", "--yes"], os.homedir(), 10 * 60_000, { log, env });
      })) {
        const result = core.plain(said.trim().split("\n").at(-1)).replace(/^\W+/, "");
        void vscode.window.showInformationMessage(result || "Titrate is updated. Restart your AI tools to use it.");
      }
    });
  }

  /** Keeps up to date what the script needs that runs when the extension is gone. */
  function remember(change: Partial<Own> = {}): void {
    const installed = own();
    if (!installed) {
      forgetGone(process.env, os.homedir());
      return;
    }
    // "Off" counts at every start. "On" does not, because it may only be the default of another editor.
    const now = { ...installed, ...(removes() ? {} : { remove: false }), ...change, env: placesIn(process.env),
      editors: [...new Set([...installed.editors, editor])] };
    try {
      if (JSON.stringify(now) !== JSON.stringify(installed)) writeOwn(now, process.env, os.homedir());
    } catch {
      // another window is writing it; the next start tries again
    }
  }

  // ---- Refreshing

  async function load(): Promise<void> {
    const state = await find();
    let note = state.kind === "problem" ? state.text : "";
    const projects: Project[] = [];
    if (state.kind === "ready") {
      try {
        const asked = new Set<string>();
        for (const folder of folders()) {
          const root = core.projectRoot(folder);
          if (asked.has(root)) continue; // two open folders of one project
          asked.add(root);
          const status = core.parseStatus(await core.run(state.command, ["coord", "status", "--json"], folder));
          projects.push({ folder, name: core.plain(path.basename(root)) || root, status });
        }
      } catch (error) {
        checked = ""; // it may have been moved, replaced or removed
        projects.length = 0;
        note = message(error);
      }
    }
    if (projects.some((p) => p.status.paused)) {
      const names = projects.filter((p) => p.status.paused).map((p) => p.name).join(", ");
      note ||= `You paused the sharing between sessions in ${names}. Carry on with: titrate coord resume`;
    }
    const waiting = Math.max(0, ...projects.map((p) => p.status.waiting));
    const wanted = projects.reduce((sum, p) => sum + p.status.wants.length, 0);
    const count = projects.reduce((sum, p) => sum + p.status.sessions.length, 0);
    const failed = note !== "" && !projects.length;
    // When Titrate is there and only fails to answer, the last answer stays, with the reason above it.
    if (!failed || state.kind !== "ready") lines = build(projects, waiting, old);
    view.message = note;
    changed.fire();
    markHeld();
    if (projects.length) tell(projects);
    void vscode.commands.executeCommand("setContext", "titrate.state", state.kind);

    const text = failed ? note : [
      `${some(count, "AI session")} at work in this ${folders().length > 1 ? "workspace" : "folder"}`,
      ...(wanted ? [`${some(wanted, "file")} wanted by more than one session`] : []),
      ...(waiting ? [`${some(waiting, "heavy command")} waiting on this computer`] : []),
    ].join(", ");
    bar.text = failed ? "$(warning) Titrate"
      : `$(organization) ${count}` + (wanted ? ` $(git-compare) ${wanted}` : "") + (waiting ? ` $(clock) ${waiting}` : "");
    bar.tooltip = `Titrate: ${text}`;
    bar.accessibilityInformation = { label: `Titrate: ${text}` };
    if (failed || projects.length) bar.show();
    else bar.hide();
    if (state.kind === "ready" && !failed) await loadNotes(state.command);
  }

  function refresh(): Promise<void> {
    if (busy) return Promise.resolve();
    refreshing ??= load().finally(() => {
      refreshing = undefined;
      last = Date.now();
    });
    return refreshing;
  }

  /** After a change: an answer that was already on its way may be from before it. */
  async function refreshAgain(): Promise<void> {
    await refreshing;
    notesAt = 0;
    await refresh();
  }

  function refreshIfDue(): void {
    const every = view.visible || notesView.visible ? VISIBLE_EVERY : HIDDEN_EVERY;
    if (vscode.window.state.focused && Date.now() - last >= every) void refresh();
  }

  // ---- What the user can do

  async function remove(line: unknown, purge: boolean): Promise<void> {
    if (!(line instanceof Line) || !line.session) return;
    const { name, label, seen, live, folder, project } = line.session;
    const button = purge ? "Purge session" : "Delete session";
    const detail = [
      live
        ? `It was last active ${ago(seen)}. If it is still open, close it in its own window first: this does not end it.`
        : "If it is still open, close it in its own window first: this does not end it.",
      purge
        ? "Titrate puts the session out, frees its files and erases its messages, its log lines and its hint history. This covers " +
          "every session in this project that had this name. It cannot be undone."
        : "Titrate puts the session out and frees its files. What it did stays in the log.",
      "Your files, your saved notes and the AI tool's own chat history are not touched.",
    ].join("\n\n");
    const answer = await vscode.window.showWarningMessage(`${button} "${label}" in ${project}?`, { modal: true, detail }, button);
    if (answer !== button) return;
    await withTitrate(async (command) => {
      try {
        await core.run(command, purge ? ["coord", "purge", name, "--yes"] : ["coord", "stop", name], folder, 60_000);
        void vscode.window.showInformationMessage(`Session "${label}" was ${purge ? "purged" : "deleted"}.`);
      } finally {
        await refreshAgain();
      }
    });
  }

  /** Shows at once that the click arrived: Titrate and the browser can take a few seconds to start. */
  async function openDashboard(): Promise<void> {
    let opened = (): void => undefined;
    const done = new Promise<void>((resolve) => (opened = resolve));
    setTimeout(opened, 30_000);
    void vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Opening the Titrate dashboard..." }, () => done);
    const seen = { started: false };
    await withTitrate((command) => {
      seen.started = true;
      dashboard(command, opened);
    });
    if (!seen.started) opened();
  }

  function dashboard(command: core.Command, opened: () => void): void {
    const child = core.start(command, ["ui"], here());
    let said = "";
    let address: string | undefined;
    child.stdout?.on("data", (data: Buffer) => {
      if (address || said.length > 10_000) return;
      said += data.toString("utf8");
      address = core.dashboardAddress(said);
      if (address) void vscode.env.openExternal(vscode.Uri.parse(address, true)).then(() => setTimeout(opened, 2000), opened);
    });
    let problem = "";
    child.stderr?.on("data", (data: Buffer) => (problem = (problem + data.toString("utf8")).slice(-2000)));
    child.once("error", (error) => {
      opened();
      void vscode.window.showErrorMessage(`The dashboard did not start: ${core.plain(error.message)}`);
    });
    child.once("close", (code) => {
      opened();
      if (code) void vscode.window.showErrorMessage(`The dashboard stopped: ${core.plain(problem) || `code ${code}`}`);
    });
  }

  async function setup(command: core.Command): Promise<void> {
    const extras = await vscode.window.showQuickPick([{
      label: "Share work between AI sessions",
      detail: "Sessions in one project see each other and the files they work on, and show up in the panel. If this is on already, it stays on.",
    }], {
      title: "Set up Titrate",
      placeHolder: "Tick what you want to add, then press OK. Titrate shows every change and asks before it makes any.",
      canPickMany: true,
      ignoreFocusOut: true,
    });
    if (!extras) return;
    // A task shows a terminal, runs the program without a shell and keeps the result on the screen.
    const task = new vscode.Task(
      { type: "process" },
      vscode.workspace.workspaceFolders?.[0] ?? vscode.TaskScope.Global,
      "Set up Titrate",
      "Titrate",
      // Titrate looks for its command on PATH only, so it is told where this one is; npm's launcher has no lasting one.
      new vscode.ProcessExecution(command.file, [
        ...command.first, "install", ...(command.first.length ? [] : ["--exe", command.file]), ...(extras.length ? ["--coord"] : []),
      ], { cwd: here() }),
    );
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: true, panel: vscode.TaskPanelKind.Dedicated };
    await vscode.tasks.executeTask(task);
  }

  function searchSkills(command: core.Command): void {
    const cwd = here();
    let all: core.Skill[] | undefined;
    // Words that start with a dash would be read as an option.
    const route = async (text: string) => {
      const words = text.replace(/^[-\s]+/, "");
      return words.length < 3 ? [] : core.parseSkills(await core.run(command, ["route", "--json", "--candidates", words], cwd));
    };
    const item = (skill: core.Skill, best: boolean) => ({ label: skill.name, detail: skill.summary, alwaysShow: best, skill });
    search("Search skills", "Describe your task, or type a skill's name", async (text) => {
      all ??= core.parseSkills(await core.run(command, ["list", "--json"], cwd));
      const best = await route(text);
      const names = new Set(best.map((s) => s.name));
      return [
        ...(best.length ? [heading("Best for this request")] : []),
        ...best.map((s) => item(s, true)),
        heading("All skills"),
        ...all.filter((s) => !names.has(s.name)).map((s) => item(s, false)),
      ];
    }, async ({ skill }) => {
      // The list has no paths, and the search does.
      const file = skill?.path ?? (await route(`${skill?.name} ${skill?.summary}`)).find((s) => s.name === skill?.name)?.path;
      if (!file || !core.isSkillFile(file)) throw new Error("Titrate did not say where this skill is. It may be outside the packs you chose.");
      await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
    });
  }

  function searchNotes(command: core.Command): void {
    const cwd = here();
    let spaces: string[] | undefined;
    search("Search notes", "Words in your notes for this project", async (text) => {
      if (text.replace(/\s/g, "").length < 2) return [];
      spaces ??= await namespaces(command, cwd);
      const found = core.parseNotes(await core.run(command, ["memory", "read", "search", `--q=${text}`, ...spaces], cwd));
      return found.map((note) => ({ label: note.title, detail: note.snippet, alwaysShow: true, note }));
    }, async ({ note }) => {
      if (!note) return;
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(noteUri(note)), { preview: true });
    });
  }

  const command = (name: string, action: (line?: unknown) => unknown) => vscode.commands.registerCommand(`titrate.${name}`, action);
  const first = setTimeout(() => {
    remember();
    void refresh();
  }, 1_000); // starting a program takes time that VS Code needs to start
  const timer = setInterval(refreshIfDue, 5_000);
  context.subscriptions.push(
    changed, view, bar, marked, holder, notesChanged, notesView,
    vscode.window.registerFileDecorationProvider(decorations),
    vscode.window.onDidChangeActiveTextEditor(showHolder),
    notesView.onDidChangeVisibility(askNotes),
    vscode.window.onDidChangeWindowState(({ focused }) => {
      if (focused && !notes.length) void askNotes(); // memory may be on now
    }),
    { dispose: () => { clearTimeout(first); clearInterval(timer); } },
    command("refresh", refreshAgain),
    command("searchSkills", () => withTitrate(searchSkills)),
    command("searchNotes", () => withTitrate(searchNotes)),
    command("dashboard", openDashboard),
    command("setup", () => withTitrate(setup)),
    command("install", agreeAndInstall),
    command("update", update),
    command("remove", removeAll),
    { dispose: () => output?.dispose() },
    command("deleteSession", (line) => remove(line, false)),
    command("purgeSession", (line) => remove(line, true)),
    view.onDidChangeVisibility(refreshIfDue),
    vscode.window.onDidChangeWindowState(refreshIfDue),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshAgain),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("titrate.path")) void refreshAgain();
      if (event.affectsConfiguration("titrate.markHeldFiles")) markHeld();
      if (event.affectsConfiguration("titrate.removeWithExtension")) remember({ remove: removes() });
    }),
    vscode.workspace.registerTextDocumentContentProvider(NOTE_SCHEME, {
      provideTextDocumentContent: async (uri) => {
        const state = await find();
        if (state.kind !== "ready") throw new Error("Titrate was not found.");
        return core.parseNoteText(await core.run(state.command, ["memory", "read", "get", `--id=${uri.query}`], here()));
      },
    }),
  );
  return context.extensionMode === vscode.ExtensionMode.Test
    ? { view, bar, holder, marks: decorations, lines: () => lines, notesView, notes: () => ({ state: notesState, lines: notes }) } : undefined;
}

export function deactivate(): void {
  core.stopAll();
}

interface Project {
  folder: string;
  name: string;
  status: core.Status;
}

function build(projects: Project[], waiting: number, old: string): Line[] {
  const lines = projects.flatMap(({ folder, name, status }) => {
    const root = core.projectRoot(folder);
    const session = (s: core.Session, live: boolean) => {
      const line = new Line(s.label, `${status.project}\n${live ? "live" : "out"}\n${s.name}`, live ? "account" : "circle-slash");
      line.session = { name: s.name, label: s.label, seen: s.seen, live, folder, project: name };
      line.contextValue = live ? "session" : "deleted";
      if (live) line.description = `${some(s.claims.length, "file")}, active ${ago(s.seen)}`;
      line.tooltip = [s.label, ...(live ? [`active ${ago(s.seen)}`] : []), ...(s.label === s.name ? [] : [`short name ${s.name}`])].join(", ");
      return line.holds(s.claims.map((c, i) => claim(line, root, c, i)), true);
    };
    const out = new Line("Deleted sessions", `${status.project}\nout`).holds(
      status.stopped.map((s) => session({ ...s, tool: "", seen: 0, claims: [] }, false)), false);
    out.description = String(status.stopped.length);
    out.tooltip = "Put out by you. Purge also erases what Titrate kept about them.";
    const wanted = (w: core.Want) => {
      const line = new Line(`${new Set([...w.by, ...w.holders]).size} sessions want ${core.plain(w.path)}`, `${status.project}\nwant\n${w.path}`, "git-compare");
      line.description = "decide in the dashboard";
      line.tooltip = clash(w);
      line.command = { command: "titrate.dashboard", title: "Open dashboard" };
      return line;
    };
    const all = [...status.wants.map(wanted), ...status.sessions.map((s) => session(s, true)), ...(status.stopped.length ? [out] : [])];
    if (projects.length === 1) return all;
    return [new Line(name, status.project, "folder").holds(all, true)].filter(() => all.length);
  });
  if (waiting) {
    const line = new Line(`${some(waiting, "heavy command")} waiting`, "waiting", "clock");
    line.description = "decide in the dashboard";
    line.tooltip = "Held back until this computer has room. Applies to every project on this computer.";
    line.command = { command: "titrate.dashboard", title: "Open dashboard" };
    lines.unshift(line);
  }
  if (old && lines.length) {
    const line = new Line("Update Titrate to see session titles", "update", "cloud-download");
    line.description = `${old} is installed`;
    line.command = { command: "titrate.update", title: "Update Titrate" };
    lines.unshift(line);
  }
  return lines;
}

function claim(session: Line, root: string, c: core.Session["claims"][number], index: number): Line {
  const line = new Line(core.plain(c.path), `${session.id}\n${index}`, "file");
  line.description = c.reason;
  const found = core.claimed(root, c.path, folders());
  if (found) {
    line.resourceUri = vscode.Uri.file(found.path);
    if (found.isFolder) line.iconPath = vscode.ThemeIcon.Folder;
    line.command = { command: found.isFolder ? "revealInExplorer" : "vscode.open", title: "Open", arguments: [line.resourceUri] };
  }
  line.tooltip = [
    core.plain(c.path, 500),
    ...(c.until ? [`claimed until ${clock(c.until)}`] : []),
    ...(c.reason ? [c.reason] : []),
    ...(found ? [] : ["not a file in the open folder"]),
  ].join(", ");
  return line;
}

/** The files and folders below the sessions' lines, by their address. */
function held(lines: Line[], who?: string, found = new Map<string, Mark>()): Map<string, Mark> {
  for (const line of lines) {
    if (who !== undefined && line.resourceUri) {
      const key = line.resourceUri.toString();
      const mark = found.get(key) ?? { who: [], isFolder: line.iconPath === vscode.ThemeIcon.Folder, path: line.resourceUri.fsPath };
      if (!mark.who.includes(who)) mark.who.push(who);
      found.set(key, mark);
    }
    held(line.children, line.session?.label, found);
  }
  return found;
}

async function namespaces(command: core.Command, cwd: string, timeout?: number): Promise<string[]> {
  return core.parseNamespaces(await core.run(command, ["memory", "where", "."], cwd, timeout)).map((n) => `--ns=${n}`);
}

function noteUri(note: core.Note): vscode.Uri {
  return vscode.Uri.from({ scheme: NOTE_SCHEME, path: `/${note.title.replace(/[\\/]/g, " ")}.md`, query: note.id });
}

interface Item extends vscode.QuickPickItem {
  skill?: core.Skill;
  note?: core.Note;
}

function heading(label: string): Item {
  return { label, kind: vscode.QuickPickItemKind.Separator };
}

/** A search box that asks again while the user types, one question at a time. */
function search(title: string, placeholder: string, look: (text: string) => Promise<Item[]>, open: (item: Item) => Promise<void>): void {
  const pick = vscode.window.createQuickPick<Item>();
  pick.title = title;
  pick.placeholder = placeholder;
  pick.matchOnDetail = true;
  let closed = false;
  let asked: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  const update = async () => {
    if (pick.busy) return;
    pick.busy = true;
    while (!closed && asked !== pick.value) {
      asked = pick.value;
      try {
        pick.items = await look(asked);
      } catch (error) {
        pick.items = [{ label: message(error), alwaysShow: true }];
      }
    }
    pick.busy = false;
  };
  pick.onDidChangeValue(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void update(), 300);
  });
  pick.onDidAccept(() => {
    const item = pick.selectedItems[0];
    if (closed || (!item?.skill && !item?.note)) return; // Enter twice, nothing found yet, or a message
    closed = true;
    pick.hide();
    open(item).catch((error: unknown) => vscode.window.showErrorMessage(message(error)));
  });
  pick.onDidHide(() => {
    closed = true;
    clearTimeout(timer);
    pick.dispose();
  });
  pick.show();
  void update();
}

function folders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath);
}

function here(): string {
  return folders()[0] ?? os.homedir();
}

function place(): Place {
  return { workspace: folders(), env: process.env, home: os.homedir() };
}

function message(error: unknown): string {
  return error instanceof Error ? core.plain(error.message, 400) : "Something went wrong.";
}

function clash(want: core.Want): string {
  const names = (labels: string[], verb: string) => `${labels.map((n) => `"${n}"`).join(" and ")} ${verb}${labels.length > 1 ? "" : "s"}`;
  return `${names(want.by, "want")} ${core.plain(want.path)}, and ${names(want.holders, "hold")} it.`;
}

function some(count: number, what: string): string {
  return `${count} ${what}${count === 1 ? "" : "s"}`;
}

function ago(seen: number): string {
  const minutes = Math.floor((Date.now() / 1000 - seen) / 60);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

function clock(at: number): string {
  return new Date(at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
