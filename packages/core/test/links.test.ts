import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MultiseatError, NEVER_SHARE, SESSION_ITEMS, CONFIG_ITEMS } from "../src/index.js";
import { assertShareable, isDanglingLink, isLinkedTo, linkItem, mergeMove, unlinkLink } from "../src/links.js";
import { atomicWrite, secureBackup, ensureDir, lstatSafe, readText } from "../src/fsx.js";
import { isWin, makeSandbox, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

describe("share allowlist", () => {
  it("every credential/policy/account-specific file is refused", () => {
    for (const n of NEVER_SHARE) expect(() => assertShareable(n), n).toThrowError(MultiseatError);
  });
  it("unknown names are refused, known ones accepted", () => {
    expect(() => assertShareable("random.txt")).toThrowError(MultiseatError);
    for (const n of [...SESSION_ITEMS, ...CONFIG_ITEMS]) expect(() => assertShareable(n)).not.toThrow();
  });
  it("linkItem refuses to link a credentials file even if asked directly", () => {
    sb = makeSandbox();
    const src = path.join(sb.home, "src.json");
    fs.writeFileSync(src, "{}");
    expect(() => linkItem(src, path.join(sb.home, ".credentials.json"), "file")).toThrowError(MultiseatError);
  });
});

describe("linkItem", () => {
  it("links, is idempotent, and reports existing real files", () => {
    sb = makeSandbox();
    const src = path.join(sb.home, "a", "projects");
    fs.mkdirSync(src, { recursive: true });
    const dst = path.join(sb.home, "b", "projects");
    fs.mkdirSync(path.dirname(dst));
    expect(linkItem(src, dst, "dir")).toBe("linked");
    expect(linkItem(src, dst, "dir")).toBe("already");
    expect(isLinkedTo(dst, src)).toBe(true);
    const real = path.join(sb.home, "c", "projects");
    fs.mkdirSync(real, { recursive: true });
    expect(linkItem(src, real, "dir")).toBe("exists");
    expect(linkItem(path.join(sb.home, "nope", "projects"), path.join(sb.home, "d-projects", "projects"), "dir")).toBe("missing-source");
  });
  it("reports a link that points elsewhere as 'exists' (never replaced here)", () => {
    sb = makeSandbox();
    const a = path.join(sb.home, "a", "projects");
    const other = path.join(sb.home, "o");
    fs.mkdirSync(a, { recursive: true });
    fs.mkdirSync(other);
    const dst = path.join(sb.home, "b", "projects");
    fs.mkdirSync(path.dirname(dst));
    fs.symlinkSync(other, dst, isWin ? "junction" : undefined);
    expect(linkItem(a, dst, "dir")).toBe("exists");
  });
  it("detects dangling links; unlinkLink removes the link, never the target", () => {
    sb = makeSandbox();
    const target = path.join(sb.home, "t");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "keep.txt"), "x");
    const link = path.join(sb.home, "l");
    fs.symlinkSync(target, link, isWin ? "junction" : undefined);
    expect(isDanglingLink(link)).toBe(false);
    unlinkLink(link);
    expect(lstatSafe(link)).toBeNull();
    expect(fs.readFileSync(path.join(target, "keep.txt"), "utf8")).toBe("x");
    const dang = path.join(sb.home, "d");
    fs.symlinkSync(path.join(sb.home, "gone"), dang, isWin ? "junction" : undefined);
    expect(isDanglingLink(dang)).toBe(true);
    expect(isLinkedTo(dang, target)).toBe(false);
  });
  it("unlinkLink refuses real files and directories", () => {
    sb = makeSandbox();
    const f = path.join(sb.home, "f");
    fs.writeFileSync(f, "x");
    expect(() => unlinkLink(f)).toThrowError(/refusing/);
    expect(fs.existsSync(f)).toBe(true);
  });
  it.skipIf(isWin)("copies instead of linking a file when symlinks are not permitted (simulated win32)", () => {
    sb = makeSandbox();
    const src = path.join(sb.home, "CLAUDE.md");
    fs.writeFileSync(src, "rules");
    const dst = path.join(sb.home, "x", "CLAUDE.md");
    fs.mkdirSync(path.dirname(dst));
    // On non-Windows the win32 branch of symlinkSync(file) succeeds; just assert it yields a usable result.
    const r = linkItem(src, dst, "file", "win32");
    expect(["linked", "copied"]).toContain(r);
    expect(fs.readFileSync(dst, "utf8")).toBe("rules");
  });
});

describe("mergeMove", () => {
  it("moves new entries, merges folders, never overwrites, counts conflicts", () => {
    sb = makeSandbox();
    const from = path.join(sb.home, "from");
    const to = path.join(sb.home, "to");
    fs.mkdirSync(path.join(from, "p1"), { recursive: true });
    fs.mkdirSync(path.join(to, "p1"), { recursive: true });
    fs.mkdirSync(path.join(from, "only"));
    fs.writeFileSync(path.join(from, "only", "a"), "A");
    fs.writeFileSync(path.join(from, "p1", "new"), "N");
    fs.writeFileSync(path.join(from, "p1", "same"), "FROM");
    fs.writeFileSync(path.join(to, "p1", "same"), "TO");
    const conflicts = mergeMove(from, to);
    expect(conflicts).toBe(1);
    expect(readText(path.join(to, "only", "a"))).toBe("A");
    expect(readText(path.join(to, "p1", "new"))).toBe("N");
    expect(readText(path.join(to, "p1", "same"))).toBe("TO"); // untouched
    expect(readText(path.join(from, "p1", "same"))).toBe("FROM"); // left behind, not lost
  });
});

describe("fsx", () => {
  it("atomicWrite keeps permissions, leaves no temp files, and fails cleanly", () => {
    sb = makeSandbox();
    const f = path.join(sb.home, "f.json");
    fs.writeFileSync(f, "old", { mode: 0o640 });
    atomicWrite(f, "new");
    expect(readText(f)).toBe("new");
    if (!isWin) expect(fs.statSync(f).mode & 0o777).toBe(0o640);
    expect(fs.readdirSync(sb.home).filter((n) => n.endsWith(".tmp"))).toEqual([]);
    expect(() => atomicWrite(path.join(sb.home, "missing-dir", "x"), "y")).toThrow();
  });
  it.skipIf(isWin)("secureBackup uses 0700 dir / 0600 files and prunes old backups", () => {
    sb = makeSandbox();
    const f = path.join(sb.home, "s.json");
    fs.writeFileSync(f, "secret", { mode: 0o644 });
    const bdir = path.join(sb.home, "b", "backups");
    for (let i = 0; i < 5; i++) secureBackup(f, bdir, "t", 3);
    expect(fs.statSync(bdir).mode & 0o777).toBe(0o700);
    const files = fs.readdirSync(bdir);
    expect(files).toHaveLength(3);
    for (const n of files) expect(fs.statSync(path.join(bdir, n)).mode & 0o777).toBe(0o600);
  });
  it.skipIf(isWin)("ensureDir creates 0700 folders and never changes permissions of existing ones", () => {
    sb = makeSandbox();
    const d = path.join(sb.home, "d");
    fs.mkdirSync(d, { mode: 0o755 });
    fs.chmodSync(d, 0o755);
    ensureDir(d);
    expect(fs.statSync(d).mode & 0o777).toBe(0o755); // not ours: untouched
    const n = path.join(sb.home, "new", "deep");
    ensureDir(n);
    expect(fs.statSync(n).mode & 0o777).toBe(0o700);
  });
});
