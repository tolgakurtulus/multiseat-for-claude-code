// Copies the root README into a package so npm / the Marketplace show it. Usage: node copy-readme.mjs <package-dir>
import { copyFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const target = resolve(process.argv[2] ?? ".");
copyFileSync(resolve(root, "README.md"), resolve(target, "README.md"));
