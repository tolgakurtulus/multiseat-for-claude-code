import {
  MultiseatError,
  addAccount,
  allSettingsTargets,
  detectShell,
  envStatement,
  inspectTargets,
  listAccounts,
  migrateLegacy,
  removeAccount,
  renameAccount,
  resolveAccountDir,
  summarizeActive,
  runDoctor,
  setSessions,
  spawnClaude,
  useAccount,
  type Env,
  type SessionMode,
  type SettingsTarget,
  type ShellKind,
} from "@multiseat/core";

declare const __VERSION__: string;

export interface IO {
  out(s: string): void;
  err(s: string): void;
}

interface Parsed {
  cmd: string | undefined;
  args: string[];
  flags: Record<string, string | true>;
  rest: string[];
}

const BOOL_FLAGS = new Set(["json", "dry-run", "no-email", "no-share-config", "copy", "help", "version"]);
const VALUE_FLAGS = new Set(["dir", "sessions", "shell", "editor"]);

export function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { cmd: undefined, args: [], flags: {}, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--") {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const key = a.slice(2, eq === -1 ? undefined : eq);
      if (BOOL_FLAGS.has(key)) out.flags[key] = true;
      else if (VALUE_FLAGS.has(key)) {
        const v = eq !== -1 ? a.slice(eq + 1) : argv[++i];
        if (v === undefined) throw new MultiseatError("INVALID_NAME", `--${key} needs a value`);
        out.flags[key] = v;
      } else throw new MultiseatError("INVALID_NAME", `Unknown option --${key}`, "Run: multiseat help");
    } else if (out.cmd === undefined) out.cmd = a;
    else out.args.push(a);
  }
  return out;
}

export const HELP = `multiseat - switch between multiple Claude Code accounts without signing out
(unofficial; not affiliated with Anthropic)

Usage: multiseat <command> [options]

Commands:
  list                         Show accounts and which one is active
  status                       Show the active account and per-file state
  add <name> [options]         Register a new account (creates its own folder)
      --dir <path>             Folder to use (default: ~/.claude-<name>)
      --sessions shared|isolated   Share conversation history with the default account (default: shared)
      --no-share-config        Do not link CLAUDE.md / agents / skills / commands
  use <name|default>           Switch VS Code to that account (then reload the window)
      --dry-run                Show what would change, write nothing
      --editor <name>          Only this editor (e.g. code, cursor, vscodium); default: all detected
  sessions <name> <shared|isolated> [--copy]
                               Change how an account stores sessions
  rename <old> <new>           Rename an account (its folder and login stay where they are)
  remove <name>                Forget an account (its folder and login are left untouched)
  env <name|default> [--shell posix|fish|powershell|cmd]
                               Print a statement that selects the account in a terminal
  run <name|default> [-- args] Start \`claude\` for that account in this terminal
  doctor                       Check the setup (read-only)
  migrate-legacy [--dry-run]   Import accounts from the old claude-hesap prototype

Global options: --json (list, status, use, doctor), --help, --version

Credentials are never read, copied or modified. Sign in once per account with /login.`;

/** All detected editors' settings, or only those matching --editor (case-insensitive substring, e.g. "code", "cursor"). */
function pickTargets(env: Env, flag: string | true | undefined): SettingsTarget[] {
  const all = allSettingsTargets(env);
  if (typeof flag !== "string") return all;
  const q = flag.toLowerCase();
  const exact = all.filter((t) => t.editor.toLowerCase() === q);
  const picked = exact.length > 0 ? exact : all.filter((t) => t.editor.toLowerCase().includes(q));
  if (picked.length === 0) {
    throw new MultiseatError("NO_EDITORS", `No settings found for editor "${flag}"`, `Detected: ${[...new Set(all.map((t) => t.editor))].join(", ") || "none"}`);
  }
  return picked;
}

function line(io: IO, s = ""): void {
  io.out(s + "\n");
}

function need(args: string[], n: number, usage: string): void {
  if (args.length < n) throw new MultiseatError("INVALID_NAME", `Missing argument. Usage: multiseat ${usage}`);
}

export async function main(argv: string[], env: Env, io: IO): Promise<number> {
  try {
    const { cmd, args, flags, rest } = parseArgs(argv);
    const json = flags["json"] === true;
    if (flags["version"] === true || cmd === "version") {
      line(io, __VERSION__);
      return 0;
    }
    if (!cmd || flags["help"] === true || cmd === "help") {
      line(io, HELP);
      return 0;
    }
    switch (cmd) {
      case "list":
      case "ls": {
        const accounts = listAccounts(env, { email: flags["no-email"] !== true });
        if (json) {
          line(io, JSON.stringify(accounts, null, 2));
          return 0;
        }
        for (const a of accounts) {
          const mark = a.active ? "*" : " ";
          const who = a.email ? `  ${a.email}` : "";
          const mode = a.isDefault ? "" : `  [sessions: ${a.sessions}]`;
          line(io, `${mark} ${a.name.padEnd(14)} ${a.dir}${mode}${who}${a.dirExists ? "" : "  (folder missing)"}`);
        }
        if (!accounts.some((a) => a.active)) line(io, "\nNo single active account (settings files disagree or are missing). Run: multiseat status");
        return 0;
      }
      case "status": {
        const states = inspectTargets(env, pickTargets(env, flags["editor"]));
        const sum = summarizeActive(states);
        if (json) {
          line(io, JSON.stringify({ active: sum.overall, perEditor: sum.perEditor, targets: states.map((s) => ({ editor: s.target.editor, scope: s.target.scope, file: s.target.file, account: s.account, error: s.error })) }, null, 2));
          return sum.broken ? 1 : 0;
        }
        if (sum.overall) line(io, `Active account: ${sum.overall}`);
        else if (!sum.broken) line(io, `Active account differs per editor: ${Object.entries(sum.perEditor).map(([e, a]) => `${e}=${a}`).join(", ")}`);
        else line(io, "Active account: (inconsistent or unknown)");
        for (const s of states) line(io, `  ${s.target.editor} / ${s.target.scope}: ${s.error ? "ERROR " + s.error : s.account}`);
        return sum.broken ? 1 : 0;
      }
      case "add": {
        need(args, 1, "add <name> [--dir PATH] [--sessions shared|isolated]");
        const mode = flags["sessions"];
        if (mode !== undefined && mode !== "shared" && mode !== "isolated") throw new MultiseatError("INVALID_NAME", "--sessions must be shared or isolated");
        const opts: Parameters<typeof addAccount>[2] = { shareConfig: flags["no-share-config"] !== true };
        if (typeof flags["dir"] === "string") opts.dir = flags["dir"];
        if (mode) opts.sessions = mode as SessionMode;
        const r = addAccount(env, args[0] as string, opts);
        line(io, `Added "${r.account.name}" -> ${r.account.dir}  [sessions: ${r.account.sessions}]`);
        line(io, `Next: multiseat use ${r.account.name}, reload the VS Code window, then run /login in Claude Code.`);
        return 0;
      }
      case "use":
      case "switch": {
        need(args, 1, "use <name|default>");
        const r = useAccount(env, args[0] as string, { dryRun: flags["dry-run"] === true, targets: pickTargets(env, flags["editor"]) });
        if (json) {
          line(io, JSON.stringify({ account: r.account, dir: r.dir, dryRun: r.dryRun, targets: r.targets.map((t) => ({ editor: t.target.editor, scope: t.target.scope, file: t.target.file, changed: t.changed })) }, null, 2));
          return 0;
        }
        for (const t of r.targets) line(io, `${t.changed ? (r.dryRun ? "would update" : "updated     ") : "unchanged   "}  ${t.target.editor} / ${t.target.scope}`);
        line(io, `${r.dryRun ? "[dry run] " : ""}Active account: ${r.account}`);
        if (!r.dryRun) line(io, "Now reload VS Code: Cmd/Ctrl+Shift+P -> Developer: Reload Window");
        return 0;
      }
      case "rename":
      case "mv": {
        need(args, 2, "rename <old> <new>");
        const r = renameAccount(env, args[0] as string, args[1] as string);
        line(io, `Renamed "${args[0]}" to "${args[1]}". Its folder did not move: ${r.dir}`);
        return 0;
      }
      case "remove":
      case "rm": {
        need(args, 1, "remove <name>");
        const r = removeAccount(env, args[0] as string);
        line(io, `Removed "${args[0]}" from the registry. Its folder was left in place: ${r.dir}`);
        line(io, "To fully sign out of that account, run /logout inside it before deleting the folder.");
        return 0;
      }
      case "sessions": {
        need(args, 2, "sessions <name> <shared|isolated> [--copy]");
        const mode = args[1];
        if (mode !== "shared" && mode !== "isolated") throw new MultiseatError("INVALID_NAME", "Mode must be shared or isolated");
        const ch = setSessions(env, args[0] as string, mode, { copy: flags["copy"] === true });
        for (const c of ch) line(io, `${c.item}: ${c.action}${c.conflicts ? ` (${c.conflicts} conflicting entries kept in ${c.leftover})` : ""}`);
        line(io, "Close Claude Code windows that use this account before relying on the new setting.");
        return 0;
      }
      case "env": {
        need(args, 1, "env <name|default>");
        const name = args[0] as string;
        const dir = name === "default" ? null : resolveAccountDir(env, name);
        const sh = (typeof flags["shell"] === "string" ? flags["shell"] : detectShell(env.platform, env.vars)) as ShellKind;
        if (!["posix", "fish", "powershell", "cmd"].includes(sh)) throw new MultiseatError("INVALID_NAME", "--shell must be posix, fish, powershell or cmd");
        line(io, envStatement(dir, sh));
        return 0;
      }
      case "run": {
        need(args, 1, "run <name|default> [-- claude args]");
        const dir = resolveAccountDir(env, args[0] as string);
        const child = spawnClaude(env, dir, rest);
        return await new Promise<number>((resolve) => {
          child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
          child.on("error", (e) => {
            io.err(`error: ${e.message}\n`);
            resolve(1);
          });
        });
      }
      case "doctor": {
        const checks = runDoctor(env);
        if (json) line(io, JSON.stringify(checks, null, 2));
        else {
          const icon = { ok: "ok   ", info: "info ", warn: "WARN ", error: "ERROR" } as const;
          for (const c of checks) {
            line(io, `${icon[c.level]} ${c.message}`);
            if (c.fix) line(io, `       fix: ${c.fix}`);
          }
        }
        return checks.some((c) => c.level === "error") ? 1 : 0;
      }
      case "migrate-legacy": {
        const r = migrateLegacy(env, { dryRun: flags["dry-run"] === true });
        line(io, `${r.dryRun ? "[dry run] " : ""}Old registry ${r.registryFound ? "found" : "not found"}.`);
        for (const n of r.imported) line(io, `  imported: ${n}`);
        for (const s of r.skipped) line(io, `  skipped:  ${s.name} (${s.reason})`);
        for (const t of r.settingsCleaned) line(io, `  settings cleaned: ${t.editor} / ${t.scope}`);
        line(io, "The old registry and wrapper commands were not deleted; remove them yourself once everything works.");
        return 0;
      }
      default:
        io.err(`error: unknown command "${cmd}"\n\n${HELP}\n`);
        return 2;
    }
  } catch (err) {
    if (err instanceof MultiseatError) {
      io.err(`error: ${err.message}\n`);
      if (err.hint) io.err(`hint: ${err.hint}\n`);
      return 1;
    }
    io.err(`error: ${(err as Error).message}\n`);
    if (env.vars["MULTISEAT_DEBUG"]) io.err(`${(err as Error).stack ?? ""}\n`);
    return 2;
  }
}
