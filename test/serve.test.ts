import assert from "node:assert/strict";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.js";
import { memnetDown, memnetStatus, memnetUp } from "../src/own-serve.js";
import { home, refuses, tmp } from "./helpers.js";

/** A stand-in memnet executable: it names a version, and `serve` listens and records its MemNet environment. */
async function fakeEngine(version: string): Promise<string> {
  const dir = await tmp();
  const path = join(dir, "memnet");
  await writeFile(
    path,
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("@VER: memnet|${version}"); process.exit(0); }
const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("MEMNET_")));
fs.appendFileSync("starts.log", JSON.stringify({ args, env: own }) + "\\n");
require("node:net").createServer((s) => s.end()).listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`,
  );
  await chmod(path, 0o755);
  return dir;
}

async function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const s = connect({ host: "127.0.0.1", port });
    s.on("connect", () => {
      s.destroy();
      done(true);
    });
    s.on("error", () => done(false));
  });
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

test("SD-VER-04 up starts one serve with its own data dir and raised ceiling, status shows it, down stops only it", async (t) => {
  const { dir, env } = await home();
  env["PATH"] = await fakeEngine("0.23.1");
  env["MEMNET_MAX_ROWS"] = "9";
  delete env["MEMNET_MAX_ROWS_RAISED"];
  const other = createServer((s) => s.end());
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  t.after(() => other.close());
  const otherPort = (other.address() as { port: number }).port;
  t.after(() => memnetDown(dir));
  const port = await freePort();

  const up = await memnetUp(dir, { env, port });
  assert.deepEqual([up.running, up.servePort, up.rowCap], [true, port, 20000]);
  const again = await memnetUp(dir, { env, port: await freePort() });
  assert.equal(again.pid, up.pid);
  assert.deepEqual(await memnetStatus(dir), up);

  const starts = (await readFile(join(dir, "memnet", "starts.log"), "utf8")).trim().split("\n");
  assert.equal(starts.length, 1);
  const start = JSON.parse(starts[0]!) as { args: string[]; env: Record<string, string> };
  assert.deepEqual(start.args, ["serve", "--host", "127.0.0.1", "--port", String(port)]);
  assert.deepEqual(start.env, { MEMNET_STATE_DIR: join(dir, "memnet"), MEMNET_MAX_ROWS_RAISED: "20000" });
  assert.equal(process.env["MEMNET_MAX_ROWS_RAISED"], undefined);

  assert.equal((await memnetDown(dir)).running, false);
  assert.equal(await listening(port), false);
  assert.equal((await memnetStatus(dir)).running, false);
  assert.equal(await listening(otherPort), true);
});

test("SD-VER-04 a missing or wrong memnet refuses with memnetNotFound, and a taken port is left alone", async (t) => {
  const { dir, env } = await home();
  await assert.rejects(memnetUp(dir, { env: { ...env, PATH: await tmp() } }), refuses("memnetNotFound"));
  await assert.rejects(memnetUp(dir, { env: { ...env, PATH: await fakeEngine("0.22.9") } }), refuses("memnetNotFound"));
  await assert.rejects(memnetUp(dir, { env, memnet: join(await tmp(), "memnet") }), refuses("memnetNotFound"));

  const other = createServer((s) => s.end());
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  t.after(() => other.close());
  const port = (other.address() as { port: number }).port;
  await assert.rejects(memnetUp(dir, { env: { ...env, PATH: await fakeEngine("0.23.0") }, port }), refuses("memnetUnavailable"));
  assert.equal((await memnetDown(dir, port)).running, false);
  assert.equal(await listening(port), true);
});

test("SD-VER-04 the CLI runs status and down against an empty home", async () => {
  const { env } = await home();
  const lines: string[] = [];
  const io = { out: (l: string) => lines.push(l), err: () => {}, env };
  assert.equal(await main(["memnet", "status"], io), 0);
  assert.equal(await main(["memnet", "down"], io), 0);
  assert.deepEqual(lines.map((l) => (JSON.parse(l) as { running: boolean }).running), [false, false]);
});
