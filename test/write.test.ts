import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.js";
import { digestSchematic, type DigestInput } from "../src/digest.js";
import { NODE_KINDS } from "../src/graph.js";
import { schemaMapLines } from "../src/memnet.js";
import { SESSION_MAP_FILE } from "../src/sessions.js";
import type { FakeMemNet } from "./fake-memnet.js";
import { bigSchematic, changedFixture, EDGES, FIXTURE, home, NODES, ownFake, refuses, rowsOf } from "./helpers.js";

const base: DigestInput = { file: FIXTURE, doc: "demo", dryRun: false };
const stored = async (dir: string) => JSON.parse(await readFile(join(dir, SESSION_MAP_FILE), "utf8")) as Record<string, string>;
const opened = (fake: FakeMemNet) => fake.requests.filter((r) => r.args[0] === "session" && r.args[1] === "open");
const mutations = (fake: FakeMemNet) => fake.requests.filter((r) => r.args[0] === "mutate" && !r.args.includes("--dry-run"));
const staleItems = (fake: FakeMemNet) => [...fake.nodes, ...fake.edges].filter((x) => x.props["stale"] === "true").length;

test("SD-VER-02 a write stores the graph with its document key and generation, in a session it opens and raises", async (t) => {
  const { fake, env } = await ownFake(t);
  const r = await digestSchematic(base, { env });
  assert.deepEqual([r.created, r.rowCap], [NODES + EDGES, 20000]);
  assert.equal(fake.nodes.length, NODES);
  assert.equal(fake.edges.length, EDGES);
  for (const n of fake.nodes) assert.deepEqual([n.props["src"], n.props["gen"]], ["demo", "1"], n.props["key"]);
  for (const e of fake.edges) assert.deepEqual([e.props["srcDoc"], e.props["gen"]], ["demo", "1"], e.type);
  assert.equal(opened(fake).length, 1);
  for (const line of schemaMapLines()) assert.ok(opened(fake)[0]!.args.includes(line), line);
  assert.ok(fake.requests.every((q) => ["mutate", "query", "session"].includes(q.args[0]!) && q.args[1] !== "close"));
  assert.ok(!JSON.stringify(r).includes("sess-own-"));
});

test("SD-VER-02 the same file again writes nothing, and a stopped write is completed without duplicates", async (t) => {
  const { fake, env } = await ownFake(t);
  fake.page = 3;
  await digestSchematic(base, { env });
  const sent = mutations(fake).length;
  const again = await digestSchematic(base, { env });
  assert.deepEqual([again.noop, again.created, again.updated, again.unchanged, again.stale, again.pruned], [true, 0, 0, NODES + EDGES, 0, 0]);
  assert.equal(mutations(fake).length, sent);
  fake.node("SchDoc", "demo")!.props["sourceSha256"] = " ";
  const redone = await digestSchematic(base, { env });
  assert.deepEqual([redone.noop, redone.created, redone.unchanged], [false, 0, NODES + EDGES]);
  assert.equal(rowsOf(fake), NODES + EDGES);
});

test("SD-VER-02 a changed file flags what is gone, keeps hand-added properties, and prune deletes only that", async (t) => {
  const { fake, env } = await ownFake(t);
  await digestSchematic(base, { env });
  await digestSchematic({ ...base, doc: "other", session: fake.session }, { env });
  const r1 = () => fake.node("SchPart", "demo/part/R1")!;
  r1().props["note"] = "checked by hand";
  const rows = rowsOf(fake);
  const file = await changedFixture();

  const r = await digestSchematic({ ...base, file }, { env });
  // The segment that lost its pin of R3 is another segment now: it, its label and their five edges are new.
  assert.deepEqual([r.noop, r.created, r.pruned], [false, 7, 0]);
  assert.ok(r.stale > 0);
  assert.equal(staleItems(fake), r.stale);
  assert.equal(rowsOf(fake), rows + 7);
  assert.equal(r1().props["value"], "1k5");
  assert.equal(r1().props["note"], "checked by hand");

  const pruned = await digestSchematic({ ...base, file, prune: true }, { env });
  assert.deepEqual([pruned.noop, pruned.pruned, pruned.stale], [false, r.stale, 0]);
  assert.equal(rowsOf(fake), rows + 7 - r.stale);
  assert.equal(fake.node("SchPart", "demo/part/R3"), undefined);
  assert.ok(fake.node("SchPart", "other/part/R3"));
  assert.equal(r1().props["note"], "checked by hand");
});

test("SD-VER-02 a given session missing a label refuses with the SCHEMA map lines and writes nothing", async (t) => {
  const { fake, env } = await ownFake(t, NODE_KINDS.filter((k) => k !== "SchLabel"));
  await assert.rejects(digestSchematic({ ...base, session: fake.session }, { env }), (e: Error) => {
    for (const line of schemaMapLines()) assert.ok(e.message.includes(line), line);
    assert.ok(!e.message.includes(fake.session));
    return refuses("schemaMissing")(e);
  });
  assert.equal(rowsOf(fake), 0);
});

test("SD-VER-02 a non-loopback host, an unknown session and a dead serve refuse without the session id", async (t) => {
  const { fake, env } = await ownFake(t);
  for (const host of ["192.0.2.10", "localhost", "0.0.0.0"]) await assert.rejects(digestSchematic(base, { env, host }), refuses("nonLoopbackHost"), host);
  assert.equal(fake.requests.length, 0);
  const unknown = "sess-not-there-0009";
  await assert.rejects(digestSchematic({ ...base, session: unknown }, { env }), (e: Error) => !e.message.includes(unknown) && refuses("memnetUnavailable")(e));
  await fake.close();
  await assert.rejects(digestSchematic({ ...base, session: fake.session }, { env }), refuses("memnetUnavailable"));
});

test("SD-VER-02 with no serve of its own, or on another port, a write refuses with memnetNotRunning", async (t) => {
  const none = await home();
  await assert.rejects(digestSchematic(base, { env: none.env }), refuses("memnetNotRunning"));
  const { fake, env } = await ownFake(t);
  const port = fake.port === 1 ? 2 : fake.port - 1;
  await assert.rejects(digestSchematic({ ...base, port }, { env }), refuses("memnetNotRunning"));
  assert.equal(fake.requests.length, 0);
  assert.equal((await digestSchematic({ ...base, port: fake.port }, { env })).created, NODES + EDGES);
});

test("SD-VER-03 more than 5000 rows are written into a raised session, and the cap is reported", async (t) => {
  const { fake, env } = await ownFake(t);
  const r = await digestSchematic({ ...base, file: await bigSchematic(600) }, { env });
  assert.deepEqual([r.created, r.rowCap], [6003, 20000]);
  assert.equal(rowsOf(fake), 6003);
});

test("SD-VER-03 the cap read from the session is the one that counts", async (t) => {
  const { fake, env } = await ownFake(t);
  fake.ceiling = 7000;
  await assert.rejects(digestSchematic({ ...base, file: await bigSchematic(700) }, { env }), refuses("graphExceedsCap"));
  assert.equal(mutations(fake).length, 0);
  fake.ceiling = undefined;
  await assert.rejects(digestSchematic({ ...base, file: await bigSchematic(600) }, { env }), refuses("graphExceedsCap"));
  assert.equal(mutations(fake).length, 0);
  assert.equal(rowsOf(fake), 0);
  assert.equal((await digestSchematic(base, { env })).rowCap, 5000);
});

test("SD-VER-03 a graph over the raised cap refuses and writes no rows", async (t) => {
  const { fake, env } = await ownFake(t);
  await assert.rejects(digestSchematic({ ...base, file: await bigSchematic(2100) }, { env }), refuses("graphExceedsCap"));
  assert.equal(mutations(fake).length, 0);
  assert.equal(rowsOf(fake), 0);
});

test("SD-VER-05 the session is stored 0600 per document, reused, replaced when gone, and overridden by a given one", async (t) => {
  const { fake, dir, env } = await ownFake(t);
  await digestSchematic(base, { env });
  await digestSchematic(base, { env });
  assert.equal(opened(fake).length, 1);
  assert.deepEqual(await stored(dir), { demo: "sess-own-1" });
  assert.equal((await stat(join(dir, SESSION_MAP_FILE))).mode & 0o777, 0o600);

  await digestSchematic({ ...base, doc: "other" }, { env });
  assert.deepEqual(await stored(dir), { demo: "sess-own-1", other: "sess-own-2" });

  const before = fake.requests.length;
  await digestSchematic({ ...base, session: fake.session }, { env });
  const used = fake.requests.slice(before).map((q) => q.args[q.args.indexOf("--session") + 1]);
  assert.ok(used.every((s) => s === fake.session));
  assert.deepEqual(await stored(dir), { demo: "sess-own-1", other: "sess-own-2" });

  fake.sessions.delete("sess-own-1");
  await digestSchematic(base, { env });
  assert.equal((await stored(dir))["demo"], "sess-own-3");

  await writeFile(join(dir, SESSION_MAP_FILE), "not json");
  await digestSchematic(base, { env });
  assert.equal((await stored(dir))["demo"], "sess-own-4");
});

test("SD-VER-05 the CLI never prints a session id", async (t) => {
  const { fake, env } = await ownFake(t);
  const lines: string[] = [];
  const io = { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), env };
  assert.equal(await main(["digest", FIXTURE, "--doc", "demo", "--write"], io), 0);
  assert.equal(await main(["digest", FIXTURE, "--doc", "demo", "--write", "--session", fake.session], io), 0);
  assert.equal(await main(["digest", FIXTURE, "--doc", "demo", "--write", "--session", "sess-not-there-0009"], io), 1);
  assert.equal(await main(["digest", FIXTURE, "--doc", "demo", "--write", `--session=${fake.session}`], io), 2);
  assert.ok(!/sess-(own|fake|not)/.test(lines.join("\n")), lines.join("\n"));
});
