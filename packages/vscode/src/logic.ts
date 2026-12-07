import { DEFAULT_ACCOUNT, VAR_NAME, accountOfDir, type AccountInfo, type Env, type Registry, type SessionStats } from "@multiseat/core";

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

/** Per-account look of the status bar, from the `multiseat.accountStyles` setting. */
export interface AccountStyle {
  /** Codicon id, e.g. "briefcase". */
  icon?: string;
  /** "#rrggbb" or a theme color id such as "charts.red". */
  color?: string;
}

/** Read one account's style, ignoring malformed values (the setting is hand-editable JSON). */
export function styleOf(styles: unknown, name: string): AccountStyle {
  if (typeof styles !== "object" || styles === null) return {};
  const raw = (styles as Record<string, unknown>)[name];
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: AccountStyle = {};
  if (typeof r["icon"] === "string" && /^[a-z0-9-]+$/.test(r["icon"])) out.icon = r["icon"];
  if (typeof r["color"] === "string" && r["color"] !== "") out.color = r["color"];
  return out;
}

/** Short "how long ago" text: "just now", "5m ago", "3h ago", "2d ago", "3mo ago", "1y ago". */
export function relTime(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}

export function statsText(st: SessionStats, now: number): string {
  if (st.sessions === 0) return "no chats yet";
  const n = `${st.sessions} chat${st.sessions === 1 ? "" : "s"}`;
  return st.lastUsed === null ? n : `${n}, last ${relTime(st.lastUsed, now)}`;
}

export interface PickItem {
  label: string;
  description: string;
  detail: string;
  account: string;
}

export interface PickExtras {
  styles?: unknown;
  /** Session counts, only for accounts with their own history (default and isolated ones). */
  stats?: Record<string, SessionStats>;
  /** Account this folder asks for (`multiseat.folderAccount`). */
  pinned?: string | null;
  now?: number;
}

export function pickItems(accounts: AccountInfo[], showEmail: boolean, x: PickExtras = {}): PickItem[] {
  const now = x.now ?? Date.now();
  // Shared accounts keep their chats in the default account's folder, so its count includes theirs.
  const pooled = accounts.filter((a) => !a.isDefault && a.sessions === "shared").map((a) => a.name);
  return accounts.map((a) => {
    const icon = styleOf(x.styles, a.name).icon;
    const st = x.stats?.[a.name];
    const sessions = a.isDefault
      ? st
        ? `${statsText(st, now)}${pooled.length > 0 ? ` (with ${pooled.join(", ")})` : ""}`
        : null
      : a.sessions === "shared"
        ? "chats shared with default"
        : `own chats${st ? `: ${statsText(st, now)}` : ""}`;
    // Two accounts signed in with the same e-mail are easy to mix up; say so.
    const twin = showEmail && a.email ? accounts.find((o) => o !== a && o.email === a.email) : undefined;
    return {
      label: `${a.active ? "$(check) " : ""}${icon ? `$(${icon}) ` : ""}${a.name}`,
      description: [
        showEmail ? a.email : null,
        twin ? `$(warning) same login as ${twin.name}` : null,
        sessions,
        x.pinned === a.name ? "$(pin) this folder" : null,
      ]
        .filter(Boolean)
        .join("  ·  "),
      detail: a.dirExists ? a.dir : `${a.dir}  (folder missing)`,
      account: a.name,
    };
  });
}

export function statusText(active: string, overridden: boolean, icon?: string): string {
  return `${overridden ? "$(warning)" : `$(${icon ?? "arrow-swap"})`} ${active === DEFAULT_ACCOUNT ? "default" : active}`;
}
