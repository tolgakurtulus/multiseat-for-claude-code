# Security policy

Multiseat sits next to login data, so it is built to touch as little as possible.

## Guarantees (backed by automated tests wherever a test can express them; see `packages/*/test`)

1. **Credentials are never opened.** The tool does not read, copy, back up, link, log or transmit the macOS Keychain entries or `.credentials.json`. The only field ever read from Claude's state files is `oauthAccount.emailAddress`, to label accounts (disable with `--no-email`).
2. **A hard deny-list for sharing.** Only `projects/`, `file-history/`, `CLAUDE.md`, `agents/`, `skills/` and `commands/` can be linked. `.credentials.json`, `.claude.json`, settings, policy files, plugins, sessions, shell snapshots and everything else are refused in code, not just by convention.
3. **No network, no telemetry.** The CLI has zero runtime dependencies and makes no network calls.
4. **No shell strings.** Child processes are started with argument arrays. Values printed by `multiseat env` are quoted per shell and tested against injection payloads. On Windows `.cmd` shims, arguments with `cmd.exe` metacharacters are rejected rather than escaped.
5. **Safe file handling.** Writes are atomic (temp file + rename) and keep existing permissions. Backups are stored in a `0700` folder as `0600` files (settings files may contain connection strings) and pruned to the newest 20. Account folders are created `0700`.
6. **Nothing is deleted.** Removing an account only unregisters it. Link removal never follows links. Session merges never overwrite; conflicting files stay where they are.
7. **Strict input validation.** Account names are `[A-Za-z0-9_-]{1,32}`; account folders must be absolute and must not be your home, a filesystem root, the default `~/.claude`, or overlap another account.
8. **All-or-nothing switching.** Every settings file is parsed and the result computed before the first write; a failure while writing restores the files already changed.
9. **Workspace trust.** The extension refuses to change anything in an untrusted workspace and **warns** when a workspace's own settings try to redirect `CLAUDE_CONFIG_DIR`.
10. **Supply chain.** Minimal dependencies (one runtime dependency, `jsonc-parser`, bundled), a committed lockfile, installs with `--ignore-scripts`, GitHub Actions pinned to commit SHAs, CodeQL, Dependabot, and npm releases with provenance.

## Known limits

- Anyone with write access to your user settings or home directory can already redirect Claude Code; Multiseat does not change that.
- Shared sessions mean a conversation (and per-project memory) is visible to every account that shares it. Use `isolated` where that matters.
- Session transcripts can contain secrets you typed or pasted. Multiseat never reads them.

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** on this repository (Security → Report a vulnerability). Do not open a public issue and never include tokens or credential files in a report. We aim to acknowledge reports within 3 working days.
