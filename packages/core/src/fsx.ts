import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const isPosix = process.platform !== "win32";

/**
 * Create a directory (0700 by default). Directories that already exist are left exactly as they are:
 * we never change permissions on folders we did not create (e.g. the default account's data);
 * `doctor` reports loose permissions instead.
 */
export function ensureDir(dir: string, mode = 0o700): void {
  if (fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { recursive: true, mode });
  if (isPosix) {
    try {
      fs.chmodSync(dir, mode); // mkdir's mode is masked by umask; make it exact for the leaf we created
    } catch {
      /* best effort */
    }
  }
}

/** Write via temp file + rename so a crash never leaves a half-written file. Keeps existing permissions. */
export function atomicWrite(file: string, content: string, defaultMode = 0o600): void {
  let mode = defaultMode;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    /* new file */
  }
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, content, { mode });
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/**
 * Copy a file into the backup dir (0700 dir, 0600 files — settings files can contain connection
 * strings) and keep only the newest `keep` backups per tag.
 */
export function secureBackup(file: string, dir: string, tag: string, keep = 20): string {
  ensureDir(dir, 0o700);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(dir, `${tag}.${stamp}.${crypto.randomBytes(2).toString("hex")}.bak`);
  fs.copyFileSync(file, dest);
  if (isPosix) fs.chmodSync(dest, 0o600);
  const mine = fs
    .readdirSync(dir)
    .filter((n) => n.startsWith(`${tag}.`) && n.endsWith(".bak"))
    .sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - keep))) fs.rmSync(path.join(dir, old), { force: true });
  return dest;
}

export function lstatSafe(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

export function isSymlink(p: string): boolean {
  return lstatSafe(p)?.isSymbolicLink() ?? false;
}

export function realpathSafe(p: string): string | null {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/** Remove a symlink/junction itself, never what it points to. */
export function unlinkLink(p: string): void {
  const st = fs.lstatSync(p);
  if (!st.isSymbolicLink()) throw new Error(`refusing to unlink non-link: ${p}`);
  try {
    fs.unlinkSync(p);
  } catch (err) {
    // Windows directory junctions/symlinks must be removed with rmdir.
    if (process.platform === "win32") fs.rmdirSync(p);
    else throw err;
  }
}

/** Read a UTF-8 file untouched (no newline translation: Node never does that). */
export function readText(file: string): string {
  return fs.readFileSync(file, "utf8");
}
