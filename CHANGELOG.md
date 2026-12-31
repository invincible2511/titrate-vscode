# Changelog

Notable changes to Titrate for VS Code. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-31

### Added

- Files that an AI session holds are marked with AI in the Explorer, with the session's title. When you open one, the status bar names the session. The setting `titrate.markHeldFiles` turns both off.
- A notice when two sessions want the same file, with a button to the dashboard, where you decide who gets it. The panel and the status bar show it until it is settled. **Do not show again**, or the setting `titrate.notifyOnConflict`, turns the notice off.
- A Notes part in the panel, closed until you open it, with the 20 newest notes for this project. Click one to read it, or search them all.

### Changed

- Search notes moved from the menu of the sessions to the Notes part of the panel. It is still in the command palette.

## [0.2.1] - 2026-12-29

### Added

- Update Titrate, in the panel's menu, gets the newest Titrate while your AI tools stay open. With Titrate 0.10.0, which cannot do that yet, the panel says so and shows the steps.

### Fixed

- With Titrate 0.10.0, sessions show as "Claude Code, started 12:12" instead of a name such as claude-8fdf.
- When an update of Titrate fails, the message says why, instead of the first lines another program printed.

## [0.2.0] - 2026-12-29

### Added

- Install Titrate with one button. The extension says what it will do and asks you to agree, then installs Titrate and connects your AI tools. No terminal is needed.
- A walkthrough for the first steps, under Get started with Titrate.
- Remove Titrate from this computer, a command that disconnects your AI tools and removes the program. Your notes stay.
- When you remove the extension, the Titrate that it installed goes too, after VS Code has been closed and started again, unless another editor still has the extension. The new setting `titrate.removeWithExtension` turns that off. A Titrate you installed yourself is never removed.
- Pictures in the description, and a [privacy policy](https://github.com/invincible2511/titrate-vscode/blob/main/PRIVACY.md).

### Changed

- With Titrate 0.11.0 or newer, sessions show by their title instead of a name such as claude-8fdf.

### Fixed

- Open dashboard shows at once that it is working. Titrate and the browser can take a few seconds to start.

## [0.1.0] - 2026-12-29

### Added

- A panel with the AI sessions at work in your project and the files they have claimed, and a status bar item that counts them and the heavy commands that wait.
- Delete session and Purge session, which both ask first.
- Search for skills, and for your notes when memory is on.
- Buttons to install Titrate, set it up, with the sharing between sessions if you want it, and open its dashboard.
