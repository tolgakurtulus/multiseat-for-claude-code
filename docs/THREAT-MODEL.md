# Threat model

**Assets:** login tokens (Keychain / `.credentials.json`); `settings.json` files (may hold connection strings); session transcripts and memory (may contain secrets); the user's choice of active account.

| # | Threat | Mitigation | Where |
|---|---|---|---|
| 1 | Tool leaks or mixes up credentials | Never opened; deny-list for sharing; only the e-mail field is read | `links.ts`, `identity.ts`, tests |
| 2 | Malicious/odd account name or folder (`../`, NUL, home, root, overlap) | Name regex; absolute folder required; overlap/home/root rejected | `validate.ts` |
| 3 | Shell injection through paths or arguments | No shell strings; per-shell quoting; `.cmd` metacharacters rejected | `shell.ts`, `run.ts` |
| 4 | Malicious workspace redirects Claude to another config dir | Writes only user settings; warns on workspace/folder overrides; refuses mutations when untrusted | `extension.ts`, `logic.ts` |
| 5 | Corrupting the user's settings | `jsonc-parser` edits; parse-all-then-write; atomic writes; rollback; backups | `settings.ts`, `accounts.ts`, `fsx.ts` |
| 6 | Other local users read backups/registry | `0700` folders, `0600` files; `doctor` flags loose permissions | `fsx.ts`, `doctor.ts` |
| 7 | Data loss when sharing/isolating sessions | No-clobber merge; links removed without following; nothing deleted | `links.ts`, `sessions.ts` |
| 8 | Symlink tricks | Removal uses `lstat` and refuses non-links; links point only to the default account's allow-listed folders | `fsx.ts`, `links.ts` |
| 9 | Compromised dependency or release | One bundled dependency, lockfile, `--ignore-scripts`, SHA-pinned Actions, CodeQL, provenance | `.github/` |
| 10 | Data exfiltration | No network code, no telemetry | whole codebase |

**Out of scope:** an attacker who already controls the user's account or home directory; vulnerabilities in Claude Code or VS Code themselves; confidentiality of session data between accounts the user chose to share it with.
