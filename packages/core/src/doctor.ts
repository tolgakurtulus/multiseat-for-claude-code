import fs from "node:fs";
import { inspectTargets, setSessions, summarizeActive } from "./accounts.js";
import { detectEditors } from "./editors.js";
import { defaultConfigDir, pathFor, registryFile } from "./env.js";
import { isDanglingLink, isLinkedTo, SESSION_ITEMS } from "./links.js";
import { loadRegistry } from "./registry.js";
import { readText } from "./fsx.js";
import { hasLegacyBlock } from "./settings.js";
import type { Env, SessionMode } from "./types.js";

export type Level = "ok" | "info" | "warn" | "error";
/** A fix that a program can apply without asking the user anything else. */
export type FixAction =
  | { kind: "chmod"; path: string; mode: number }
  | { kind: "sessions"; account: string; mode: SessionMode }
  /** Make every settings file of one editor agree; the caller decides on which account. */
  | { kind: "align"; editor: string };

export interface Check {
  id: string;
  level: Level;
  message: string;
  /** Human-readable fix (a command to run). */
  fix?: string;
  /** Present when the fix can be applied automatically. */
  action?: FixAction;
}

function modeOf(f: string): number | null {
  try {
    return fs.statSync(f).mode & 0o777;
  } catch {
    return null;
  }
}

/** Read-only health check. Looks at file modes and link targets only; never opens credential files. */
export function runDoctor(env: Env): Check[] {
  const checks: Check[] = [];
  const add = (id: string, level: Level, message: string, fix?: string, action?: FixAction): void => {
    const c: Check = { id, level, message };
    if (fix) c.fix = fix;
    if (action) c.action = action;
    checks.push(c);
  };
  const p = pathFor(env);
  const posix = env.platform !== "win32";

  let reg;
  try {
    reg = loadRegistry(env);
    add("registry", "ok", `Registry OK (${Object.keys(reg.accounts).length} account(s)): ${registryFile(env)}`);
  } catch (err) {
    add("registry", "error", (err as Error).message, "Fix or remove the registry file.");
    return checks;
  }

  const editors = detectEditors(env);
  if (editors.length === 0) add("editors", "warn", "No VS Code / Cursor / VSCodium settings found", "Open the editor once, or set CLAUDE_MULTISEAT_SETTINGS_DIRS.");
  else add("editors", "ok", `Editors: ${editors.map((e) => e.editor).join(", ")}`);

  const states = inspectTargets(env);
  for (const s of states) {
    if (s.error) add("settings-parse", "error", `${s.target.file}: ${s.error}`);
    else if (hasLegacyBlock(readText(s.target.file))) add("legacy", "warn", `Old claude-hesap block in ${s.target.file}`, "Run: multiseat migrate-legacy");
  }
  const summary = summarizeActive(states);
  const readable = states.filter((s) => !s.error);
  const byEditor = new Map<string, Set<string | null>>();
  for (const s of readable) byEditor.set(s.target.editor, (byEditor.get(s.target.editor) ?? new Set()).add(s.account));
  let inconsistent = false;
  for (const [editor, set] of byEditor) {
    if (set.size > 1) {
      inconsistent = true;
      add(`consistency:${editor}`, "warn", `${editor}: its profiles disagree on the active account (${[...set].join(", ")})`, "Run: multiseat use <account> to align them.", { kind: "align", editor });
    }
  }
  if (readable.some((s) => s.account === "unknown")) {
    add("consistency", "warn", "Settings point at a CLAUDE_CONFIG_DIR that is not a registered account", "Register it with: multiseat add <name> --dir <path>");
  } else if (!inconsistent && states.length > 0 && !summary.broken) {
    const accs = Object.entries(summary.perEditor);
    if (summary.overall) add("consistency", "ok", "All settings files agree on the active account");
    else add("consistency", "info", `Editors use different accounts (${accs.map(([e, a]) => `${e}=${a}`).join(", ")}). Fine if you only use Claude Code in one of them.`);
  }

  const base = defaultConfigDir(env);
  for (const [name, rec] of Object.entries(reg.accounts)) {
    if (!fs.existsSync(rec.dir)) {
      add(`dir:${name}`, "error", `[${name}] folder missing: ${rec.dir}`, `multiseat add ${name} --dir ${rec.dir}`);
      continue;
    }
    if (posix) {
      const m = modeOf(rec.dir);
      if (m !== null && (m & 0o077) !== 0) add(`perm:${name}`, "warn", `[${name}] folder is accessible by other users (mode ${m.toString(8)})`, `chmod 700 ${rec.dir}`, { kind: "chmod", path: rec.dir, mode: 0o700 });
      const c = modeOf(p.join(rec.dir, ".credentials.json"));
      if (c !== null && (c & 0o077) !== 0) add(`cred:${name}`, "error", `[${name}] .credentials.json is readable by others (mode ${c.toString(8)})`, `chmod 600 ${p.join(rec.dir, ".credentials.json")}`, { kind: "chmod", path: p.join(rec.dir, ".credentials.json"), mode: 0o600 });
    }
    for (const item of SESSION_ITEMS) {
      const dst = p.join(rec.dir, item);
      if (isDanglingLink(dst)) add(`link:${name}:${item}`, "error", `[${name}] ${item} is a broken link`, `multiseat sessions ${name} ${rec.sessions}`, { kind: "sessions", account: name, mode: rec.sessions });
      else if (rec.sessions === "shared" && !isLinkedTo(dst, p.join(base, item))) add(`link:${name}:${item}`, "warn", `[${name}] ${item} is not linked to the default account but mode is "shared"`, `multiseat sessions ${name} shared`, { kind: "sessions", account: name, mode: "shared" });
      else if (rec.sessions === "isolated" && isLinkedTo(dst, p.join(base, item))) add(`link:${name}:${item}`, "warn", `[${name}] ${item} is linked but mode is "isolated"`, `multiseat sessions ${name} isolated`, { kind: "sessions", account: name, mode: "isolated" });
    }
  }
  if (posix) {
    const sd = p.dirname(registryFile(env));
    const m = modeOf(sd);
    if (m !== null && (m & 0o077) !== 0) add("state-perm", "warn", `Multiseat state folder is accessible by other users (mode ${m.toString(8)})`, `chmod 700 ${sd}`, { kind: "chmod", path: sd, mode: 0o700 });
  }
  if (!checks.some((c) => c.level === "warn" || c.level === "error")) add("summary", "ok", "No problems found");
  return checks;
}

/**
 * Apply a doctor fix that needs no further input. "align" needs an account choice and an editor's
 * settings files, so the caller handles it (e.g. with `useAccount`); it is rejected here.
 */
export function applyFix(env: Env, action: FixAction): string {
  switch (action.kind) {
    case "chmod":
      fs.chmodSync(action.path, action.mode);
      return `chmod ${action.mode.toString(8)} ${action.path}`;
    case "sessions":
      setSessions(env, action.account, action.mode);
      return `sessions ${action.account} ${action.mode}`;
    default:
      throw new Error(`"${action.kind}" fixes need the caller to choose an account`);
  }
}
