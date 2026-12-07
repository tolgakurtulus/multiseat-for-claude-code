import * as vscode from "vscode";
import {
  DEFAULT_ACCOUNT,
  ENV_KEY,
  MultiseatError,
  addAccount,
  allSettingsTargets,
  applyFix,
  editorFromAppName,
  inspectTargets,
  listAccounts,
  loadRegistry,
  locateProfile,
  realEnv,
  removeAccount,
  renameAccount,
  runDoctor,
  runningEditorTargets,
  sessionStats,
  setSessions,
  useAccount,
  validateName,
  type Check,
  type Env,
  type SessionMode,
  type SessionStats,
  type SettingsTarget,
} from "@multiseat/core";
import { activeAccountName, pickItems, statusText, styleOf, workspaceOverride, type AccountStyle, type Inspected } from "./logic.js";

const CFG = "claudeCode";
const CFG_KEY = "environmentVariables";
/** workspaceState key: the folder account the user chose to override by switching by hand. */
const OVERRIDDEN = "multiseat.folderAccountOverridden";

/** Icons and colors offered by "Set Account Icon and Color" (any codicon / theme color also works in settings). */
const ICONS = ["briefcase", "home", "organization", "person", "rocket", "beaker", "star-full", "heart", "flame", "zap", "globe", "shield"];
const COLORS: { label: string; color: string }[] = [
  { label: "Red", color: "charts.red" },
  { label: "Orange", color: "charts.orange" },
  { label: "Yellow", color: "charts.yellow" },
  { label: "Green", color: "charts.green" },
  { label: "Blue", color: "charts.blue" },
  { label: "Purple", color: "charts.purple" },
];

function thisEditor(): string {
  return editorFromAppName(vscode.env.appName) ?? "current";
}

/**
 * Settings files of the editor this window runs in (every profile, plus the running profile's own file).
 * Profiles do not inherit each other's settings, so writing only the current profile would leave other
 * windows on the old account and make `multiseat status` report a mismatch.
 */
function runningTargets(env: Env, context: vscode.ExtensionContext): SettingsTarget[] {
  const editor = thisEditor();
  const loc = locateProfile(context.globalStorageUri.fsPath);
  if (loc) return runningEditorTargets(env, loc, editor);
  const all = allSettingsTargets(env);
  const mine = all.filter((t) => t.editor === editor);
  return mine.length > 0 ? mine : all;
}

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CFG);
}
function mine(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("multiseat");
}
function inspected(): Inspected {
  return (cfg().inspect(CFG_KEY) ?? {}) as Inspected;
}
function styles(): Record<string, AccountStyle> {
  const v = mine().get<unknown>("accountStyles", {});
  return typeof v === "object" && v !== null ? { ...(v as Record<string, AccountStyle>) } : {};
}
/** Account this folder asks for, or null when no folder is open / nothing is set. */
function folderAccount(): string | null {
  if (!vscode.workspace.workspaceFolders?.length) return null;
  const v = mine().get<string>("folderAccount", "");
  return typeof v === "string" && v !== "" ? v : null;
}
function label(name: string): string {
  return name === DEFAULT_ACCOUNT ? "the default account" : `"${name}"`;
}

function fail(err: unknown): void {
  if (err instanceof MultiseatError) {
    void vscode.window.showErrorMessage(`Multiseat: ${err.message}${err.hint ? ` — ${err.hint}` : ""}`);
  } else {
    void vscode.window.showErrorMessage(`Multiseat: ${(err as Error).message}`);
  }
}

/** Mutating commands refuse to run in an untrusted workspace. */
function trusted(): boolean {
  if (vscode.workspace.isTrusted) return true;
  void vscode.window.showWarningMessage("Multiseat: account changes are disabled in an untrusted workspace. Trust this workspace first.");
  return false;
}

async function afterSwitch(name: string): Promise<void> {
  if (mine().get<boolean>("confirmReload", true)) {
    const pick = await vscode.window.showInformationMessage(
      `Switched to ${label(name)}. Reload the window to apply? (This interrupts any running Claude Code session in this window.)`,
      "Reload Window",
      "Later",
    );
    if (pick === "Reload Window") await vscode.commands.executeCommand("workbench.action.reloadWindow");
  } else {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

type ItemAct = "toggle" | "rename" | "remove";
type TitleAct = "add" | "pin";
interface ActButton<A> extends vscode.QuickInputButton {
  act: A;
}

interface AcctItem extends vscode.QuickPickItem {
  /** Registered account this row stands for (absent on the "Add new account" row). */
  account?: string;
  /** Current session mode of a non-default account. */
  mode?: SessionMode;
  add?: true;
}

type PickResult = { item?: AcctItem; title?: TitleAct; act?: { kind: ItemAct; item: AcctItem } };

/**
 * Account picker with an "Add new account" row, title buttons (add, use for this folder) and per-account
 * buttons (sessions, rename, remove). A button click closes the picker and reports what was clicked, so the
 * caller can run the action and reopen an up-to-date picker.
 */
function pickAccount(items: AcctItem[], withPin: boolean, active: string | null): Promise<PickResult> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<AcctItem>();
    qp.title = active ? `Claude Code account: ${active}` : "Switch Claude Code account";
    qp.placeholder = "Pick an account to switch to (you stay signed in to all of them)";
    qp.matchOnDetail = true;
    qp.items = items;
    const buttons: ActButton<TitleAct>[] = [{ iconPath: new vscode.ThemeIcon("add"), tooltip: "Add new account", act: "add" }];
    if (withPin) buttons.push({ iconPath: new vscode.ThemeIcon("pin"), tooltip: "Use an account for this folder…", act: "pin" });
    qp.buttons = buttons;
    let done = false;
    const finish = (r: PickResult): void => {
      if (done) return;
      done = true;
      resolve(r);
      qp.dispose();
    };
    qp.onDidAccept(() => {
      const item = qp.selectedItems[0];
      finish(item?.add ? { title: "add" } : { item });
    });
    qp.onDidTriggerButton((b) => finish({ title: (b as ActButton<TitleAct>).act }));
    qp.onDidTriggerItemButton((e) => finish({ act: { kind: (e.button as ActButton<ItemAct>).act, item: e.item } }));
    qp.onDidHide(() => finish({}));
    qp.show();
  });
}

export function activate(context: vscode.ExtensionContext): void {
  const env = realEnv();
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  bar.command = "multiseat.switch";
  const out = vscode.window.createOutputChannel("Multiseat");

  const refresh = (known?: string): void => {
    try {
      const reg = loadRegistry(env);
      const name = known ?? activeAccountName(env, reg, inspected());
      const over = workspaceOverride(inspected());
      const st = styleOf(styles(), name);
      bar.text = statusText(name, over !== null, st.icon);
      bar.color = st.color ? (st.color.startsWith("#") ? st.color : new vscode.ThemeColor(st.color)) : undefined;
      const pinned = folderAccount();
      const pinNote = pinned ? `\nThis folder uses ${label(pinned)} (multiseat.folderAccount).` : "";
      bar.tooltip = over
        ? `Claude Code account is overridden by ${over} settings (${over === "folder" ? ".vscode/settings.json of a folder" : ".vscode/settings.json"}). Click to switch the user-level account.`
        : `Claude Code account: ${name}. Click to switch.${pinNote}`;
      bar.show();
    } catch (err) {
      bar.text = "$(error) Multiseat";
      bar.color = undefined;
      bar.tooltip = (err as Error).message;
      bar.show();
    }
  };

  /**
   * Remember a manual switch away from this folder's account, so that the folder check (which runs again
   * after the reload) does not undo the user's choice. Switching back to the folder's account forgets it.
   */
  async function noteManual(name: string): Promise<void> {
    const want = folderAccount();
    if (!want) return;
    await context.workspaceState.update(OVERRIDDEN, want === name ? undefined : want);
  }

  async function switchTo(name: string, manual = true): Promise<void> {
    if (manual) await noteManual(name);
    const r = useAccount(env, name, { targets: runningTargets(env, context) });
    out.appendLine(r.targets.map((t) => `${t.changed ? "updated" : "unchanged"}  ${t.target.editor} / ${t.target.scope}`).join("\n"));
    refresh(name);
    await afterSwitch(name);
  }

  /** Confirm, then apply a session mode to an account (shared/separate). */
  async function toggleSessions(name: string, mode: SessionMode): Promise<void> {
    const ok = await vscode.window.showWarningMessage(
      `Close any Claude Code window using "${name}" first. Existing sessions are merged or unlinked without deleting anything.`,
      { modal: true },
      "Continue",
    );
    if (ok !== "Continue") return;
    const changes = setSessions(env, name, mode);
    out.appendLine(changes.map((c) => `${c.item}: ${c.action}${c.leftover ? ` (conflicts kept in ${c.leftover})` : ""}`).join("\n"));
    void vscode.window.showInformationMessage(`Sessions for "${name}" are now ${mode}.`);
  }

  /** Ask for a named (non-default) account, unless one was given. */
  async function pickNamed(given: unknown, title: string): Promise<string | undefined> {
    if (typeof given === "string") return given;
    const accounts = listAccounts(env, { email: false }).filter((a) => !a.isDefault);
    if (accounts.length === 0) {
      void vscode.window.showInformationMessage("Multiseat: no accounts yet. Run \"Multiseat: Add Account\" first.");
      return undefined;
    }
    const acct = await vscode.window.showQuickPick(accounts.map((a) => ({ label: a.name, description: a.dir, name: a.name })), { title });
    return acct?.name;
  }

  async function setStyles(next: Record<string, AccountStyle>): Promise<void> {
    await mine().update("accountStyles", Object.keys(next).length > 0 ? next : undefined, vscode.ConfigurationTarget.Global);
  }

  const cmdSwitch = async (): Promise<void> => {
    try {
      for (;;) {
        const showEmail = mine().get<boolean>("showEmail", true);
        const accounts = listAccounts(env, { email: showEmail });
        const cur = activeAccountName(env, loadRegistry(env), inspected());
        for (const a of accounts) a.active = a.name === cur;
        const stats: Record<string, SessionStats> = {};
        for (const a of accounts) if (a.dirExists && (a.isDefault || a.sessions === "isolated")) stats[a.name] = sessionStats(env, a.dir);
        const pinned = folderAccount();
        const rows: AcctItem[] = pickItems(accounts, showEmail, { styles: styles(), stats, pinned }).map((p, i) => {
          const a = accounts[i]!;
          const shared = a.sessions === "shared";
          const buttons: ActButton<ItemAct>[] = a.isDefault
            ? []
            : [
                {
                  iconPath: new vscode.ThemeIcon(shared ? "link" : "debug-disconnect"),
                  tooltip: shared ? "Sessions are shared with the default account. Click to make them separate." : "Sessions are separate. Click to share them with the default account.",
                  act: "toggle",
                },
                { iconPath: new vscode.ThemeIcon("edit"), tooltip: "Rename", act: "rename" },
                { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Remove from Multiseat (folder and login stay on disk)", act: "remove" },
              ];
          return { label: p.label, description: p.description, detail: p.detail, account: p.account, mode: a.sessions, buttons };
        });
        // The active account goes first under its own heading, so the highlighted row is never mistaken for it.
        const activeRow = rows.find((r) => r.account === cur);
        const others = rows.filter((r) => r !== activeRow);
        const sep = (label: string): AcctItem => ({ label, kind: vscode.QuickPickItemKind.Separator });
        const shown: AcctItem[] = [
          ...(activeRow ? [sep("active now"), activeRow] : []),
          ...(others.length > 0 ? [sep(activeRow ? "switch to" : "accounts"), ...others] : []),
          sep(""),
          { label: "$(add) Add new account…", description: "choose a name and whether sessions are shared", add: true },
        ];
        const res = await pickAccount(shown, !!vscode.workspace.workspaceFolders?.length, activeRow ? cur : null);
        if (res.title === "add") {
          await cmdAdd();
          return;
        }
        if (res.title === "pin") {
          await cmdFolder();
          return;
        }
        if (res.act) {
          const name = res.act.item.account;
          if (!name || !trusted()) return;
          if (res.act.kind === "toggle") await toggleSessions(name, res.act.item.mode === "shared" ? "isolated" : "shared");
          else if (res.act.kind === "rename") await cmdRename(name);
          else await cmdRemove(name);
          continue;
        }
        const pick = res.item;
        if (!pick?.account || pick.account === cur) return;
        if (!trusted()) return;
        await switchTo(pick.account);
        return;
      }
    } catch (err) {
      fail(err);
    }
  };

  const cmdAdd = async (): Promise<void> => {
    try {
      if (!trusted()) return;
      const name = await vscode.window.showInputBox({
        title: "Add Claude Code account",
        prompt: "A short name (letters, digits, - or _)",
        validateInput: (v) => {
          try {
            validateName(v);
            return undefined;
          } catch (e) {
            return (e as Error).message;
          }
        },
      });
      if (!name) return;
      const mode = await vscode.window.showQuickPick(
        [
          { label: "Shared sessions", description: "Same conversation history & memory as the default account (recommended)", mode: "shared" as SessionMode },
          { label: "Separate sessions", description: "This account keeps its own private history", mode: "isolated" as SessionMode },
        ],
        { title: "How should this account store sessions?" },
      );
      if (!mode) return;
      const r = addAccount(env, name, { sessions: mode.mode });
      out.appendLine(`Added ${name} -> ${r.account.dir}`);
      const go = await vscode.window.showInformationMessage(`Added "${name}". Switch to it now? You will need to run /login once after reloading.`, "Switch", "Later");
      if (go === "Switch") await switchTo(name);
    } catch (err) {
      fail(err);
    }
  };

  const cmdRemove = async (given?: unknown): Promise<void> => {
    try {
      if (!trusted()) return;
      const name = await pickNamed(given, "Remove which account from Multiseat?");
      if (!name) return;
      if (inspectTargets(env).some((s) => s.account === name)) {
        throw new MultiseatError("ACCOUNT_ACTIVE", `Account "${name}" is currently active`, "Switch to another account first.");
      }
      const dir = loadRegistry(env).accounts[name]?.dir ?? "";
      const pinnedHere = folderAccount() === name;
      const ok = await vscode.window.showWarningMessage(
        `Remove "${name}" from Multiseat? Its folder (${dir}) and login stay on disk; run /logout inside it first if you also want to sign out.${pinnedHere ? " This folder's account setting will be cleared too." : ""}`,
        { modal: true },
        "Remove",
      );
      if (ok !== "Remove") return;
      removeAccount(env, name);
      out.appendLine(`Removed ${name} (folder left in place: ${dir})`);
      const st = styles();
      if (st[name]) {
        delete st[name];
        await setStyles(st);
      }
      if (pinnedHere) await mine().update("folderAccount", undefined, vscode.ConfigurationTarget.Workspace);
      refresh();
      void vscode.window.showInformationMessage(`Removed "${name}". Its folder was left in place.`);
    } catch (err) {
      fail(err);
    }
  };

  const cmdRename = async (given?: unknown): Promise<void> => {
    try {
      if (!trusted()) return;
      const from = await pickNamed(given, "Rename which account?");
      if (!from) return;
      const reg = loadRegistry(env);
      const to = await vscode.window.showInputBox({
        title: `Rename "${from}"`,
        prompt: "New name (the account's folder and login stay where they are)",
        value: from,
        validateInput: (v) => {
          if (v === from) return undefined;
          try {
            validateName(v);
          } catch (e) {
            return (e as Error).message;
          }
          return reg.accounts[v] ? `Account "${v}" already exists` : undefined;
        },
      });
      if (!to || to === from) return;
      renameAccount(env, from, to);
      out.appendLine(`Renamed ${from} -> ${to}`);
      const st = styles();
      if (st[from]) {
        st[to] = st[from]!;
        delete st[from];
        await setStyles(st);
      }
      if (folderAccount() === from) await mine().update("folderAccount", to, vscode.ConfigurationTarget.Workspace);
      refresh();
      void vscode.window.showInformationMessage(`Renamed "${from}" to "${to}". Other folders that use "${from}" in their settings need updating by hand.`);
    } catch (err) {
      fail(err);
    }
  };

  const cmdStyle = async (): Promise<void> => {
    try {
      const accounts = listAccounts(env, { email: false });
      const cur = styles();
      const acct = await vscode.window.showQuickPick(
        accounts.map((a) => {
          const s = styleOf(cur, a.name);
          return { label: `${s.icon ? `$(${s.icon}) ` : ""}${a.name}`, description: s.color ?? "", name: a.name };
        }),
        { title: "Set the status bar icon and color for…" },
      );
      if (!acct) return;
      const icon = await vscode.window.showQuickPick(
        [{ label: "$(arrow-swap) No icon", description: "the standard Multiseat icon", icon: "" }, ...ICONS.map((i) => ({ label: `$(${i}) ${i}`, description: "", icon: i }))],
        { title: `Icon for "${acct.name}"` },
      );
      if (!icon) return;
      const color = await vscode.window.showQuickPick(
        [{ label: "No color", description: "the theme's status bar color", color: "" }, ...COLORS.map((c) => ({ label: c.label, description: c.color, color: c.color }))],
        { title: `Color for "${acct.name}"` },
      );
      if (!color) return;
      const style: AccountStyle = {};
      if (icon.icon) style.icon = icon.icon;
      if (color.color) style.color = color.color;
      if (Object.keys(style).length > 0) cur[acct.name] = style;
      else delete cur[acct.name];
      await setStyles(cur);
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  /** Folders whose `multiseat.folderAccount` the user already declined in this window (no nagging). */
  const declined = new Set<string>();

  let checking = false;

  /** If this folder asks for an account other than the user-level one, offer to switch (or switch). */
  async function checkFolderAccount(): Promise<void> {
    if (checking) return;
    checking = true;
    try {
      await folderCheck();
    } finally {
      checking = false;
    }
  }
  async function folderCheck(): Promise<void> {
    const want = folderAccount();
    if (!want || !vscode.workspace.isTrusted || declined.has(want)) return;
    if (context.workspaceState.get<string>(OVERRIDDEN) === want) return; // the user switched away by hand
    const reg = loadRegistry(env);
    if (want !== DEFAULT_ACCOUNT && !reg.accounts[want]) {
      declined.add(want);
      void vscode.window.showWarningMessage(`Multiseat: this folder asks for the account "${want}", which is not registered. Add it, or change multiseat.folderAccount.`);
      return;
    }
    const cur = activeAccountName(env, reg, inspected());
    if (cur === want) return;
    if (mine().get<boolean>("autoSwitchFolderAccount", false)) {
      await switchTo(want, false);
      return;
    }
    const pick = await vscode.window.showInformationMessage(
      `This folder uses ${label(want)}, but Claude Code is on ${label(cur)}. Switch? (Other windows of this profile switch too.)`,
      "Switch",
      "Not now",
    );
    if (pick === "Switch") await switchTo(want, false);
    else declined.add(want);
  }

  const cmdFolder = async (): Promise<void> => {
    try {
      if (!vscode.workspace.workspaceFolders?.length) {
        void vscode.window.showInformationMessage("Multiseat: open a folder first.");
        return;
      }
      if (!trusted()) return;
      const pinned = folderAccount();
      const accounts = listAccounts(env, { email: false });
      const rows: { label: string; description: string; name: string | null }[] = accounts.map((a) => ({
        label: `${a.name === pinned ? "$(pin) " : ""}${a.name}`,
        description: a.isDefault ? "~/.claude" : a.dir,
        name: a.name,
      }));
      if (pinned) rows.push({ label: "$(close) Stop using a fixed account here", description: `currently ${pinned}`, name: null });
      const pick = await vscode.window.showQuickPick(rows, {
        title: "Use an account for this folder",
        placeHolder: "Saved as multiseat.folderAccount in this folder's settings; opening the folder offers to switch to it",
      });
      if (!pick) return;
      declined.clear();
      await context.workspaceState.update(OVERRIDDEN, undefined);
      // The configuration-change listener refreshes the status bar and offers the switch.
      await mine().update("folderAccount", pick.name ?? undefined, vscode.ConfigurationTarget.Workspace);
    } catch (err) {
      fail(err);
    }
  };

  const cmdSessions = async (): Promise<void> => {
    try {
      if (!trusted()) return;
      const accounts = listAccounts(env, { email: false }).filter((a) => !a.isDefault);
      if (accounts.length === 0) {
        void vscode.window.showInformationMessage("Multiseat: no accounts yet. Run \"Multiseat: Add Account\" first.");
        return;
      }
      const acct = await vscode.window.showQuickPick(accounts.map((a) => ({ label: a.name, description: `currently ${a.sessions}`, name: a.name })), { title: "Change session sharing for…" });
      if (!acct) return;
      const mode = await vscode.window.showQuickPick(
        [
          { label: "Shared with the default account", mode: "shared" as SessionMode },
          { label: "Separate (private to this account)", mode: "isolated" as SessionMode },
        ],
        { title: `Sessions for "${acct.name}"` },
      );
      if (!mode) return;
      await toggleSessions(acct.name, mode.mode);
    } catch (err) {
      fail(err);
    }
  };

  const cmdSwitchAll = async (): Promise<void> => {
    try {
      if (!trusted()) return;
      const accounts = listAccounts(env, { email: false });
      const pick = await vscode.window.showQuickPick(pickItems(accounts, false), { title: "Switch account in ALL profiles and editors" });
      if (!pick) return;
      await noteManual(pick.account);
      const r = useAccount(env, pick.account);
      out.appendLine(r.targets.map((t) => `${t.changed ? "updated" : "unchanged"}  ${t.target.editor} / ${t.target.scope}`).join("\n"));
      refresh(pick.account);
      await afterSwitch(pick.account);
    } catch (err) {
      fail(err);
    }
  };

  /** Offer the doctor's automatic fixes, apply the chosen ones, then run the doctor again. */
  async function offerFixes(checks: Check[]): Promise<boolean> {
    const editor = thisEditor();
    const seen = new Set<string>();
    const fixable = checks.filter((c) => {
      if (!c.action || (c.action.kind === "align" && c.action.editor !== editor)) return false;
      const k = JSON.stringify(c.action);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (fixable.length === 0) return false;
    const cur = activeAccountName(env, loadRegistry(env), inspected());
    const go = await vscode.window.showWarningMessage(`Multiseat: ${fixable.length} problem(s) can be fixed automatically.`, "Fix…", "Not now");
    if (go !== "Fix…" || !trusted()) return true;
    const describe = (c: Check): string => {
      const a = c.action!;
      if (a.kind === "chmod") return `Restrict permissions (chmod ${a.mode.toString(8)})`;
      if (a.kind === "sessions") return `Make "${a.account}" sessions ${a.mode} again`;
      return `Point every ${editor} profile at this window's account (${cur})`;
    };
    const chosen = await vscode.window.showQuickPick(
      fixable.map((c) => ({ label: describe(c), detail: c.message, picked: true, check: c })),
      { title: "Apply which fixes?", canPickMany: true },
    );
    if (!chosen || chosen.length === 0) return true;
    if (chosen.some((c) => c.check.action!.kind === "sessions")) {
      const ok = await vscode.window.showWarningMessage(
        "Close any Claude Code window using the affected accounts first. Existing sessions are merged or unlinked without deleting anything.",
        { modal: true },
        "Continue",
      );
      if (ok !== "Continue") return true;
    }
    for (const { check } of chosen) {
      const a = check.action!;
      try {
        if (a.kind === "align") {
          useAccount(env, cur, { targets: allSettingsTargets(env).filter((t) => t.editor === a.editor) });
          out.appendLine(`fixed: aligned ${a.editor} profiles to ${cur}`);
        } else out.appendLine(`fixed: ${applyFix(env, a)}`);
      } catch (err) {
        out.appendLine(`could not fix ${check.id}: ${(err as Error).message}`);
      }
    }
    refresh();
    await cmdDoctor(false);
    return true;
  }

  async function cmdDoctor(offer: unknown = true): Promise<void> {
    try {
      const checks = runDoctor(env);
      out.clear();
      for (const c of checks) out.appendLine(`[${c.level}] ${c.message}${c.fix ? `\n        fix: ${c.fix}` : ""}`);
      const over = workspaceOverride(inspected());
      if (over) out.appendLine(`[warn] ${over} settings override the Claude config directory (${ENV_KEY}).`);
      const pinned = folderAccount();
      if (pinned) out.appendLine(`[info] This folder uses ${label(pinned)} (multiseat.folderAccount).`);
      out.show(true);
      const bad = checks.filter((c) => c.level === "error" || c.level === "warn").length;
      if (offer !== false && (await offerFixes(checks))) return;
      void vscode.window.showInformationMessage(bad === 0 ? "Multiseat: no problems found." : `Multiseat: ${bad} issue(s) found. See the Multiseat output.`);
    } catch (err) {
      fail(err);
    }
  }

  context.subscriptions.push(
    bar,
    out,
    vscode.commands.registerCommand("multiseat.switch", cmdSwitch),
    vscode.commands.registerCommand("multiseat.switchAll", cmdSwitchAll),
    vscode.commands.registerCommand("multiseat.add", cmdAdd),
    vscode.commands.registerCommand("multiseat.rename", cmdRename),
    vscode.commands.registerCommand("multiseat.remove", cmdRemove),
    vscode.commands.registerCommand("multiseat.sessions", cmdSessions),
    vscode.commands.registerCommand("multiseat.folderAccount", cmdFolder),
    vscode.commands.registerCommand("multiseat.style", cmdStyle),
    vscode.commands.registerCommand("multiseat.doctor", () => cmdDoctor()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CFG}.${CFG_KEY}`) || e.affectsConfiguration("multiseat.accountStyles")) refresh();
      if (e.affectsConfiguration("multiseat.folderAccount")) {
        refresh();
        void checkFolderAccount().catch(fail);
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      refresh();
      void checkFolderAccount().catch(fail);
    }),
  );
  refresh();
  void checkFolderAccount().catch(fail);
}

export function deactivate(): void {
  /* nothing to clean up: all disposables are registered on the context */
}
