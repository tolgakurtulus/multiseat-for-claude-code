import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENV_KEY, addAccount, currentAccount, loadRegistry, readConfigDir } from "@multiseat/core";
import { activate } from "../src/extension.js";
import { activeAccountName, dirFromEnvVars, pickItems, statusText, workspaceOverride } from "../src/logic.js";
import { makeSandbox, seedDefault, type Sandbox } from "../../core/test/helpers.js";
import { state } from "./vscode-mock.js";

const KEY = `claudeCode.${"environmentVariables"}`;
let sb: Sandbox;
const saved = { HOME: process.env["HOME"], USERPROFILE: process.env["USERPROFILE"], APPDATA: process.env["APPDATA"] };

beforeEach(() => {
  state.reset();
  sb = makeSandbox();
  seedDefault(sb);
  process.env["HOME"] = sb.home;
  process.env["USERPROFILE"] = sb.home;
  if (sb.env.vars["APPDATA"]) process.env["APPDATA"] = sb.env.vars["APPDATA"];
  delete process.env["XDG_CONFIG_HOME"];
  delete process.env["CLAUDE_MULTISEAT_HOME"];
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  sb.cleanup();
});

const ctx = (profile: string | null = null): { subscriptions: { dispose(): void }[]; globalStorageUri: { fsPath: string } } => ({
  subscriptions: [],
  globalStorageUri: { fsPath: profile ? path.join(sb.userDir, "profiles", profile, "globalStorage", "ext.id") : path.join(sb.userDir, "globalStorage", "ext.id") },
});
const cmd = (id: string): (() => Promise<void>) => state.commands.get(id) as () => Promise<void>;
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("logic", () => {
  it("dirFromEnvVars / workspaceOverride / activeAccountName / statusText", () => {
    expect(dirFromEnvVars([{ name: "CLAUDE_CONFIG_DIR", value: "/x" }])).toBe("/x");
    expect(dirFromEnvVars("nope")).toBeNull();
    expect(dirFromEnvVars([{ name: "A", value: "1" }])).toBeNull();
    expect(dirFromEnvVars([{ name: "CLAUDE_CONFIG_DIR", value: "" }])).toBeNull();
    expect(workspaceOverride({})).toBeNull();
    expect(workspaceOverride({ workspaceValue: [{ name: "CLAUDE_CONFIG_DIR", value: "/x" }] })).toBe("workspace");
    expect(workspaceOverride({ workspaceFolderValue: [{ name: "CLAUDE_CONFIG_DIR", value: "/x" }], workspaceValue: [{ name: "CLAUDE_CONFIG_DIR", value: "/y" }] })).toBe("folder");
    expect(activeAccountName(sb.env, { version: 1, accounts: { w: { dir: "/d/w", sessions: "shared", shareConfig: true } } }, { globalValue: [{ name: "CLAUDE_CONFIG_DIR", value: "/d/w" }] })).toBe("w");
    expect(activeAccountName(sb.env, { version: 1, accounts: {} }, {})).toBe("default");
    expect(statusText("default", false)).toBe("$(arrow-swap) default");
    expect(statusText("w", true)).toBe("$(warning) w");
  });
  it("pickItems marks the active account and shows e-mail only when asked", () => {
    const acc = [
      { name: "default", dir: "/d", isDefault: true, sessions: "shared" as const, shareConfig: true, email: "a@b.c", dirExists: true, active: true },
      { name: "w", dir: "/w", isDefault: false, sessions: "isolated" as const, shareConfig: true, email: null, dirExists: false, active: false },
    ];
    expect(pickItems(acc, true)[0]).toMatchObject({ label: "$(check) default", description: "a@b.c", account: "default" });
    expect(pickItems(acc, false)[0]?.description).toBe("");
    expect(pickItems(acc, true)[1]).toMatchObject({ description: "sessions: isolated", detail: "/w  (folder missing)" });
  });
});

describe("extension", () => {
  it("REGRESSION: a status-bar switch must leave every profile consistent (currentAccount non-null)", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    expect(currentAccount(sb.env)).toBe("work");
  });
  it("registers every command, shows the default account in the status bar", () => {
    activate(ctx() as never);
    expect([...state.commands.keys()].sort()).toEqual(["multiseat.add", "multiseat.doctor", "multiseat.sessions", "multiseat.switch", "multiseat.switchAll"]);
    expect(state.bar).toMatchObject({ text: "$(arrow-swap) default", shown: true, command: "multiseat.switch" });
  });
  it("add -> switch -> reload prompt -> switch back (every profile written through the core)", async () => {
    activate(ctx() as never);
    state.inputs.push("work");
    state.quickPicks.push((items: { mode: string }[]) => items.find((i) => i.mode === "shared"));
    state.buttons.push("Switch", "Reload Window");
    await cmd("multiseat.add")();
    const dir = loadRegistry({ ...sb.env }).accounts["work"]!.dir;
    expect(dir).toBe(path.join(sb.home, ".claude-work"));
    expect(readConfigDir(fs.readFileSync(sb.settings, "utf8"))).toBe(dir);
    expect(readConfigDir(fs.readFileSync(sb.profileSettings, "utf8"))).toBe(dir); // every profile, not just the current one
    expect(currentAccount(sb.env)).toBe("work");
    expect(state.executed).toEqual(["workbench.action.reloadWindow"]);
    expect(state.bar.text).toBe("$(arrow-swap) work");
    expect(state.updates).toEqual([]); // settings are written through the core, never via workspace/global API

    // VS Code notices the settings file change and reloads its configuration (the mock does it by hand)
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
    state.configListeners.forEach((l) => l({ affectsConfiguration: (k: string) => KEY.startsWith(k) }));
    expect(state.bar.text).toBe("$(arrow-swap) work");

    // switch back to default through the picker
    state.buttons.push("Later");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "default"));
    await cmd("multiseat.switch")();
    expect(readConfigDir(fs.readFileSync(sb.settings, "utf8"))).toBeNull();
    expect(readConfigDir(fs.readFileSync(sb.profileSettings, "utf8"))).toBeNull();
    expect(currentAccount(sb.env)).toBe("default");
    expect(state.executed).toHaveLength(1); // "Later" does not reload
    expect(state.bar.text).toBe("$(arrow-swap) default");
  });
  it("preserves the user's other environment variables when switching", async () => {
    fs.writeFileSync(sb.settings, `{\n  "${KEY}": [{ "name": "FOO", "value": "bar" }]\n}\n`);
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    const txt = fs.readFileSync(sb.settings, "utf8");
    expect(txt).toContain('"FOO"');
    expect(readConfigDir(txt)).toBe(path.join(sb.home, ".claude-work"));
  });
  it("a window running in a named profile still updates every profile and creates its own missing settings file", async () => {
    sb.cleanup();
    sb = makeSandbox({ profile: null });
    seedDefault(sb);
    process.env["HOME"] = sb.home;
    process.env["USERPROFILE"] = sb.home;
    if (sb.env.vars["APPDATA"]) process.env["APPDATA"] = sb.env.vars["APPDATA"];
    const newProfile = path.join(sb.userDir, "profiles", "px", "settings.json");
    expect(fs.existsSync(newProfile)).toBe(false);
    activate(ctx("px") as never);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    expect(readConfigDir(fs.readFileSync(newProfile, "utf8"))).toBe(path.join(sb.home, ".claude-work"));
    expect(readConfigDir(fs.readFileSync(sb.settings, "utf8"))).toBe(path.join(sb.home, ".claude-work"));
    expect(currentAccount(sb.env)).toBe("work");
  });
  it("falls back to the editor's settings when the storage path is unrecognised", async () => {
    addAccount(sb.env, "work");
    const c = { subscriptions: [], globalStorageUri: { fsPath: "/somewhere/else" } };
    activate(c as never);
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    expect(currentAccount(sb.env)).toBe("work");
  });
  it("reloads without asking when confirmReload is off", async () => {
    activate(ctx() as never);
    state.settings.set("multiseat.confirmReload", false);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    await cmd("multiseat.switch")();
    expect(state.executed).toEqual(["workbench.action.reloadWindow"]);
    expect(state.infos).toEqual([]);
  });
  it("is a no-op when the chosen account is already active, or when the picker is dismissed", async () => {
    activate(ctx() as never);
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "default"));
    await cmd("multiseat.switch")();
    state.quickPicks.push(undefined);
    await cmd("multiseat.switch")();
    expect(state.updates).toEqual([]);
  });
  it("refuses to change anything in an untrusted workspace", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.trusted = false;
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    await cmd("multiseat.switch")();
    await cmd("multiseat.add")();
    await cmd("multiseat.sessions")();
    await cmd("multiseat.switchAll")();
    expect(state.updates).toEqual([]);
    expect(state.warnings.filter((w) => w.includes("untrusted"))).toHaveLength(4);
  });
  it("warns when workspace settings override the account (status bar + doctor)", async () => {
    activate(ctx() as never);
    state.workspace.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: "/evil" }]);
    state.configListeners.forEach((l) => l({ affectsConfiguration: (s: string) => KEY.startsWith(s) }));
    expect(state.bar.text.startsWith("$(warning)")).toBe(true);
    expect(String(state.bar.tooltip)).toContain("overridden by workspace");
    await cmd("multiseat.doctor")();
    expect(state.output.join("\n")).toContain("workspace settings override");
    state.workspace.clear();
    state.folder.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: "/evil" }]);
    state.configListeners.forEach((l) => l({ affectsConfiguration: () => true }));
    expect(String(state.bar.tooltip)).toContain("folder");
    state.trustListeners.forEach((l) => l());
  });
  it("reacts to unrelated configuration changes by doing nothing", () => {
    activate(ctx() as never);
    const before = state.bar.text;
    state.configListeners.forEach((l) => l({ affectsConfiguration: () => false }));
    expect(state.bar.text).toBe(before);
  });
  it("sessions command: choose account + mode, confirm, applies; cancel paths are no-ops", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    await cmd("multiseat.sessions")(); // dismissed account picker
    state.quickPicks.push((items: { name: string }[]) => items[0], (items: { mode: string }[]) => items.find((i) => i.mode === "isolated"));
    state.buttons.push(undefined); // modal dismissed
    await cmd("multiseat.sessions")();
    expect(loadRegistry(sb.env).accounts["work"]!.sessions).toBe("shared");
    state.quickPicks.push((items: { name: string }[]) => items[0], (items: { mode: string }[]) => items.find((i) => i.mode === "isolated"));
    state.buttons.push("Continue");
    await cmd("multiseat.sessions")();
    expect(loadRegistry(sb.env).accounts["work"]!.sessions).toBe("isolated");
    expect(state.infos.at(-1)).toContain("isolated");
    state.quickPicks.push((items: { name: string }[]) => items[0], undefined);
    await cmd("multiseat.sessions")();
  });
  it("sessions command with no accounts explains what to do", async () => {
    activate(ctx() as never);
    await cmd("multiseat.sessions")();
    expect(state.infos.at(-1)).toContain("Add Account");
  });
  it("add command validates names and handles cancellation", async () => {
    activate(ctx() as never);
    state.inputs.push("../bad");
    await cmd("multiseat.add")();
    expect(loadRegistry(sb.env).accounts).toEqual({});
    state.inputs.push("ok");
    state.quickPicks.push(undefined); // dismissed mode picker
    await cmd("multiseat.add")();
    expect(loadRegistry(sb.env).accounts).toEqual({});
    await cmd("multiseat.add")(); // dismissed name box
    state.inputs.push("dup");
    state.quickPicks.push((items: { mode: string }[]) => items[1]);
    state.buttons.push("Later");
    await cmd("multiseat.add")();
    state.inputs.push("dup");
    state.quickPicks.push((items: { mode: string }[]) => items[0]);
    await cmd("multiseat.add")();
    expect(state.errors.at(-1)).toContain("already exists");
  });
  it("switchAll updates every profile/editor file via the core and offers a reload", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Reload Window");
    await cmd("multiseat.switchAll")();
    expect(readConfigDir(fs.readFileSync(sb.settings, "utf8"))).toBe(path.join(sb.home, ".claude-work"));
    expect(readConfigDir(fs.readFileSync(sb.profileSettings, "utf8"))).toBe(path.join(sb.home, ".claude-work"));
    expect(state.executed).toEqual(["workbench.action.reloadWindow"]);
    state.quickPicks.push(undefined);
    await cmd("multiseat.switchAll")(); // dismissed
  });
  it("shows errors instead of throwing; status bar reports a corrupt registry", async () => {
    process.env["CLAUDE_MULTISEAT_HOME"] = path.join(sb.home, "ms");
    fs.mkdirSync(path.join(sb.home, "ms"));
    fs.writeFileSync(path.join(sb.home, "ms", "accounts.json"), "{bad");
    activate(ctx() as never);
    expect(state.bar.text).toBe("$(error) Multiseat");
    await cmd("multiseat.switch")();
    await cmd("multiseat.switchAll")();
    await cmd("multiseat.sessions")();
    await cmd("multiseat.add")();
    expect(state.errors.length).toBeGreaterThanOrEqual(3);
    expect(state.errors[0]).toContain("Multiseat:");
    await cmd("multiseat.doctor")();
    expect(state.output.join("\n")).toContain("[error]");
  });
  it("doctor reports a healthy setup", async () => {
    activate(ctx() as never);
    await cmd("multiseat.doctor")();
    expect(state.infos.at(-1)).toContain("no problems");
    expect(ENV_KEY).toBe("claudeCode.environmentVariables");
    await flush();
  });
});
