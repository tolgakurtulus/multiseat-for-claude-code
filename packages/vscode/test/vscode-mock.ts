/* Minimal in-memory stand-in for the `vscode` module, aliased in vitest.config.ts. */
type Fn = (...a: never[]) => unknown;

export const state = {
  user: new Map<string, unknown>(), // "section.key" -> user (global) value
  workspace: new Map<string, unknown>(), // workspace-level overrides
  folder: new Map<string, unknown>(),
  settings: new Map<string, unknown>([["multiseat.confirmReload", true], ["multiseat.showEmail", true]]),
  trusted: true,
  updates: [] as { key: string; value: unknown; target: number }[],
  commands: new Map<string, Fn>(),
  executed: [] as string[],
  infos: [] as string[],
  warnings: [] as string[],
  errors: [] as string[],
  output: [] as string[],
  // scripted answers for dialogs, consumed in order
  quickPicks: [] as unknown[],
  inputs: [] as (string | undefined)[],
  buttons: [] as (string | undefined)[],
  configListeners: [] as ((e: { affectsConfiguration(s: string): boolean }) => void)[],
  trustListeners: [] as (() => void)[],
  bar: { text: "", tooltip: "" as unknown, command: "" as unknown, shown: false },
  reset(): void {
    this.user.clear();
    this.workspace.clear();
    this.folder.clear();
    this.settings = new Map<string, unknown>([["multiseat.confirmReload", true], ["multiseat.showEmail", true]]);
    this.trusted = true;
    for (const k of ["updates", "executed", "infos", "warnings", "errors", "output", "quickPicks", "inputs", "buttons", "configListeners", "trustListeners"] as const) (this[k] as unknown[]).length = 0;
    this.commands.clear();
    this.bar = { text: "", tooltip: "", command: "", shown: false };
  },
};

export const env = { appName: "Visual Studio Code" };

export const StatusBarAlignment = { Left: 1, Right: 2 };
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };

const disposable = { dispose(): void {} };

export const window = {
  createStatusBarItem(): unknown {
    return {
      set text(v: string) {
        state.bar.text = v;
      },
      get text() {
        return state.bar.text;
      },
      set tooltip(v: unknown) {
        state.bar.tooltip = v;
      },
      set command(v: unknown) {
        state.bar.command = v;
      },
      show() {
        state.bar.shown = true;
      },
      dispose() {},
    };
  },
  createOutputChannel(): unknown {
    return { appendLine: (s: string) => state.output.push(s), clear: () => (state.output.length = 0), show() {}, dispose() {} };
  },
  async showQuickPick(items: unknown[]): Promise<unknown> {
    const a = state.quickPicks.shift();
    if (typeof a === "function") return (a as (i: unknown[]) => unknown)(items);
    return a;
  },
  async showInputBox(opts: { validateInput?: (v: string) => string | undefined }): Promise<string | undefined> {
    const v = state.inputs.shift();
    if (v !== undefined && opts.validateInput?.(v)) return undefined;
    return v;
  },
  async showInformationMessage(msg: string): Promise<string | undefined> {
    state.infos.push(msg);
    return state.buttons.shift();
  },
  async showWarningMessage(msg: string): Promise<string | undefined> {
    state.warnings.push(msg);
    return state.buttons.shift();
  },
  async showErrorMessage(msg: string): Promise<undefined> {
    state.errors.push(msg);
    return undefined;
  },
};

export const commands = {
  registerCommand(id: string, fn: Fn): unknown {
    state.commands.set(id, fn);
    return disposable;
  },
  async executeCommand(id: string): Promise<void> {
    state.executed.push(id);
  },
};

export const workspace = {
  get isTrusted(): boolean {
    return state.trusted;
  },
  getConfiguration(section: string): unknown {
    const k = (key: string): string => `${section}.${key}`;
    return {
      get: (key: string, def?: unknown) => (state.settings.has(k(key)) ? state.settings.get(k(key)) : def),
      inspect: (key: string) => ({ globalValue: state.user.get(k(key)), workspaceValue: state.workspace.get(k(key)), workspaceFolderValue: state.folder.get(k(key)) }),
      async update(key: string, value: unknown, target: number): Promise<void> {
        state.updates.push({ key: k(key), value, target });
        if (value === undefined) state.user.delete(k(key));
        else state.user.set(k(key), value);
        for (const l of state.configListeners) l({ affectsConfiguration: (s: string) => k(key).startsWith(s) });
      },
    };
  },
  onDidChangeConfiguration(l: (e: { affectsConfiguration(s: string): boolean }) => void): unknown {
    state.configListeners.push(l);
    return disposable;
  },
  onDidGrantWorkspaceTrust(l: () => void): unknown {
    state.trustListeners.push(l);
    return disposable;
  },
};
