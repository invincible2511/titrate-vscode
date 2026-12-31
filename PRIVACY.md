# Privacy policy

This covers the extension Titrate for VS Code. Last changed: 31 December 2026.

**The extension collects nothing about you and sends nothing to us.** There is no telemetry and no account, and we run no server.

## What it reads and shows

It runs the `titrate` command on your computer and shows the answer: the titles of your AI sessions, the files they have claimed, skills, and your notes while the Notes part of the panel is open or when you search them. All of it stays on your computer.

## When it uses the internet

Only when you press **Agree and install** or **Update Titrate**. Your computer then downloads:

- [uv](https://docs.astral.sh/uv/) from `astral.sh` and GitHub, if you do not have it
- [Titrate](https://pypi.org/project/titrate-ai/) and the packages it needs from PyPI, and Python from GitHub if you have no suitable one

As with any download, those services see your internet address. Their own privacy policies apply: [Astral](https://astral.sh/legal/privacy), [PyPI](https://policies.python.org/pypi.org/Privacy-Notice/), [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

## What it keeps

Only after you press **Agree and install**, and only on your computer:

- `vscode-extension.json` in Titrate's settings folder. It holds when you agreed, the version of the extension, whether Titrate goes when the extension goes, and where things are: Titrate, uv, the extension folders of your editors, and the few settings of your system that say where programs and AI tools keep their files, such as PATH.
- A file with the time you agreed inside Titrate's program folder. It shows that the extension installed this copy.

Both are deleted when the extension removes Titrate. If you remove Titrate another way, the extension deletes the first file the next time it starts.

What Titrate itself keeps is described in [Privacy and your data](https://invincible2511.github.io/titrate/concepts/privacy-and-data/). Your AI tools have privacy policies of their own.

## Questions

Ask in [issues](https://github.com/invincible2511/titrate-vscode/issues). Please leave personal details out, because issues are public.
