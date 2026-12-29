# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for a security problem.

Include what you found, how to reproduce it, and the versions of the extension and of Titrate (`titrate --version`). You will get a first reply within seven days, and fixes ship in a patch release with a security advisory.

## Supported versions

Before version 1.0, only the latest release receives fixes.

## Scope

The extension runs on your machine. The areas that matter most are:

- finding the `titrate` command, which must never run a program from the open folder;
- names, paths and messages from AI sessions, which must never become an option, a link or a command, or open a file outside the open folder;
- folders you have not trusted, where it must do nothing.
