# Contributing

Thank you for helping. This repository holds only the VS Code extension. Titrate itself, with its commands and skills, lives in [titrate](https://github.com/invincible2511/titrate).

```bash
npm ci --ignore-scripts
npm run check          # types and lint
npm test               # logic, without VS Code
npm run test:vscode    # a real VS Code with a throwaway profile and a stand-in for titrate
npm run package        # builds the .vsix file
```

You need Node.js 24.5 or newer. `npm run test:vscode -- 1.100.0` tests the oldest supported VS Code. With `TITRATE_REAL` set to the full path of a `titrate` command, the same tests use that one, with throwaway settings.

To try your changes, run `npm run build` and then `code --extensionDevelopmentPath=<this folder> <a project>`.

Before opening a pull request:

- every check above passes;
- if you changed what users see, update `README.md` and `CHANGELOG.md`;
- keep it small: what Titrate can do itself belongs in Titrate.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): a first line such as `fix: keep the panel open after a purge`, at most 72 characters, then a blank line and any detail.
