#!/usr/bin/env node
// Stands in for `titrate` in the tests. FAKE_TITRATE holds its state, state.json, and the list of what it was asked.
const fs = require("node:fs");
const path = require("node:path");

const folder = process.env.FAKE_TITRATE;
const args = process.argv.slice(2);
const stateFile = path.join(folder, "state.json");
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
fs.appendFileSync(path.join(folder, "calls.jsonl"), JSON.stringify({ args, cwd: process.cwd() }) + "\n");

const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value));
const fail = (text) => {
  console.error(`titrate: ${text}`);
  process.exitCode = 2;
};
const take = (name) => {
  if (!state.status.sessions.some((s) => s.name === name)) return false;
  state.status.sessions = state.status.sessions.filter((s) => s.name !== name);
  return true;
};
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));

const what = args.slice(0, 2).join(" ");
if (args[0] === "--version") print(state.version);
else if (args[0] === "hang") setInterval(() => {}, 1000);
else if (args[0] === "flood") print("x".repeat(9 * 1024 * 1024));
else if (args[0] === "echo") print(args.slice(1));
else if (what === "coord status") print(state.raw ?? { ...state.status, project: process.cwd() });
else if (what === "coord stop") {
  if (!take(args[2])) fail(`no session named '${args[2]}' in this project`);
  else state.status.stopped.push(args[2]);
  save();
} else if (what === "coord purge") {
  const known = take(args[2]) || state.status.stopped.includes(args[2]);
  state.status.stopped = state.status.stopped.filter((n) => n !== args[2]);
  if (!known || args[3] !== "--yes") fail(`nothing is kept about '${args[2]}'`);
  save();
} else if (args[0] === "list") print(state.skills.map(({ name, summary }) => ({ name, summary, group: "test" })));
else if (args[0] === "route") print(state.skills);
else if (what === "memory where") print({ visible: ["here", "global"] });
else if (what === "memory read") {
  if (state.memory === "off") {
    print({ ok: false, error: "memory is off; turn it on with: titrate memory on" });
    process.exitCode = 1;
  } else if (args[2] === "get") print({ ok: true, note: { id: "n1", text: "the text of a note" } });
  else if (args[2] === "list") print({ ok: true, items: [{ id: "n1", title: "A note", type: "decision", modified: "2026-12-30T12:00:00+00:00" }] });
  else print({ ok: true, items: [{ id: "n1", title: "A note", snippet: "text" }] });
} else if (args[0] === "ui") {
  fs.writeFileSync(path.join(folder, "ui.pid"), String(process.pid));
  setInterval(() => {}, 1000);
} else if (args[0] === "install") print("fake install ran");
else if (args[0] === "update") {
  console.error("Resolved 12 packages\nerror: something went wrong");
  if (state.update) print(`Titrate, installed with uv.\n\u2713 ${state.update}`);
  else {
    fail("uv was not found; run this yourself: uv tool upgrade titrate-ai");
    fail("the update did not finish.");
  }
}
else fail(`unknown: ${args.join(" ")}`);
