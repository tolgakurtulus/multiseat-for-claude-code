import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { MultiseatError } from "./errors.js";

export const ENV_KEY = "claudeCode.environmentVariables";
export const VAR_NAME = "CLAUDE_CONFIG_DIR";

export interface EnvVar {
  name: string;
  value: string;
  [k: string]: unknown;
}

const BOM = "﻿";

export function splitBom(text: string): { bom: string; body: string } {
  return text.startsWith(BOM) ? { bom: BOM, body: text.slice(1) } : { bom: "", body: text };
}

export function detectEol(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function parseSettings(body: string, file?: string): Record<string, unknown> {
  const errors: ParseError[] = [];
  const value = parse(body, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length > 0 || value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new MultiseatError(
      "SETTINGS_PARSE",
      `Cannot parse VS Code settings${file ? `: ${file}` : ""}`,
      "Fix the syntax error in settings.json (nothing was changed), then try again.",
    );
  }
  return value as Record<string, unknown>;
}

/**
 * Pure merge of the environmentVariables array: touches only the CLAUDE_CONFIG_DIR entry, keeps every
 * other variable (and unknown extra fields) exactly as the user wrote them.
 * Returns `undefined` when the key should not exist at all.
 */
export function mergeEnvVars(existing: unknown, dir: string | null): unknown[] | undefined {
  if (existing === undefined || existing === null) return dir ? [{ name: VAR_NAME, value: dir }] : undefined;
  if (!Array.isArray(existing)) {
    throw new MultiseatError(
      "SETTINGS_SHAPE",
      `"${ENV_KEY}" is not an array`,
      "Change it to an array of { name, value } objects (nothing was changed), then try again.",
    );
  }
  const isOurs = (e: unknown): boolean => typeof e === "object" && e !== null && (e as EnvVar).name === VAR_NAME;
  const idx = existing.findIndex(isOurs);
  const others = existing.filter((e) => !isOurs(e));
  if (!dir) {
    if (idx === -1) return existing; // nothing of ours to remove: leave user's array alone
    return others.length > 0 ? others : undefined;
  }
  const entry: EnvVar = { name: VAR_NAME, value: dir };
  if (idx === -1) return [...existing, entry];
  const next = [...existing];
  next[idx] = { ...(existing[idx] as object), ...entry };
  return next.filter((e, i) => !(isOurs(e) && i !== idx));
}

/** Current CLAUDE_CONFIG_DIR value in a settings.json text (null = not set). Throws on unparsable input. */
export function readConfigDir(text: string, file?: string): string | null {
  const { body } = splitBom(text);
  const obj = parseSettings(body, file);
  const vars = obj[ENV_KEY];
  if (!Array.isArray(vars)) return null;
  const hit = vars.find((e) => typeof e === "object" && e !== null && (e as EnvVar).name === VAR_NAME) as EnvVar | undefined;
  return typeof hit?.value === "string" && hit.value !== "" ? hit.value : null;
}

/**
 * Set (dir) or clear (null) CLAUDE_CONFIG_DIR, preserving comments, trailing commas, BOM and
 * CRLF/LF exactly (edits are computed by VS Code's own jsonc-parser).
 */
export function setConfigDir(original: string, dir: string | null, file?: string): string {
  // A block left by the old prototype contains the same key; drop it so we never end up with two.
  const text = stripLegacyBlock(original);
  const { bom, body } = splitBom(text);
  const obj = parseSettings(body, file);
  const next = mergeEnvVars(obj[ENV_KEY], dir);
  if (next === obj[ENV_KEY]) return text; // no-op
  const eol = detectEol(body);
  const edits = modify(body, [ENV_KEY], next, { formattingOptions: { insertSpaces: true, tabSize: 2, eol } });
  return bom + applyEdits(body, edits);
}

// Marker block written by the Python prototype ("claude-hesap"). Only used for migration.
const LEGACY_BEGIN = "// claude-hesap:begin";
const LEGACY_END = "// claude-hesap:end";
const LEGACY_RE = new RegExp(`[ \\t]*${LEGACY_BEGIN}[\\s\\S]*?${LEGACY_END}[ \\t]*(?:\\r?\\n)?`);

export function hasLegacyBlock(text: string): boolean {
  return LEGACY_RE.test(text);
}

/** The CLAUDE_CONFIG_DIR value inside a legacy block, if any. */
export function legacyBlockDir(text: string): string | null {
  const m = LEGACY_RE.exec(text);
  if (!m) return null;
  const v = /"CLAUDE_CONFIG_DIR"[\s\S]*?"value"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(m[0]);
  if (!v?.[1]) return null;
  try {
    return JSON.parse(`"${v[1]}"`) as string;
  } catch {
    return null;
  }
}

export function stripLegacyBlock(text: string): string {
  return text.replace(LEGACY_RE, "");
}
