import fs from "node:fs";
import { pathFor } from "./env.js";
import { ensureDir } from "./fsx.js";
import type { Env } from "./types.js";

export interface EditorDir {
  editor: string;
  /** The editor's `User` directory (contains settings.json and profiles/). */
  userDir: string;
}

const EDITORS = ["Code", "Code - Insiders", "VSCodium", "Cursor"] as const;

/** All candidate `User` directories for this platform (they may not exist). */
export function candidateUserDirs(env: Env): EditorDir[] {
  const p = pathFor(env);
  let base: string;
  if (env.platform === "darwin") base = p.join(env.home, "Library", "Application Support");
  else if (env.platform === "win32") base = env.vars["APPDATA"] ?? p.join(env.home, "AppData", "Roaming");
  else {
    const xdg = env.vars["XDG_CONFIG_HOME"];
    base = xdg && p.isAbsolute(xdg) ? xdg : p.join(env.home, ".config");
  }
  return EDITORS.map((editor) => ({ editor, userDir: p.join(base, editor, "User") }));
}

/**
 * Editors present on this machine. CLAUDE_MULTISEAT_SETTINGS_DIRS (path-delimited) overrides detection,
 * e.g. for portable installs (`<portable>/data/user-data/User`).
 */
export function detectEditors(env: Env): EditorDir[] {
  const override = env.vars["CLAUDE_MULTISEAT_SETTINGS_DIRS"];
  const p = pathFor(env);
  if (override) {
    return override
      .split(p.delimiter)
      .filter(Boolean)
      .map((d) => ({ editor: "custom", userDir: p.resolve(d) }))
      .filter((e) => isDir(e.userDir));
  }
  return candidateUserDirs(env).filter((e) => isDir(e.userDir));
}

function isDir(d: string): boolean {
  try {
    return fs.statSync(d).isDirectory();
  } catch {
    return false;
  }
}

export interface SettingsTarget {
  editor: string;
  /** "global" or the profile directory id. */
  scope: string;
  file: string;
}

/**
 * User-level settings files for an editor: the default profile plus every named profile.
 * Profiles do NOT inherit the default profile's settings, so all of them must be written for a
 * switch to be effective in every window.
 */
export function settingsTargets(env: Env, ed: EditorDir): SettingsTarget[] {
  const p = pathFor(env);
  const out: SettingsTarget[] = [];
  const global = p.join(ed.userDir, "settings.json");
  if (fs.existsSync(global)) out.push({ editor: ed.editor, scope: "global", file: global });
  const profiles = p.join(ed.userDir, "profiles");
  let names: string[] = [];
  try {
    names = fs.readdirSync(profiles);
  } catch {
    /* no profiles */
  }
  for (const name of names.sort()) {
    const f = p.join(profiles, name, "settings.json");
    try {
      if (fs.statSync(f).isFile()) out.push({ editor: ed.editor, scope: name, file: f });
    } catch {
      /* e.g. profiles/builtin has no settings.json */
    }
  }
  return out;
}

export function allSettingsTargets(env: Env): SettingsTarget[] {
  return detectEditors(env).flatMap((e) => settingsTargets(env, e));
}

export interface ProfileLocation {
  userDir: string;
  /** null = default profile */
  profileId: string | null;
}

/**
 * Locate the running window's profile from an extension's `globalStorageUri.fsPath`:
 *   <User>/globalStorage/<ext>                      (default profile)
 *   <User>/profiles/<id>/globalStorage/<ext>        (named profile)
 * Works for portable installs too. Returns null when the path does not look like either.
 */
export function locateProfile(fsPath: string): ProfileLocation | null {
  const sep = fsPath.includes("\\") && !fsPath.includes("/") ? "\\" : "/";
  const parts = fsPath.split(/[\\/]/);
  const i = parts.lastIndexOf("globalStorage");
  if (i < 1) return null;
  const named = parts[i - 2] === "profiles" && i >= 3;
  const userParts = parts.slice(0, named ? i - 2 : i);
  const userDir = userParts.join(sep) || sep;
  return { userDir, profileId: named ? (parts[i - 1] as string) : null };
}

/** Path of the running profile's settings.json (it may not exist yet). */
export function profileSettingsFile(env: Env, loc: ProfileLocation): string {
  const p = pathFor(env);
  return loc.profileId ? p.join(loc.userDir, "profiles", loc.profileId, "settings.json") : p.join(loc.userDir, "settings.json");
}

/**
 * Settings targets for the editor the extension runs in: every profile that has a settings file,
 * plus the running profile's own file (created as `{}` if it does not exist yet, so the switch
 * takes effect in this window).
 */
export function runningEditorTargets(env: Env, loc: ProfileLocation, editor: string): SettingsTarget[] {
  const own = profileSettingsFile(env, loc);
  if (!fs.existsSync(own)) {
    ensureDir(pathFor(env).dirname(own), 0o755);
    fs.writeFileSync(own, "{}\n", { flag: "wx", mode: 0o600 });
  }
  return settingsTargets(env, { editor, userDir: loc.userDir });
}

/** `vscode.env.appName` -> the editor name used for its settings folder. */
export function editorFromAppName(appName: string): string | null {
  const a = appName.toLowerCase();
  if (a.includes("cursor")) return "Cursor";
  if (a.includes("vscodium")) return "VSCodium";
  if (a.includes("insiders")) return "Code - Insiders";
  if (a.includes("visual studio code")) return "Code";
  return null;
}
