import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { main } from "../src/cli.js";
import { digestSchematic as fromIndex, VERSION } from "../src/index.js";
import { EDGE_KINDS, NODE_KINDS, NODE_PROPS } from "../src/graph.js";
import { quote } from "../src/memnet.js";
import { buildServer } from "../src/mcp.js";
import { detectFormat, readerFor, SCHEMATIC_FORMATS } from "../src/reader.js";
import { eagleReader } from "../src/readers/eagle.js";
import { parseXml } from "../src/xml.js";
import { EDGE_COUNTS, EDGES, FIXTURE, HERE, NODE_COUNTS, NODES, refuses, tmp } from "./helpers.js";

const graph = async () => eagleReader.read(await readFile(FIXTURE, "utf8"), "demo", "two-sheet");

async function mcp(t: TestContext) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(b);
  const c = new Client({ name: "t", version: "0" });
  await c.connect(a);
  t.after(() => c.close());
  const call = async (args: Record<string, unknown>) => {
    const r = (await c.callTool({ name: "schematic_digest", arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    return { isError: !!r.isError, text: r.content[0]!.text };
  };
  return { c, call };
}

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("SD-VER-01 a dry run gives the same result through the library, the CLI and the MCP tool", async (t) => {
  const lib = await fromIndex({ file: FIXTURE, doc: "demo" });
  assert.equal(lib.dryRun, true);
  assert.deepEqual(lib.nodeCounts, NODE_COUNTS);
  assert.deepEqual(lib.edgeCounts, EDGE_COUNTS);
  assert.match(lib.sourceSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual([lib.noop, lib.created, lib.rowCap], [false, 0, undefined]);
  const warnings = lib.warnings.join("\n");
  assert.match(warnings, /^buses: 1 /m);
  assert.match(warnings, /^plain texts: 1 /m);

  const viaCli = await cli(["digest", FIXTURE, "--doc", "demo"]);
  assert.equal(viaCli.code, 0, viaCli.out);
  assert.deepEqual(JSON.parse(viaCli.out), lib);

  const { c, call } = await mcp(t);
  assert.deepEqual((await c.listTools()).tools.map((x) => x.name), ["schematic_digest"]);
  const viaTool = await call({ file: FIXTURE, doc: "demo" });
  assert.equal(viaTool.isError, false, viaTool.text);
  assert.deepEqual(JSON.parse(viaTool.text), lib);
});

test("SD-VER-01 stable keys, nets linked to pins and pins to parts, sheet membership", async () => {
  const { graph: g } = await graph();
  assert.equal(g.nodes.length, NODES);
  assert.equal(g.edges.length, EDGES);
  assert.equal(NODE_KINDS.length, 8);
  assert.equal(EDGE_KINDS.length, 11);
  const has = (type: string, from: string, to: string) => g.edges.some((e) => e.type === type && e.from.key === from && e.to.key === to);
  assert.ok(has("pinOnNet", "demo/pin/U1/A/O", "demo/net/LINK"));
  assert.ok(has("pinOnNet", "demo/pin/U1/B/I", "demo/net/LINK"));
  assert.ok(has("pinOf", "demo/pin/U1/B/I", "demo/part/U1"));
  assert.ok(has("sheetOf", "demo/gate/U1/B", "demo/sheet/2"));
  const vss = createHash("sha256").update('["GND",[["U1","P","VSS"]]]').digest("hex");
  assert.ok(has("segPin", `demo/cseg/GND/${vss}`, "demo/pin/U1/P/VSS"));
});

test("SD-VER-01 no position, wire point or junction in the graph", async () => {
  const { graph: g } = await graph();
  for (const n of g.nodes) {
    for (const k of Object.keys(n.props)) assert.ok(NODE_PROPS[n.label].includes(k), `${n.label}.${k}`);
  }
  assert.ok(!Object.values(NODE_PROPS).flat().some((p) => ["x", "y", "rot", "x1", "y1", "x2", "y2"].includes(p)));
  assert.ok(!/66\.04|40\.64|junction|R90/.test(JSON.stringify(g)));
});

test("SD-VER-01 non-XML, pre-6 and entity tricks refuse with notXml", async () => {
  const dir = await tmp();
  const cases: Array<[string, string]> = [
    ["binary.sch", "\u0010\u0080\u0000old binary schematic"],
    ["old.sch", '<?xml version="1.0"?><eagle version="5.11"><drawing><schematic/></drawing></eagle>'],
    ["board.sch", '<?xml version="1.0"?><eagle version="9.0"><drawing><board/></drawing></eagle>'],
    ["entity.sch", '<?xml version="1.0"?><!DOCTYPE eagle [<!ENTITY x SYSTEM "file:///nowhere">]><eagle version="9.0"><drawing><schematic><sheets><sheet><description>&x;</description></sheet></sheets></schematic></drawing></eagle>'],
    ["open.sch", '<eagle version="9.0"><drawing>'],
  ];
  for (const [name, text] of cases) {
    const file = join(dir, name);
    await writeFile(file, text);
    await assert.rejects(fromIndex({ file, doc: "demo" }), refuses("notXml"), name);
  }
  await assert.rejects(fromIndex({ file: join(dir, "absent.sch"), doc: "demo" }), refuses("usage"));
  await assert.rejects(fromIndex({ file: FIXTURE, doc: "a/b" }), refuses("usage"));
});

test("SD-VER-01 the XML reader decodes the predefined entities, character references and CDATA", () => {
  const x = parseXml(`<a k="&lt;&amp;&#65;&#x42;"><!-- c --><b/><![CDATA[<&>]]></a>`);
  assert.equal(x.attrs.get("k"), "<&AB");
  assert.equal(x.text, "<&>");
  assert.throws(() => parseXml("<a>&nbsp;</a>"), refuses("notXml"));
  assert.throws(() => parseXml("<a/><b/>"), refuses("notXml"));
});

test("SD-VER-01 only made-up fixtures, only dist is packaged, MIT, and the version matches", async () => {
  assert.deepEqual(await readdir(join(HERE, "fixtures")), ["two-sheet.sch"]);
  const pkg = JSON.parse(await readFile(join(HERE, "..", "package.json"), "utf8")) as { files: string[]; license: string; version: string };
  assert.deepEqual(pkg.files, ["dist"]);
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.version, VERSION);
  assert.match(await readFile(join(HERE, "..", "LICENSE"), "utf8"), /^MIT License/);
});

test("SD-VER-02 values are quoted for one mutate line", () => {
  assert.equal(quote("a'b\\c\nd\u0007e\u2028f"), "'a\\'b\\\\c\\nde" + "f'");
});

test("SD-VER-06 the Eagle reader is behind FormatReader and every other format is refused", async (t) => {
  assert.equal(readerFor("eagle"), eagleReader);
  assert.equal(eagleReader.format, "eagle");
  for (const f of SCHEMATIC_FORMATS.filter((x) => x !== "eagle")) assert.throws(() => readerFor(f), refuses("unsupportedFormat"), f);

  const dir = await tmp();
  const cases: Array<[string, string, string]> = [
    ["a.kicad_sch", "(kicad_sch (version 20230121))", "kicad"],
    ["b.sch", "EESchema Schematic File Version 4", "kicad"],
    ["c.edf", "(edif demo)", "edif"],
    ["d.json", '{"docType":"1"}', "easyeda"],
    ["e.cir", "* made-up\nR1 a b 1k\n.end", "spice"],
    ["f.SchDoc", "binary", "altium"],
    ["g.dsn", "binary", "orcad"],
  ];
  const { call } = await mcp(t);
  for (const [name, text, format] of cases) {
    const file = join(dir, name);
    await writeFile(file, text);
    assert.equal(detectFormat(file, text), format, name);
    await assert.rejects(fromIndex({ file, doc: "demo", dryRun: false }), refuses("unsupportedFormat"), name);
  }
  const named = await call({ file: FIXTURE, doc: "demo", format: "kicad" });
  assert.equal((JSON.parse(named.text) as { code: string }).code, "unsupportedFormat");
  assert.equal((await fromIndex({ file: FIXTURE, doc: "demo", format: "eagle" })).dryRun, true);
});

test("the CLI prints help, and refuses unknown commands, flags and bad values as usage", async () => {
  const help = await cli(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /schematic-digest digest <file> --doc D/);
  assert.equal((await cli([])).code, 2);
  for (const argv of [
    ["nope"],
    ["memnet", "restart"],
    ["digest", FIXTURE],
    ["digest", FIXTURE, "--doc", "demo", "--write", "--dry-run"],
    ["digest", FIXTURE, "--doc", "demo", "--port", "0"],
    ["digest", FIXTURE, "--doc", "demo", "--colour", "red"],
  ]) {
    assert.equal((await cli(argv)).code, 2, argv.join(" "));
  }
});
