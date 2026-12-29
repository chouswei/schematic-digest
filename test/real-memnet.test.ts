import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { test } from "node:test";
import { digestSchematic } from "../src/digest.js";
import { memnetDown, memnetUp } from "../src/own-serve.js";
import { bigSchematic, changedFixture, EDGES, FIXTURE, home, NODES, refuses } from "./helpers.js";

/** These run against a real memnet 0.23.x on a throwaway loopback serve with a temporary home, or are skipped. */
function hasMemnet(): boolean {
  try {
    return /^@VER: memnet\|0\.23\./m.test(execFileSync("memnet", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
}
const skip = hasMemnet() ? false : "memnet 0.23.x is not on PATH";

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

test("SD-VER-02 SD-VER-04 SD-VER-05 real memnet: write, repeat, change and prune in the package's own serve", { skip }, async (t) => {
  const { dir, env } = await home();
  const up = await memnetUp(dir, { env, port: await freePort() });
  t.after(() => memnetDown(dir));
  assert.equal(up.rowCap, 20000);
  const input = { file: FIXTURE, doc: "demo", dryRun: false };
  const first = await digestSchematic(input, { env });
  assert.deepEqual([first.created, first.rowCap], [NODES + EDGES, 20000]);
  const again = await digestSchematic(input, { env });
  assert.deepEqual([again.noop, again.unchanged], [true, NODES + EDGES]);
  const file = await changedFixture();
  const changed = await digestSchematic({ ...input, file }, { env });
  assert.ok(changed.stale > 0);
  const pruned = await digestSchematic({ ...input, file, prune: true }, { env });
  assert.equal(pruned.pruned, changed.stale);
});

test("SD-VER-03 real memnet: over 5000 rows write and re-import; over the raised cap refuses", { skip, timeout: 600_000 }, async (t) => {
  const { dir, env } = await home();
  await memnetUp(dir, { env, port: await freePort() });
  t.after(() => memnetDown(dir));
  const file = await bigSchematic(600);
  const input = { file, doc: "big", dryRun: false };
  const first = await digestSchematic(input, { env });
  assert.deepEqual([first.created, first.rowCap], [6003, 20000]);
  const again = await digestSchematic(input, { env });
  assert.deepEqual([again.noop, again.unchanged], [true, 6003]);
  await assert.rejects(digestSchematic({ file: await bigSchematic(2100), doc: "huge", dryRun: false }, { env }), refuses("graphExceedsCap"));
});
