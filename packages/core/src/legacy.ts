import fs from "node:fs";
import { backupDirectory, loadRegistry, saveRegistry } from "./registry.js";
import { allSettingsTargets, type SettingsTarget } from "./editors.js";
import { pathFor } from "./env.js";
import { atomicWrite, readText, secureBackup } from "./fsx.js";
import { CONFIG_ITEMS } from "./links.js";
import { detectSessionMode } from "./sessions.js";
import { hasLegacyBlock, legacyBlockDir, setConfigDir } from "./settings.js";
import type { Env } from "./types.js";
import { validateConfigDir, validateName } from "./validate.js";

export interface LegacyReport {
  registryFound: boolean;
  imported: string[];
  skipped: { name: string; reason: string }[];
  settingsCleaned: SettingsTarget[];
  dryRun: boolean;
}

/**
 * Migrate from the earlier "claude-hesap" prototype: import its account list and replace its
 * marker block in settings.json with a normal entry. The old registry file is left untouched.
 */
export function migrateLegacy(env: Env, opts: { dryRun?: boolean } = {}): LegacyReport {
  const p = pathFor(env);
  const legacyFile = env.vars["CLAUDE_HESAP_REGISTRY"] ?? p.join(env.home, ".config", "claude-hesap", "hesaplar.json");
  const report: LegacyReport = { registryFound: false, imported: [], skipped: [], settingsCleaned: [], dryRun: opts.dryRun === true };
  const reg = loadRegistry(env);

  let old: Record<string, unknown> = {};
  try {
    old = JSON.parse(fs.readFileSync(legacyFile, "utf8")) as Record<string, unknown>;
    report.registryFound = true;
  } catch {
    /* no legacy registry */
  }
  for (const [name, dir] of Object.entries(old)) {
    try {
      if (typeof dir !== "string") throw new Error("directory is not a string");
      validateName(name);
      if (reg.accounts[name]) throw new Error("already registered");
      const abs = validateConfigDir(env, dir, reg);
      const shareConfig = CONFIG_ITEMS.some((i) => fs.existsSync(p.join(abs, i)));
      reg.accounts[name] = { dir: abs, sessions: fs.existsSync(abs) ? detectSessionMode(env, abs) : "isolated", shareConfig };
      report.imported.push(name);
    } catch (err) {
      report.skipped.push({ name, reason: (err as Error).message });
    }
  }
  if (!opts.dryRun && report.imported.length > 0) saveRegistry(env, reg);

  for (const t of allSettingsTargets(env)) {
    const before = readText(t.file);
    if (!hasLegacyBlock(before)) continue;
    const dir = legacyBlockDir(before);
    // Keep pointing at the same folder, now as a plain entry (setConfigDir strips the legacy block first).
    const after = setConfigDir(before, dir, t.file);
    if (!opts.dryRun) {
      secureBackup(t.file, backupDirectory(env), `legacy-${t.editor.replace(/\W+/g, "_")}-${t.scope.replace(/\W+/g, "_")}`);
      atomicWrite(t.file, after);
    }
    report.settingsCleaned.push(t);
  }
  return report;
}
