import fs from "node:fs";
import { backupDirectory, loadRegistry, saveRegistry } from "./registry.js";
import { defaultConfigDir, normKey } from "./env.js";
import { allSettingsTargets, type SettingsTarget } from "./editors.js";
import { MultiseatError } from "./errors.js";
import { atomicWrite, ensureDir, readText, secureBackup } from "./fsx.js";
import { readEmail } from "./identity.js";
import { detectSessionMode, isolateSessions, shareConfig, shareSessions, type SessionChange } from "./sessions.js";
import { readConfigDir, setConfigDir } from "./settings.js";
import { DEFAULT_ACCOUNT, type AccountRecord, type Env, type Registry, type SessionMode } from "./types.js";
import { defaultDirFor, validateConfigDir, validateName } from "./validate.js";

export interface AccountInfo {
  name: string;
  dir: string;
  isDefault: boolean;
  sessions: SessionMode;
  shareConfig: boolean;
  email: string | null;
  dirExists: boolean;
  active: boolean;
}

export interface TargetState {
  target: SettingsTarget;
  /** CLAUDE_CONFIG_DIR value, null when unset, undefined when the file could not be parsed. */
  dir: string | null | undefined;
  /** Account name this resolves to ("default", a registered name, or `unknown`). */
  account: string | "unknown" | null;
  error?: string;
}

export function accountOfDir(env: Env, reg: Registry, dir: string | null): string | "unknown" {
  if (dir === null) return DEFAULT_ACCOUNT;
  const k = normKey(env, dir);
  if (k === normKey(env, defaultConfigDir(env))) return DEFAULT_ACCOUNT;
  for (const [name, rec] of Object.entries(reg.accounts)) if (normKey(env, rec.dir) === k) return name;
  return "unknown";
}

export function inspectTargets(env: Env, targets: SettingsTarget[] = allSettingsTargets(env)): TargetState[] {
  const reg = loadRegistry(env);
  return targets.map((target) => {
    try {
      const dir = readConfigDir(readText(target.file), target.file);
      return { target, dir, account: accountOfDir(env, reg, dir) };
    } catch (err) {
      return { target, dir: undefined, account: null, error: (err as Error).message };
    }
  });
}

/** The account every given settings file agrees on, or null when they disagree / can't be read / none. */
export function agreedAccount(states: TargetState[]): string | null {
  if (states.length === 0) return null;
  const set = new Set(states.map((s) => s.account));
  if (set.size !== 1) return null;
  return [...set][0] ?? null;
}

/** The account every settings file of every editor agrees on (null otherwise). */
export function currentAccount(env: Env, states: TargetState[] = inspectTargets(env)): string | null {
  return agreedAccount(states);
}

export interface ActiveSummary {
  /** Account every editor agrees on; null when editors differ or any file is inconsistent/unreadable. */
  overall: string | null;
  /** Per editor: its account, or null when that editor's own files disagree/can't be read. */
  perEditor: Record<string, string | null>;
  /** True when some single editor's files (profiles) disagree or are unreadable: a real problem. */
  broken: boolean;
}

/** Consistency is judged per editor: a Cursor without Claude Code must not make VS Code look broken. */
export function summarizeActive(states: TargetState[]): ActiveSummary {
  const byEditor = new Map<string, TargetState[]>();
  for (const s of states) byEditor.set(s.target.editor, [...(byEditor.get(s.target.editor) ?? []), s]);
  const perEditor: Record<string, string | null> = {};
  for (const [editor, list] of byEditor) perEditor[editor] = agreedAccount(list);
  const values = Object.values(perEditor);
  const broken = values.some((v) => v === null);
  const distinct = new Set(values);
  return { overall: !broken && distinct.size === 1 ? (values[0] ?? null) : null, perEditor, broken };
}

export function listAccounts(env: Env, opts: { email?: boolean } = {}): AccountInfo[] {
  const reg = loadRegistry(env);
  const cur = summarizeActive(inspectTargets(env)).overall;
  const withEmail = opts.email !== false;
  const def = defaultConfigDir(env);
  const out: AccountInfo[] = [
    {
      name: DEFAULT_ACCOUNT,
      dir: def,
      isDefault: true,
      sessions: "shared",
      shareConfig: true,
      email: withEmail ? readEmail(env, def) : null,
      dirExists: fs.existsSync(def),
      active: cur === DEFAULT_ACCOUNT,
    },
  ];
  for (const [name, rec] of Object.entries(reg.accounts).sort(([a], [b]) => a.localeCompare(b))) {
    out.push({
      name,
      dir: rec.dir,
      isDefault: false,
      sessions: fs.existsSync(rec.dir) ? detectSessionMode(env, rec.dir) : rec.sessions,
      shareConfig: rec.shareConfig,
      email: withEmail ? readEmail(env, rec.dir) : null,
      dirExists: fs.existsSync(rec.dir),
      active: cur === name,
    });
  }
  return out;
}

export interface AddOptions {
  dir?: string;
  sessions?: SessionMode;
  shareConfig?: boolean;
}

export interface AddResult {
  account: AccountRecord & { name: string };
  changes: SessionChange[];
}

export function addAccount(env: Env, name: string, opts: AddOptions = {}): AddResult {
  validateName(name);
  const reg = loadRegistry(env);
  if (reg.accounts[name]) throw new MultiseatError("ACCOUNT_EXISTS", `Account "${name}" already exists`);
  const dir = validateConfigDir(env, opts.dir ?? defaultDirFor(env, name), reg);
  const sessions = opts.sessions ?? "shared";
  const share = opts.shareConfig !== false;
  ensureDir(dir, 0o700);
  const changes: SessionChange[] = [];
  changes.push(...(sessions === "shared" ? shareSessions(env, dir) : isolateSessions(env, dir)));
  if (share) changes.push(...shareConfig(env, dir));
  const rec: AccountRecord = { dir, sessions, shareConfig: share };
  reg.accounts[name] = rec;
  saveRegistry(env, reg);
  return { account: { name, ...rec }, changes };
}

export function removeAccount(env: Env, name: string): { dir: string } {
  const reg = loadRegistry(env);
  const rec = reg.accounts[name];
  if (!rec) throw new MultiseatError("UNKNOWN_ACCOUNT", `Unknown account "${name}"`);
  const states = inspectTargets(env);
  if (states.some((s) => s.account === name)) {
    throw new MultiseatError("ACCOUNT_ACTIVE", `Account "${name}" is currently active`, "Switch to another account first.");
  }
  delete reg.accounts[name];
  saveRegistry(env, reg);
  return { dir: rec.dir };
}

/**
 * Give an account a new name. Only the registry key changes: the folder (and the login stored in it) stays
 * where it is, and settings files point at the folder, not the name, so an active account stays active.
 */
export function renameAccount(env: Env, from: string, to: string): { dir: string } {
  const reg = loadRegistry(env);
  const rec = reg.accounts[from];
  if (!rec) throw new MultiseatError("UNKNOWN_ACCOUNT", `Unknown account "${from}"`);
  validateName(to);
  if (to === from) return { dir: rec.dir };
  if (reg.accounts[to]) throw new MultiseatError("ACCOUNT_EXISTS", `Account "${to}" already exists`);
  // Rebuild so the renamed account keeps its position in the file.
  const accounts: Registry["accounts"] = {};
  for (const [name, r] of Object.entries(reg.accounts)) accounts[name === from ? to : name] = r;
  reg.accounts = accounts;
  saveRegistry(env, reg);
  return { dir: rec.dir };
}

export function setSessions(env: Env, name: string, mode: SessionMode, opts: { copy?: boolean } = {}): SessionChange[] {
  const reg = loadRegistry(env);
  const rec = reg.accounts[name];
  if (!rec) throw new MultiseatError("UNKNOWN_ACCOUNT", `Unknown account "${name}"`);
  if (!fs.existsSync(rec.dir)) throw new MultiseatError("INVALID_DIR", `Account folder is missing: ${rec.dir}`);
  const changes = mode === "shared" ? shareSessions(env, rec.dir) : isolateSessions(env, rec.dir, opts.copy === true);
  rec.sessions = mode;
  saveRegistry(env, reg);
  return changes;
}

export interface UseTargetResult {
  target: SettingsTarget;
  changed: boolean;
  backup?: string;
}

export interface UseResult {
  account: string;
  dir: string | null;
  dryRun: boolean;
  targets: UseTargetResult[];
}

/**
 * Point every editor settings file at `name` (or clear the override for "default").
 * All files are parsed and the new contents computed BEFORE anything is written, so a syntax error
 * in one file aborts the whole switch with nothing changed. Each changed file is backed up first.
 */
export function useAccount(env: Env, name: string, opts: { dryRun?: boolean; targets?: SettingsTarget[] } = {}): UseResult {
  const reg = loadRegistry(env);
  let dir: string | null;
  if (name === DEFAULT_ACCOUNT) dir = null;
  else {
    const rec = reg.accounts[name];
    if (!rec) throw new MultiseatError("UNKNOWN_ACCOUNT", `Unknown account "${name}"`, "Run `multiseat list` to see accounts.");
    if (!fs.existsSync(rec.dir)) throw new MultiseatError("INVALID_DIR", `Account folder is missing: ${rec.dir}`, `Recreate it with: multiseat add ${name}`);
    dir = rec.dir;
  }
  const targets = opts.targets ?? allSettingsTargets(env);
  if (targets.length === 0) {
    throw new MultiseatError("NO_EDITORS", "No VS Code settings found", "Open VS Code once, or set CLAUDE_MULTISEAT_SETTINGS_DIRS to its User folder.");
  }
  const plan = targets.map((t) => {
    const before = readText(t.file);
    return { t, before, after: setConfigDir(before, dir, t.file) };
  });
  const results: UseTargetResult[] = [];
  const written: { file: string; backup: string }[] = [];
  const bdir = backupDirectory(env);
  try {
    for (const { t, before, after } of plan) {
      const changed = before !== after;
      const res: UseTargetResult = { target: t, changed };
      if (changed && !opts.dryRun) {
        const tag = `${t.editor.replace(/\W+/g, "_")}-${t.scope.replace(/\W+/g, "_")}-settings`;
        res.backup = secureBackup(t.file, bdir, tag);
        atomicWrite(t.file, after);
        written.push({ file: t.file, backup: res.backup });
      }
      results.push(res);
    }
  } catch (err) {
    for (const w of written.reverse()) {
      try {
        atomicWrite(w.file, readText(w.backup));
      } catch {
        /* best effort; the backup file still exists for manual recovery */
      }
    }
    throw err;
  }
  return { account: name, dir, dryRun: opts.dryRun === true, targets: results };
}

export function resolveAccountDir(env: Env, name: string): string {
  if (name === DEFAULT_ACCOUNT) return defaultConfigDir(env);
  const rec = loadRegistry(env).accounts[name];
  if (!rec) throw new MultiseatError("UNKNOWN_ACCOUNT", `Unknown account "${name}"`);
  return rec.dir;
}
