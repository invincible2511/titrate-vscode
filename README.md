# Titrate for VS Code

**See the AI sessions at work in your project, the files they hold and the skills you can use, without a terminal.** A small companion for [Titrate](https://invincible2511.github.io/titrate/), the free, open source toolkit for AI tools.

The extension has no logic of its own: it runs the `titrate` command on your computer and shows the answer.

![The Titrate panel in VS Code: three AI sessions by their title with the files they are editing, one file that two of them want, and the newest notes](docs/sessions.png)

## What you get

- **Status bar**: how many AI sessions are at work in this folder, and how many heavy commands are waiting on this computer. Click it to open the panel.
- **AI sessions panel**: each session by its title, with the files it has claimed. Click a file to open it. Only files inside your open folder can be opened.
- **Marks in the Explorer**: a file that an AI session holds gets the letters AI. Point at it to see which session. When you open such a file, the status bar names the session too.
- **A notice when two sessions want the same file**, with a button to the dashboard, where you decide who gets it. It comes once for each clash.
- **Search skills**: describe your task or type a name, and open the skill that fits.
- **Notes**: when Titrate's memory is on, the 20 newest notes for this project, or for the first one if several folders are open. Click one to read it, or search them all.
- **Open dashboard**: opens in a window of its own or in your browser. It stops when you close VS Code; close its window yourself.
- **Install and set up Titrate** with one button, after you have seen what it does and agreed.

![The Explorer with files marked AI, a notice that two sessions want the same file, and the session that holds the open file in the status bar](docs/files.png)

![Search skills: the request "make this SQL query faster" finds sql-pro first](docs/skills.png)

The dashboard shows the same sessions with what each feature costs, and has a switch for every part:

![The Titrate dashboard in a browser](https://raw.githubusercontent.com/invincible2511/titrate/main/docs/assets/dashboard.png)

## Install

1. Install this extension and open the Titrate panel in the activity bar.
2. Press **Install Titrate**, read what it does, and press **Agree and install**.
3. Restart your AI tools. New sessions show up in the panel.

![The first steps in VS Code, with the button Install Titrate](docs/start.png)

If the extension finds a Titrate on your computer, it uses that one and installs nothing.

### What Agree and install does

This extension installs other software, and only after you agree:

- It downloads [Titrate](https://pypi.org/project/titrate-ai/) from PyPI.
- If you do not have them, it first downloads [uv](https://docs.astral.sh/uv/) from astral.sh and Python 3.11 or newer. The uv installer also adds its folder to your PATH.
- All of them are free and open source.
- It connects the AI tools it finds on your computer, such as Claude Code and Cursor: it adds Titrate to their settings. Titrate backs up each file that it edits itself. Where a tool has a command for this, as Claude Code and Codex do, it uses that.
- It switches on skills, memory, session sharing and overload protection. That adds about 1,500 tokens to each AI session, and you can switch parts off in the dashboard.

Every step is written to **Output > Titrate**.

### Removing it

When you remove the extension, the Titrate it installed goes too, the next time VS Code starts. Your notes and settings stay, and so do uv and Python. To keep Titrate, for example for the terminal, switch off **Titrate: Remove With Extension** in the settings first. **Remove Titrate from this computer** in the panel's menu does it at once. A Titrate that you installed yourself is never removed. If you have a second copy like that, run its `titrate install` again afterwards, because all copies share one list of connected tools.

Titrate also stays while another editor on this computer, such as Cursor, still has the extension, and when an AI tool could not be disconnected from it. On Windows a program that is running cannot be deleted. If an AI tool keeps Titrate running for more than ten minutes, only the connections are removed. You can then delete the program with `uv tool uninstall titrate-ai`.

### Update Titrate

VS Code updates this extension, and Titrate has its own updates. **Update Titrate** in the panel's menu gets the newest one while your AI tools stay open.

Titrate 0.10.0 cannot update itself yet, so its sessions show by tool and start time instead of by title, and the panel tells you so. Close your AI tools and VS Code once, then update it in a terminal the way you installed it: `uv tool upgrade titrate-ai`, `pipx upgrade titrate-ai`, `pip install --upgrade titrate-ai`, `npm install -g titrate-ai@latest`, `brew upgrade titrate` or `scoop update titrate`.

You need VS Code 1.100 and Titrate 0.10.0, or newer.

## Delete or purge a session

Both buttons are on the session's line. Both name the session and ask first.

| | Delete session | Purge session |
|---|---|---|
| Puts the session out and frees its files | yes | yes |
| Erases its messages, log lines and hint history | no, the log stays | yes, and this cannot be undone |
| The same in a terminal | `titrate coord stop NAME` | `titrate coord purge NAME` |

Neither ends the AI session itself, so close it in its own window first. Neither touches your files, your saved notes or the AI tool's own chat history. Purge covers every session in the project that had that name. Deleted sessions stay listed under **Deleted sessions** for seven days, so you can still purge them.

## Privacy and safety

- No telemetry and no account. The extension uses the internet only when you press **Agree and install**. See the [privacy policy](PRIVACY.md).
- It does nothing in a folder you have not trusted.
- It never runs a `titrate` that lies inside your open folder. If you open your whole home folder, that includes the usual place of the command, and the panel says so.
- Commands are started directly, not through a shell. The one exception is the installer of uv, which is a script. Text from AI sessions is shown as plain text.
- It asks Titrate for news every 15 seconds while the panel is visible, otherwise once a minute, and only while the window has the focus. The marks and the notice come from the same answer. The newest notes are read only while the Notes part of the panel is open, and not at every refresh: when you open it, press Refresh or change something here.

## What it does not do

- It does not stop or start AI sessions, and it does not lock files.
- The extension itself adds nothing to your AI sessions, so it costs no tokens. Titrate does, as described above.

## Settings

- `titrate.path`: the full path of the `titrate` command, if it is not on PATH or in a usual place. It is a setting for this computer, so a project cannot change it.
- `titrate.removeWithExtension`: remove the Titrate that this extension installed when the extension is removed. On unless you switch it off.
- `titrate.markHeldFiles`: mark files that an AI session holds, and name the session in the status bar. On unless you switch it off.
- `titrate.notifyOnConflict`: show a notice when two sessions want the same file. On unless you switch it off, or press **Do not show again**.

Questions and ideas are welcome in [issues](https://github.com/invincible2511/titrate-vscode/issues).

## Licence

[MIT](LICENSE)
