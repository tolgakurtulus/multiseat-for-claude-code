/* Minimal in-memory stand-in for the `vscode` module, aliased in vitest.config.ts. */
type Fn = (...a: never[]) => unknown;

export const state = {
  user: new Map<string, unknown>(), // "section.key" -> user (global) value
  workspace: new Map<string, unknown>(), // workspace-level overrides
  folder: new Map<string, unknown>(),
  settings: new Map<string, unknown>([["multiseat.confirmReload", true], ["multiseat.showEmail", true]]),
  trusted: true,
  folders: undefined as unknown[] | undefined, // workspace.workspaceFolders
  updates: [] as { key: string; value: unknown; target: number }[],
  commands: new Map<string, Fn>(),
  executed: [] as string[],
  infos: [] as string[],
  warnings: [] as string[],
  errors: [] as string[],
  output: [] as string[],
  // scripted answers for dialogs, consumed in order
  quickPicks: [] as unknown[],
  pickerItems: [] as unknown[][], // items shown by each createQuickPick()
  inputs: [] as (string | undefined)[],
  buttons: [] as (string | undefined)[],
  configListeners: [] as ((e: { affectsConfiguration(s: string): boolean }) => void)[],
  trustListeners: [] as (() => void)[],
  bar: { text: "", tooltip: "" as unknown, command: "" as unknown, color: undefined as unknown, shown: false },
  reset(): void {
    this.user.clear();
    this.workspace.clear();
    this.folder.clear();
    this.settings = new Map<string, unknown>([["multiseat.confirmReload", true], ["multiseat.showEmail", true]]);
    this.trusted = true;
    this.folders = undefined;
    for (const k of ["updates", "executed", "infos", "warnings", "errors", "output", "quickPicks", "pickerItems", "inputs", "buttons", "configListeners", "trustListeners"] as const) (this[k] as unknown[]).length = 0;
    this.commands.clear();
    this.bar = { text: "", tooltip: "", command: "", color: undefined, shown: false };
  },
};

export const env = { appName: "Visual Studio Code" };

export const StatusBarAlignment = { Left: 1, Right: 2 };
export const QuickPickItemKind = { Separator: -1, Default: 0 };
export class ThemeIcon {
  constructor(public id: string) {}
}
export class ThemeColor {
  constructor(public id: string) {}
}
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
      set color(v: unknown) {
        state.bar.color = v;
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
  /**
   * Scripted via state.quickPicks like showQuickPick: a function receives the items and returns the chosen item,
   * `{ __add: true }` / `{ __title: "pin" }` (title button), `{ __toggle: item }` / `{ __act: "rename", item }`
   * (item button) or undefined (dismissed).
   */
  createQuickPick(): unknown {
    const h: { accept?: () => void; button?: (b: unknown) => void; itemButton?: (e: { item: unknown; button: unknown }) => void; hide?: () => void } = {};
    const qp = {
      items: [] as unknown[],
      selectedItems: [] as unknown[],
      buttons: [] as unknown[],
      title: "",
      placeholder: "",
      matchOnDetail: false,
      onDidAccept: (f: () => void) => ((h.accept = f), disposable),
      onDidTriggerButton: (f: (b: unknown) => void) => ((h.button = f), disposable),
      onDidTriggerItemButton: (f: (e: { item: unknown; button: unknown }) => void) => ((h.itemButton = f), disposable),
      onDidHide: (f: () => void) => ((h.hide = f), disposable),
      show(): void {
        state.pickerItems.push(qp.items);
        let a = state.quickPicks.shift();
        if (typeof a === "function") a = (a as (i: unknown[]) => unknown)(qp.items);
        const r = a as { __add?: boolean; __title?: string; __toggle?: unknown; __act?: string; item?: unknown } | undefined;
        const btn = (list: unknown, act: string): unknown => ((list as { act: string }[] | undefined) ?? []).find((b) => b.act === act);
        queueMicrotask(() => {
          if (r?.__add || r?.__title) h.button?.(btn(qp.buttons, r.__title ?? "add"));
          else if (r?.__toggle) h.itemButton?.({ item: r.__toggle, button: btn((r.__toggle as { buttons?: unknown }).buttons, "toggle") });
          else if (r?.__act) h.itemButton?.({ item: r.item, button: btn((r.item as { buttons?: unknown }).buttons, r.__act) });
          else if (r) {
            qp.selectedItems = [r];
            h.accept?.();
          } else h.hide?.();
        });
      },
      dispose(): void {},
    };
    return qp;
  },
  async showQuickPick(items: unknown[], opts?: unknown): Promise<unknown> {
    state.pickerItems.push(items);
    const a = state.quickPicks.shift();
    if (typeof a === "function") return (a as (i: unknown[], o: unknown) => unknown)(items, opts);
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
  get workspaceFolders(): unknown[] | undefined {
    return state.folders;
  },
  getConfiguration(section: string): unknown {
    const k = (key: string): string => `${section}.${key}`;
    return {
      // most specific wins: folder > workspace > user > state.settings (test defaults) > caller default
      get: (key: string, def?: unknown) => {
        for (const m of [state.folder, state.workspace, state.user, state.settings]) if (m.has(k(key))) return m.get(k(key));
        return def;
      },
      inspect: (key: string) => ({ globalValue: state.user.get(k(key)), workspaceValue: state.workspace.get(k(key)), workspaceFolderValue: state.folder.get(k(key)) }),
      async update(key: string, value: unknown, target: number): Promise<void> {
        state.updates.push({ key: k(key), value, target });
        const m = target === ConfigurationTarget.Workspace ? state.workspace : target === ConfigurationTarget.WorkspaceFolder ? state.folder : state.user;
        if (value === undefined) m.delete(k(key));
        else m.set(k(key), value);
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
