// Stands in for uv and for the titrate it installs: a copy of node under their names loads this first (NODE_OPTIONS).
const fs = require("node:fs");
const path = require("node:path");

const me = path.basename(process.execPath).replace(/\.exe$/, "");
if (process.env.FAKE_TOOLS && (me === "uv" || me === "titrate")) {
  const bin = path.dirname(process.execPath);
  const titrate = path.join(bin, process.platform === "win32" ? "titrate.exe" : "titrate");
  const folder = path.join(path.dirname(process.env.FAKE_TOOLS), "tools", "titrate-ai");
  const list = process.env.FAKE_LIST;
  const said = [me, ...process.argv.slice(1).map((a, i) => (i ? a : path.basename(a)))].join(" ");
  fs.appendFileSync(process.env.FAKE_TOOLS, said + "\n");
  if (process.env.FAKE_FAILS && said.startsWith(process.env.FAKE_FAILS)) {
    console.error("no internet");
    process.exit(2);
  }
  if (said.startsWith("uv tool install")) {
    fs.rmSync(titrate, { force: true });
    fs.linkSync(process.env.FAKE_PROGRAM, titrate); // a copy of 80 MB each time would be slow
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "uv-receipt.toml"), "");
  }
  if (said === "uv tool dir") console.log(path.dirname(folder));
  if (said === "uv tool dir --bin") console.log(bin);
  if (said.startsWith("uv tool uninstall")) {
    fs.rmSync(titrate);
    fs.rmSync(folder, { recursive: true });
  }
  if (said.startsWith("titrate install")) {
    fs.mkdirSync(path.dirname(list), { recursive: true });
    fs.writeFileSync(list, "{}");
  }
  if (said.startsWith("titrate uninstall") && !process.env.FAKE_STUCK) fs.rmSync(list, { force: true });
  process.exit(0);
}
