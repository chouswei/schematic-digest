#!/usr/bin/env node
import { main } from "./cli.js";

const code = await main(process.argv.slice(2), {
  out: (l) => process.stdout.write(l + "\n"),
  err: (l) => process.stderr.write(l + "\n"),
});
// `mcp` returns while the stdio transport keeps the loop alive; every other command ends here.
if (process.argv[2] !== "mcp" || code !== 0) process.exitCode = code;
