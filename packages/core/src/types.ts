export type SessionMode = "shared" | "isolated";

export interface AccountRecord {
  /** Absolute path of this account's CLAUDE_CONFIG_DIR. */
  dir: string;
  /** shared: projects/ (sessions + memory) and file-history/ are linked to the default account's. */
  sessions: SessionMode;
  /** Whether CLAUDE.md, agents/, skills/, commands/ are linked to the default account's. */
  shareConfig: boolean;
}

export interface Registry {
  version: 1;
  accounts: Record<string, AccountRecord>;
}

export const DEFAULT_ACCOUNT = "default";

/** Everything platform/user specific lives here so tests can inject a sandbox. */
export interface Env {
  home: string;
  platform: NodeJS.Platform;
  vars: Record<string, string | undefined>;
}
