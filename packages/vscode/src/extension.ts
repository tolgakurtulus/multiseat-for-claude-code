import * as vscode from "vscode";
import {
  DEFAULT_ACCOUNT,
  ENV_KEY,
  MultiseatError,
  addAccount,
  allSettingsTargets,
  editorFromAppName,
  listAccounts,
  loadRegistry,
  locateProfile,
  realEnv,
  runDoctor,
  runningEditorTargets,
  setSessions,
  useAccount,
  validateName,
  type Env,
  type SessionMode,
  type SettingsTarget,
} from "@multiseat/core";
import { activeAccountName, pickItems, statusText, workspaceOverride, type Inspected } from "./logic.js";

const CFG = "claudeCode";
const CFG_KEY = "environmentVariables";

/**
 * Settings files of the editor this window runs in (every profile, plus the running profile's own file).
 * Profiles do not inherit each other's settings, so writing only the current profile would leave other
 * windows on the old account and make `multiseat status` report a mismatch.
 */
function runningTargets(env: Env, context: vscode.ExtensionContext): SettingsTarget[] {
  const editor = editorFromAppName(vscode.env.appName) ?? "current";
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
  const label = name === DEFAULT_ACCOUNT ? "the default account" : `"${name}"`;
  if (mine().get<boolean>("confirmReload", true)) {
    const pick = await vscode.window.showInformationMessage(
      `Switched to ${label}. Reload the window to apply? (This interrupts any running Claude Code session in this window.)`,
      "Reload Window",
      "Later",
    );
    if (pick === "Reload Window") await vscode.commands.executeCommand("workbench.action.reloadWindow");
  } else {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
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
      bar.text = statusText(name, over !== null);
      bar.tooltip = over
        ? `Claude Code account is overridden by ${over} settings (${over === "folder" ? ".vscode/settings.json of a folder" : ".vscode/settings.json"}). Click to switch the user-level account.`
        : `Claude Code account: ${name}. Click to switch.`;
      bar.show();
    } catch (err) {
      bar.text = "$(error) Multiseat";
      bar.tooltip = (err as Error).message;
      bar.show();
    }
  };

  async function switchTo(name: string): Promise<void> {
    const r = useAccount(env, name, { targets: runningTargets(env, context) });
    out.appendLine(r.targets.map((t) => `${t.changed ? "updated" : "unchanged"}  ${t.target.editor} / ${t.target.scope}`).join("\n"));
    refresh(name);
    await afterSwitch(name);
  }

  const cmdSwitch = async (): Promise<void> => {
    try {
      const accounts = listAccounts(env, { email: mine().get<boolean>("showEmail", true) });
      const reg = loadRegistry(env);
      const cur = activeAccountName(env, reg, inspected());
      for (const a of accounts) a.active = a.name === cur;
      const items = pickItems(accounts, mine().get<boolean>("showEmail", true));
      const pick = await vscode.window.showQuickPick(items, { title: "Switch Claude Code account", placeHolder: "Select an account (you stay signed in to all of them)" });
      if (!pick || pick.account === cur) return;
      if (!trusted()) return;
      await switchTo(pick.account);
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
      const ok = await vscode.window.showWarningMessage(
        `Close any Claude Code window using "${acct.name}" first. Existing sessions are merged or unlinked without deleting anything.`,
        { modal: true },
        "Continue",
      );
      if (ok !== "Continue") return;
      const changes = setSessions(env, acct.name, mode.mode);
      out.appendLine(changes.map((c) => `${c.item}: ${c.action}${c.leftover ? ` (conflicts kept in ${c.leftover})` : ""}`).join("\n"));
      void vscode.window.showInformationMessage(`Sessions for "${acct.name}" are now ${mode.mode}.`);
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
      const r = useAccount(env, pick.account);
      out.appendLine(r.targets.map((t) => `${t.changed ? "updated" : "unchanged"}  ${t.target.editor} / ${t.target.scope}`).join("\n"));
      refresh(pick.account);
      await afterSwitch(pick.account);
    } catch (err) {
      fail(err);
    }
  };

  const cmdDoctor = async (): Promise<void> => {
    try {
      const checks = runDoctor(env);
      out.clear();
      for (const c of checks) out.appendLine(`[${c.level}] ${c.message}${c.fix ? `\n        fix: ${c.fix}` : ""}`);
      const over = workspaceOverride(inspected());
      if (over) out.appendLine(`[warn] ${over} settings override the Claude config directory (${ENV_KEY}).`);
      out.show(true);
      const bad = checks.filter((c) => c.level === "error" || c.level === "warn").length;
      void vscode.window.showInformationMessage(bad === 0 ? "Multiseat: no problems found." : `Multiseat: ${bad} issue(s) found. See the Multiseat output.`);
    } catch (err) {
      fail(err);
    }
  };

  context.subscriptions.push(
    bar,
    out,
    vscode.commands.registerCommand("multiseat.switch", cmdSwitch),
    vscode.commands.registerCommand("multiseat.switchAll", cmdSwitchAll),
    vscode.commands.registerCommand("multiseat.add", cmdAdd),
    vscode.commands.registerCommand("multiseat.sessions", cmdSessions),
    vscode.commands.registerCommand("multiseat.doctor", cmdDoctor),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CFG}.${CFG_KEY}`)) refresh();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => refresh()),
  );
  refresh();
}

export function deactivate(): void {
  /* nothing to clean up: all disposables are registered on the context */
}
