import { realEnv } from "@multiseat/core";
import { main } from "./cli.js";

const code = await main(process.argv.slice(2), realEnv(), {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
});
process.exitCode = code;
