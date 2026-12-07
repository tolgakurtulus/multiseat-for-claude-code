import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENV_KEY, addAccount, currentAccount, loadRegistry, readConfigDir, registryFile, useAccount } from "@multiseat/core";
import { activate } from "../src/extension.js";
import { activeAccountName, dirFromEnvVars, pickItems, relTime, statsText, statusText, styleOf, workspaceOverride } from "../src/logic.js";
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

const ctx = (profile: string | null = null): { subscriptions: { dispose(): void }[]; globalStorageUri: { fsPath: string }; workspaceState: unknown } => ({
  subscriptions: [],
  workspaceState: (() => {
    const m = new Map<string, unknown>();
    return { get: (k: string) => m.get(k), update: async (k: string, v: unknown) => void (v === undefined ? m.delete(k) : m.set(k, v)) };
  })(),
  globalStorageUri: { fsPath: profile ? path.join(sb.userDir, "profiles", profile, "globalStorage", "ext.id") : path.join(sb.userDir, "globalStorage", "ext.id") },
});
const cmd = (id: string): ((arg?: string) => Promise<void>) => state.commands.get(id) as (arg?: string) => Promise<void>;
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
    expect(pickItems(acc, true)[1]).toMatchObject({ description: "own chats", detail: "/w  (folder missing)" });
    const twins = pickItems([acc[0]!, { ...acc[1]!, email: "a@b.c" }], true);
    expect(twins[1]?.description).toBe("a@b.c  ·  $(warning) same login as default  ·  own chats");
    expect(pickItems([acc[0]!, { ...acc[1]!, email: "a@b.c" }], false)[1]?.description).toBe("own chats");
    const now = Date.UTC(2026, 0, 10);
    const x = pickItems(acc, false, {
      styles: { w: { icon: "briefcase" } },
      stats: { default: { sessions: 1, lastUsed: now - 3 * 3600_000 }, w: { sessions: 0, lastUsed: null } },
      pinned: "w",
      now,
    });
    expect(x[0]).toMatchObject({ label: "$(check) default", description: "1 chat, last 3h ago" });
    expect(pickItems([acc[0]!, { ...acc[1]!, sessions: "shared" }], false, { stats: { default: { sessions: 2, lastUsed: null } } })[0]?.description).toBe("2 chats (with w)");
    expect(x[1]).toMatchObject({ label: "$(briefcase) w", description: "own chats: no chats yet  ·  $(pin) this folder" });
    const shared = [{ ...acc[1]!, sessions: "shared" as const }];
    expect(pickItems(shared, false, { stats: { w: { sessions: 9, lastUsed: now } } })[0]?.description).toBe("chats shared with default");
  });
  it("styleOf / relTime / statsText", () => {
    expect(styleOf(undefined, "w")).toEqual({});
    expect(styleOf({ w: "x" }, "w")).toEqual({});
    expect(styleOf({ w: { icon: "bad icon)", color: "" } }, "w")).toEqual({});
    expect(styleOf({ w: { icon: "home", color: "#ff0000" } }, "w")).toEqual({ icon: "home", color: "#ff0000" });
    const t = 1_000_000_000_000;
    const ago = (s: number): string => relTime(t - s * 1000, t);
    expect([ago(-5), ago(30), ago(120), ago(7200), ago(3 * 86400), ago(65 * 86400), ago(800 * 86400)]).toEqual(["just now", "just now", "2m ago", "2h ago", "3d ago", "2mo ago", "2y ago"]);
    expect(statsText({ sessions: 2, lastUsed: null }, t)).toBe("2 chats");
    expect(statsText({ sessions: 0, lastUsed: null }, t)).toBe("no chats yet");
    expect(statusText("w", false, "home")).toBe("$(home) w");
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
    expect([...state.commands.keys()].sort()).toEqual([
      "multiseat.add",
      "multiseat.doctor",
      "multiseat.folderAccount",
      "multiseat.remove",
      "multiseat.rename",
      "multiseat.sessions",
      "multiseat.style",
      "multiseat.switch",
      "multiseat.switchAll",
    ]);
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { contributes: { commands: { command: string }[] } };
    expect(pkg.contributes.commands.map((c) => c.command).sort()).toEqual([...state.commands.keys()].sort());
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
  it("picker ends with an 'Add new account' row; choosing it (or the title button) runs the add flow", async () => {
    activate(ctx() as never);
    state.quickPicks.push((items: { add?: boolean }[]) => items.find((i) => i.add));
    state.inputs.push("work");
    state.quickPicks.push((items: { mode: string }[]) => items.find((i) => i.mode === "isolated"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    expect(loadRegistry(sb.env).accounts["work"]).toMatchObject({ sessions: "isolated" });
    const shown = state.pickerItems[0] as { label: string; add?: boolean; kind?: number }[];
    expect(shown.at(-1)).toMatchObject({ add: true, label: "$(add) Add new account…" });
    expect(shown.at(-2)?.kind).toBe(-1); // separator above it

    state.quickPicks.push({ __add: true });
    state.inputs.push("second");
    state.quickPicks.push((items: { mode: string }[]) => items.find((i) => i.mode === "shared"));
    state.buttons.push("Later");
    await cmd("multiseat.switch")();
    expect(loadRegistry(sb.env).accounts["second"]).toMatchObject({ sessions: "shared" });
  });
  it("picker offers a sessions button on named accounts only; clicking it flips shared/separate and reopens", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.quickPicks.push((items: { account?: string }[]) => ({ __toggle: items.find((i) => i.account === "work") }));
    state.buttons.push("Continue");
    state.quickPicks.push(undefined); // reopened picker, dismissed
    await cmd("multiseat.switch")();
    expect(loadRegistry(sb.env).accounts["work"]!.sessions).toBe("isolated");
    expect(state.pickerItems).toHaveLength(2);
    const first = state.pickerItems[0] as { account?: string; buttons?: unknown[] }[];
    expect(first.find((i) => i.account === "default")?.buttons).toEqual([]);
    expect((first.find((i) => i.account === "work")?.buttons as { act: string }[]).map((b) => b.act)).toEqual(["toggle", "rename", "remove"]);
    const second = state.pickerItems[1] as { account?: string; mode?: string }[];
    expect(second.find((i) => i.account === "work")?.mode).toBe("isolated"); // reopened with fresh state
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
  it("remove: from the picker's trash button (style dropped) or the command; refuses the active account", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    addAccount(sb.env, "old");
    state.user.set("multiseat.accountStyles", { old: { icon: "home" }, work: { icon: "rocket" } });
    state.quickPicks.push((items: { account?: string }[]) => ({ __act: "remove", item: items.find((i) => i.account === "old") }));
    state.buttons.push("Remove");
    state.quickPicks.push(undefined); // reopened picker, dismissed
    await cmd("multiseat.switch")();
    expect(Object.keys(loadRegistry(sb.env).accounts)).toEqual(["work"]);
    expect(fs.existsSync(path.join(sb.home, ".claude-old"))).toBe(true); // folder stays
    expect(state.user.get("multiseat.accountStyles")).toEqual({ work: { icon: "rocket" } });
    expect(state.warnings.at(-1)).toContain("login stay on disk");

    state.buttons.push(undefined); // modal dismissed
    await cmd("multiseat.remove")("work");
    expect(loadRegistry(sb.env).accounts["work"]).toBeDefined();

    useAccount(sb.env, "work");
    await cmd("multiseat.remove")("work");
    expect(state.errors.at(-1)).toContain("currently active");

    await cmd("multiseat.remove")(); // command palette: account picker dismissed
    useAccount(sb.env, "default");
    state.quickPicks.push((items: { name: string }[]) => items[0]);
    state.buttons.push("Remove");
    await cmd("multiseat.remove")();
    expect(loadRegistry(sb.env).accounts).toEqual({});
    expect(state.user.has("multiseat.accountStyles")).toBe(false); // last style removed -> setting cleared
    await cmd("multiseat.remove")();
    expect(state.infos.at(-1)).toContain("no accounts yet");
  });
  it("rename: picker pencil keeps the account active and moves its style and this folder's setting", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    addAccount(sb.env, "other");
    useAccount(sb.env, "work");
    const dir = path.join(sb.home, ".claude-work");
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
    state.user.set("multiseat.accountStyles", { work: { icon: "briefcase", color: "charts.blue" } });
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "work");
    state.quickPicks.push((items: { account?: string }[]) => ({ __act: "rename", item: items.find((i) => i.account === "work") }));
    state.inputs.push("job");
    state.quickPicks.push(undefined);
    await cmd("multiseat.switch")();
    expect(Object.keys(loadRegistry(sb.env).accounts).sort()).toEqual(["job", "other"]);
    expect(currentAccount(sb.env)).toBe("job");
    expect(state.user.get("multiseat.accountStyles")).toEqual({ job: { icon: "briefcase", color: "charts.blue" } });
    expect(state.workspace.get("multiseat.folderAccount")).toBe("job");
    expect(state.bar.text).toBe("$(briefcase) job");
    expect((state.bar.color as { id: string }).id).toBe("charts.blue");
    expect(state.infos.filter((m) => m.includes("Switch?"))).toEqual([]); // still the same account: no folder prompt

    // validation: taken / reserved names are rejected by the input box; same name is a no-op
    state.inputs.push("other");
    await cmd("multiseat.rename")("job");
    state.inputs.push("default");
    await cmd("multiseat.rename")("job");
    state.inputs.push("job");
    await cmd("multiseat.rename")("job");
    expect(Object.keys(loadRegistry(sb.env).accounts).sort()).toEqual(["job", "other"]);
    state.quickPicks.push((items: { name: string }[]) => items.find((i) => i.name === "other"));
    state.inputs.push("spare");
    await cmd("multiseat.rename")();
    expect(Object.keys(loadRegistry(sb.env).accounts).sort()).toEqual(["job", "spare"]);
    state.quickPicks.push(undefined);
    await cmd("multiseat.rename")();
  });
  it("style command sets and clears the status bar icon and color", async () => {
    activate(ctx() as never);
    state.quickPicks.push(
      (items: { name: string }[]) => items.find((i) => i.name === "default"),
      (items: { icon: string }[]) => items.find((i) => i.icon === "home"),
      (items: { color: string }[]) => items.find((i) => i.color === "charts.green"),
    );
    await cmd("multiseat.style")();
    expect(state.user.get("multiseat.accountStyles")).toEqual({ default: { icon: "home", color: "charts.green" } });
    expect(state.bar.text).toBe("$(home) default");
    expect((state.bar.color as { id: string }).id).toBe("charts.green");
    state.user.set("multiseat.accountStyles", { default: { color: "#123456" } });
    state.configListeners.forEach((l) => l({ affectsConfiguration: (s: string) => s === "multiseat.accountStyles" }));
    expect(state.bar.color).toBe("#123456");
    state.quickPicks.push((items: { name: string }[]) => items[0], (items: { icon: string }[]) => items[0], (items: { color: string }[]) => items[0]);
    await cmd("multiseat.style")();
    expect(state.user.has("multiseat.accountStyles")).toBe(false);
    expect(state.bar).toMatchObject({ text: "$(arrow-swap) default", color: undefined });
    for (const n of [1, 2, 3]) {
      state.quickPicks.push(...[(i: unknown[]) => i[0], (i: unknown[]) => i[0], (i: unknown[]) => i[0]].slice(0, n - 1), undefined);
      await cmd("multiseat.style")(); // dismissed at step n
    }
    expect(state.user.has("multiseat.accountStyles")).toBe(false);
  });
  it("folder account: pick (default included) from the picker's pin button, offer the switch, stop using it", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    await cmd("multiseat.folderAccount")();
    expect(state.infos.at(-1)).toContain("open a folder first");
    state.folders = [{}];
    state.quickPicks.push({ __title: "pin" });
    state.quickPicks.push((items: { name: string | null }[]) => items.find((i) => i.name === "work"));
    state.buttons.push("Switch", "Later");
    await cmd("multiseat.switch")();
    await flush();
    expect(state.updates.at(-1)).toEqual({ key: "multiseat.folderAccount", value: "work", target: 2 });
    expect(state.infos.some((m) => m.includes('This folder uses "work"'))).toBe(true);
    expect(currentAccount(sb.env)).toBe("work");
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: path.join(sb.home, ".claude-work") }]);

    // pin the default account: user said "Not now" -> no switch, and no second nag in this window
    state.quickPicks.push((items: { name: string | null; label: string }[]) => {
      expect(items.find((i) => i.name === "work")?.label).toBe("$(pin) work");
      return items.find((i) => i.name === "default");
    });
    state.buttons.push("Not now");
    await cmd("multiseat.folderAccount")();
    await flush();
    expect(state.workspace.get("multiseat.folderAccount")).toBe("default");
    expect(currentAccount(sb.env)).toBe("work");
    const prompts = state.infos.length;
    state.configListeners.forEach((l) => l({ affectsConfiguration: (s: string) => s === "multiseat.folderAccount" }));
    await flush();
    expect(state.infos.length).toBe(prompts);
    expect(String(state.bar.tooltip)).toContain("This folder uses the default account");

    // stop using a fixed account
    state.quickPicks.push((items: { name: string | null }[]) => items.at(-1));
    await cmd("multiseat.folderAccount")();
    expect(state.workspace.has("multiseat.folderAccount")).toBe(false);
    state.quickPicks.push(undefined);
    await cmd("multiseat.folderAccount")(); // dismissed
  });
  it("folder account on open: auto-switch (user setting), unknown names warn, untrusted folders are ignored", async () => {
    addAccount(sb.env, "work");
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "work");
    state.trusted = false;
    activate(ctx() as never);
    await flush();
    expect(currentAccount(sb.env)).toBe("default");
    state.reset();
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "work");
    state.user.set("multiseat.autoSwitchFolderAccount", true);
    state.buttons.push("Later");
    activate(ctx() as never);
    await flush();
    expect(currentAccount(sb.env)).toBe("work");
    state.reset();
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "ghost");
    activate(ctx() as never);
    await flush();
    expect(state.warnings.at(-1)).toContain('"ghost", which is not registered');
    state.trustListeners.forEach((l) => l()); // warned once only
    await flush();
    expect(state.warnings.filter((w) => w.includes("ghost"))).toHaveLength(1);
  });
  it("a manual switch away from the folder's account survives the reload (no prompt, no auto-switch back)", async () => {
    addAccount(sb.env, "work");
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "work");
    state.user.set("multiseat.autoSwitchFolderAccount", true);
    const c = ctx();
    state.buttons.push("Later");
    activate(c as never); // opens the folder: auto-switches to work
    await flush();
    expect(currentAccount(sb.env)).toBe("work");
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: path.join(sb.home, ".claude-work") }]);
    state.quickPicks.push((items: { account?: string }[]) => items.find((i) => i.account === "default"));
    state.buttons.push("Reload Window");
    await cmd("multiseat.switch")();
    expect(currentAccount(sb.env)).toBe("default");
    state.user.delete(KEY);
    activate(c as never); // the reload
    await flush();
    expect(currentAccount(sb.env)).toBe("default");
    // switching back to the folder's account by hand forgets the override; switchAll counts as manual too
    state.quickPicks.push((items: { account: string }[]) => items.find((i) => i.account === "work"));
    state.buttons.push("Later");
    await cmd("multiseat.switchAll")();
    expect(c.workspaceState).toBeDefined();
    expect((c.workspaceState as { get(k: string): unknown }).get("multiseat.folderAccountOverridden")).toBeUndefined();
  });
  it("remove refuses the active account before asking for confirmation", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    await cmd("multiseat.remove")("work");
    expect(state.errors.at(-1)).toContain("currently active");
    expect(state.warnings).toEqual([]);
  });
  it("remove clears this folder's account setting when it pointed at the removed account", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "work");
    state.folders = [{}];
    state.workspace.set("multiseat.folderAccount", "work");
    state.buttons.push("Remove");
    await cmd("multiseat.remove")("work");
    expect(state.warnings.at(-1)).toContain("account setting will be cleared");
    expect(state.workspace.has("multiseat.folderAccount")).toBe(false);
  });
  it("picker puts the active account first under its own heading and names it in the title", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "aa");
    const zz = addAccount(sb.env, "zz").account.dir;
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: zz }]);
    state.quickPicks.push(undefined);
    await cmd("multiseat.switch")();
    const rows = state.pickerItems[0] as { label: string; account?: string; kind?: number }[];
    expect(rows.slice(0, 5).map((r) => (r.kind === -1 ? `-- ${r.label}` : r.account))).toEqual(["-- active now", "zz", "-- switch to", "default", "aa"]);
  });
  it("picker shows chat counts for accounts with their own history only", async () => {
    activate(ctx() as never);
    addAccount(sb.env, "shared1");
    addAccount(sb.env, "solo", { sessions: "isolated" });
    state.quickPicks.push(undefined);
    await cmd("multiseat.switch")();
    const rows = state.pickerItems[0] as { account?: string; description?: string }[];
    expect(rows.find((r) => r.account === "default")?.description).toMatch(/1 chat, last /);
    expect(rows.find((r) => r.account === "shared1")?.description).toContain("chats shared with default");
    expect(rows.find((r) => r.account === "solo")?.description).toContain("own chats: no chats yet");
  });
  it("doctor offers automatic fixes: sessions (after the close-windows modal) and profile alignment", async () => {
    activate(ctx() as never);
    const b = addAccount(sb.env, "b", { sessions: "isolated" }).account;
    fs.rmSync(path.join(b.dir, "projects"), { recursive: true });
    fs.symlinkSync(path.join(sb.def, "projects"), path.join(b.dir, "projects"), process.platform === "win32" ? "junction" : undefined);
    useAccount(sb.env, "b");
    fs.writeFileSync(sb.profileSettings, "{}"); // profiles disagree
    state.user.set(KEY, [{ name: "CLAUDE_CONFIG_DIR", value: b.dir }]);

    state.buttons.push("Not now");
    await cmd("multiseat.doctor")();
    expect(state.warnings.at(-1)).toContain("can be fixed automatically");

    state.buttons.push("Fix…");
    state.quickPicks.push((items: { picked: boolean; check: { action: { kind: string } } }[], o: { canPickMany?: boolean }) => {
      expect(o.canPickMany).toBe(true);
      expect(items.every((i) => i.picked)).toBe(true);
      expect(items.map((i) => i.check.action.kind).sort()).toEqual(["align", "sessions"]);
      return items;
    });
    state.buttons.push("Continue");
    await cmd("multiseat.doctor")();
    expect(state.output.join("\n")).not.toMatch(/\[(warn|error)\]/);
    expect(readConfigDir(fs.readFileSync(sb.profileSettings, "utf8"))).toBe(b.dir);
    expect(state.infos.at(-1)).toContain("no problems");

    // modal dismissed / nothing chosen / untrusted -> nothing applied
    fs.writeFileSync(sb.profileSettings, "{}");
    fs.rmSync(path.join(b.dir, "projects"), { recursive: true });
    fs.symlinkSync(path.join(sb.def, "projects"), path.join(b.dir, "projects"), process.platform === "win32" ? "junction" : undefined);
    state.buttons.push("Fix…");
    state.quickPicks.push((items: unknown[]) => items);
    state.buttons.push(undefined);
    await cmd("multiseat.doctor")();
    state.buttons.push("Fix…");
    state.quickPicks.push(() => []);
    await cmd("multiseat.doctor")();
    state.trusted = false;
    state.buttons.push("Fix…");
    await cmd("multiseat.doctor")();
    expect(readConfigDir(fs.readFileSync(sb.profileSettings, "utf8"))).toBeNull();
  });
  it.skipIf(process.platform === "win32")("doctor fixes loose permissions and reports a fix that fails", async () => {
    activate(ctx() as never);
    const a = addAccount(sb.env, "a").account;
    fs.chmodSync(a.dir, 0o755);
    state.buttons.push("Fix…");
    state.quickPicks.push((items: { check: { action: { kind: string; path?: string } } }[]) => {
      fs.rmSync(a.dir, { recursive: true }); // vanishes before the fix runs
      return items;
    });
    await cmd("multiseat.doctor")();
    expect(state.output.join("\n")).toContain("[error] [a] folder missing");
    fs.mkdirSync(a.dir, { mode: 0o755 });
    fs.chmodSync(a.dir, 0o755);
    fs.chmodSync(path.dirname(registryFile(sb.env)), 0o755);
    state.buttons.push("Fix…", "Continue"); // the recreated folder also lost its session links
    state.quickPicks.push((items: unknown[]) => items);
    await cmd("multiseat.doctor")();
    expect(state.output.join("\n")).not.toMatch(/\[(warn|error)\]/);
    expect(fs.statSync(a.dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.dirname(registryFile(sb.env))).mode & 0o777).toBe(0o700);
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
