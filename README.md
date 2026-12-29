# Titrate for VS Code

**See the AI sessions at work in your project, the files they hold and the skills you can use, without a terminal.** A small companion for [Titrate](https://invincible2511.github.io/titrate/), the free, open source toolkit for AI tools.

The extension has no logic of its own: it runs the `titrate` command on your computer and shows the answer.

## What you get

- **Status bar**: how many AI sessions are at work in this folder, and how many heavy commands are waiting on this computer. Click it to open the panel.
- **AI sessions panel**: each session with the files it has claimed. Click a file to open it. Only files inside your open folder can be opened.
- **Search skills**: describe your task or type a name, and open the skill that fits.
- **Search notes**: when Titrate's memory is on, find and read your notes for this project.
- **Open dashboard**: starts `titrate ui`, which opens in a window of its own or in your browser. It stops when you close VS Code; close its window yourself.
- **Set up Titrate**: runs `titrate install` in a terminal, with the sharing between sessions if you tick it. Titrate shows what it would change and asks first.

## Install

1. Install this extension and open the Titrate panel in the activity bar.
2. No Titrate yet? Press **Install Titrate**. The install command is typed into a terminal, and nothing runs until you press Enter.
3. Press **Set up Titrate** to connect your AI tools. Tick **Share work between AI sessions** to see them in the panel.

Sessions appear once they share their work through Titrate, which is off until you turn it on. Start new sessions afterwards. More in [Work in several sessions](https://invincible2511.github.io/titrate/how-to/work-in-several-sessions/).

You need VS Code 1.100 and Titrate 0.10.0, or newer. If your Titrate is older, update it the way you installed it: `uv tool upgrade titrate-ai`, `pipx upgrade titrate-ai`, `pip install --upgrade titrate-ai`, `npm install -g titrate-ai@latest`, `brew upgrade titrate` or `scoop update titrate`.

## Delete or purge a session

Both buttons are on the session's line. Both name the session and ask first.

| | Delete session | Purge session |
|---|---|---|
| Puts the session out and frees its files | yes | yes |
| Erases its messages, log lines and hint history | no, the log stays | yes, and this cannot be undone |
| The same in a terminal | `titrate coord stop NAME` | `titrate coord purge NAME` |

Neither ends the AI session itself, so close it in its own window first. Neither touches your files, your saved notes or the AI tool's own chat history. Purge covers every session in the project that had that name. Deleted sessions stay listed under **Deleted sessions** for seven days, so you can still purge them.

## Privacy and safety

- No telemetry, no account, and the extension makes no network connection of its own.
- It does nothing in a folder you have not trusted.
- It never runs a `titrate` that lies inside your open folder. If you open your whole home folder, that includes the usual place of the command, and the panel says so.
- Commands are started directly, never through a shell. Text from AI sessions is shown as plain text.
- It asks Titrate for news every 15 seconds while the panel is visible, otherwise once a minute, and only while the window has the focus.

## What it does not do

- It does not stop or start AI sessions, and it does not lock files.
- It adds no skills and no tools to your AI tools, so it costs no tokens.
- It does not connect VS Code's own chat to Titrate. `titrate install` does that.

## Setting

`titrate.path`: the full path of the `titrate` command, if it is not on PATH or in a usual place. It is a setting for this computer, so a project cannot change it.

Questions and ideas are welcome in [issues](https://github.com/invincible2511/titrate-vscode/issues).

## Licence

[MIT](LICENSE)
