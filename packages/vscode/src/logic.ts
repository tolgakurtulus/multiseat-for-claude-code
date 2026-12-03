import { DEFAULT_ACCOUNT, VAR_NAME, accountOfDir, type AccountInfo, type Env, type Registry } from "@multiseat/core";

/** Shape of `WorkspaceConfiguration.inspect()` for claudeCode.environmentVariables. */
export interface Inspected {
  globalValue?: unknown;
  workspaceValue?: unknown;
  workspaceFolderValue?: unknown;
}

export function dirFromEnvVars(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const hit = value.find((e) => typeof e === "object" && e !== null && (e as { name?: unknown }).name === VAR_NAME) as { value?: unknown } | undefined;
  return typeof hit?.value === "string" && hit.value !== "" ? hit.value : null;
}

/** Which account this window's user settings select ("default" when no override). */
export function activeAccountName(env: Env, reg: Registry, inspected: Inspected): string {
  return accountOfDir(env, reg, dirFromEnvVars(inspected.globalValue));
}

/**
 * A workspace (or folder) settings file can set claudeCode.environmentVariables and silently
 * redirect Claude Code to another config dir. Report that instead of hiding it.
 */
export function workspaceOverride(inspected: Inspected): "workspace" | "folder" | null {
  if (dirFromEnvVars(inspected.workspaceFolderValue) !== null) return "folder";
  if (dirFromEnvVars(inspected.workspaceValue) !== null) return "workspace";
  return null;
}

export interface PickItem {
  label: string;
  description: string;
  detail: string;
  account: string;
}

export function pickItems(accounts: AccountInfo[], showEmail: boolean): PickItem[] {
  return accounts.map((a) => ({
    label: `${a.active ? "$(check) " : ""}${a.name}`,
    description: [showEmail ? a.email : null, a.isDefault ? null : `sessions: ${a.sessions}`].filter(Boolean).join("  ·  "),
    detail: a.dirExists ? a.dir : `${a.dir}  (folder missing)`,
    account: a.name,
  }));
}

export function statusText(active: string, overridden: boolean): string {
  return `${overridden ? "$(warning)" : "$(arrow-swap)"} ${active === DEFAULT_ACCOUNT ? "default" : active}`;
}
