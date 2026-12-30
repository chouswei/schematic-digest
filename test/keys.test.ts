import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { digestSchematic, type DigestResult } from "../src/digest.js";
import { eagleReader } from "../src/readers/eagle.js";
import type { FakeMemNet, FakeNode } from "./fake-memnet.js";
import { ownFake, tmp } from "./helpers.js";

/** Made-up schematics: two-pin parts, and segments given as [the parts whose pin 1 they connect, label xrefs]. */
interface Seg {
  parts: string[];
  labels?: boolean[];
}

const PARTS = ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"];
const pinref = (part: string) => `<pinref part="${part}" gate="G$1" pin="1"/>`;
const segment = (s: Seg) => `<segment>${s.parts.map(pinref).join("")}${(s.labels ?? []).map((x) => `<label${x ? ' xref="yes"' : ""}/>`).join("")}</segment>`;

/** Sheet 1 places every part; every sheet holds its segments of the one net N. */
function xml(...sheets: Seg[][]): string {
  const library =
    '<library name="l"><symbols><symbol name="S"><pin name="1"/><pin name="2"/></symbol></symbols><devicesets><deviceset name="D"><gates><gate name="G$1" symbol="S"/></gates><devices><device name=""/></devices></deviceset></devicesets></library>';
  const parts = PARTS.map((p) => `<part name="${p}" library="l" deviceset="D" device=""/>`).join("");
  const placed = PARTS.map((p) => `<instance part="${p}" gate="G$1"/>`).join("");
  const body = sheets
    .map((segs, i) => `<sheet><instances>${i === 0 ? placed : ""}</instances><nets><net name="N">${segs.map(segment).join("")}</net></nets></sheet>`)
    .join("");
  return `<?xml version="1.0"?><eagle version="9.7.0"><drawing><schematic><libraries>${library}</libraries><parts>${parts}</parts><sheets>${body}</sheets></schematic></drawing></eagle>`;
}

const hash = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(["N", parts.map((p) => [p, "G$1", "1"])])).digest("hex");
const cseg = (...parts: string[]) => `demo/cseg/N/${hash(...parts)}`;
const read = (text: string) => eagleReader.read(text, "demo", "t").graph;
const keysOf = (text: string, label: "SchSeg" | "SchLabel") =>
  read(text).nodes.filter((n) => n.label === label).map((n) => n.key).sort();

/** A fake serve and a writer of synthetic files into it. */
async function setup(t: TestContext) {
  const { fake, env } = await ownFake(t);
  const dir = await tmp();
  let n = 0;
  const write = async (text: string, prune = false): Promise<DigestResult> => {
    const file = join(dir, `f${++n}.sch`);
    await writeFile(file, text);
    return digestSchematic({ file, doc: "demo", dryRun: false, prune }, { env });
  };
  return { fake, write };
}

const kind = (fake: FakeMemNet, label: string) => fake.nodes.filter((n) => n.label === label);
const marked = (fake: FakeMemNet) => fake.nodes.filter((n) => n.props["note"] !== undefined);
const live = (n: FakeNode) => n.props["stale"] !== "true";
/** The parts a stored segment is connected to; for a label, those of its segment. */
function pinsOf(fake: FakeMemNet, n: FakeNode): string[] {
  const seg = n.label === "SchSeg" ? n : fake.edges.find((e) => e.type === "labelOf" && e.from === n)?.to;
  return fake.edges.filter((e) => e.type === "segPin" && e.from === seg).map((e) => e.to.props["key"]!.split("/")[2]!).sort();
}
/** Adds one hand property to a node, its value naming where it was put. */
const annotate = (n: FakeNode, value: string) => void (n.props["note"] = value);
const handWarnings = (r: DigestResult) => r.warnings.filter((w) => w.startsWith("hand edits"));
const mutations = (fake: FakeMemNet) => fake.requests.filter((r) => r.args[0] === "mutate" && !r.args.includes("--dry-run"));

const ORIGINAL: Seg = { parts: ["R1", "R2"], labels: [false] };
const INSERTED: Seg = { parts: ["R3", "R4"], labels: [false] };
const CHANGED: Seg = { parts: ["R1", "R5"], labels: [false] };

test("SD-VER-07 keys are the hash of the net and the sorted deduplicated pins, with tiebreaks only when tied", () => {
  const text = xml([{ parts: ["R2", "R1", "R2"], labels: [true] }]);
  assert.deepEqual(keysOf(text, "SchSeg"), [cseg("R1", "R2")]);
  assert.deepEqual(keysOf(text, "SchLabel"), [`${cseg("R1", "R2")}/clabel/true`]);
  assert.deepEqual(keysOf(xml([{ parts: [] }]), "SchSeg"), [cseg()]);
});

test("SD-VER-07 pins are sorted by code point, not by UTF-16 unit", () => {
  const names = ["\u{1F600}", "�"];
  const text = names.reduce((s, name, i) => s.replaceAll(`"R${i + 1}"`, `"${name}"`), xml([{ parts: ["R1", "R2"] }]));
  assert.deepEqual(keysOf(text, "SchSeg"), [cseg("�", "\u{1F600}")]);
});

test("SD-VER-07 reordering pin references and segments changes no key", () => {
  const a = xml([ORIGINAL, INSERTED]);
  const b = xml([INSERTED, { ...ORIGINAL, parts: ["R2", "R1"] }]);
  assert.deepEqual(keysOf(b, "SchSeg"), keysOf(a, "SchSeg"));
  assert.deepEqual(keysOf(b, "SchLabel"), keysOf(a, "SchLabel"));
});

test("SD-VER-07 the same file is a no-op; an inserted segment takes no hand edit; changed pins leave both on stale nodes, reported", async (t) => {
  const { fake, write } = await setup(t);
  await write(xml([ORIGINAL]));
  annotate(kind(fake, "SchSeg")[0]!, "secret-seg");
  annotate(kind(fake, "SchLabel")[0]!, "secret-label");

  const sent = mutations(fake).length;
  const again = await write(xml([ORIGINAL]));
  assert.deepEqual([again.noop, handWarnings(again), mutations(fake).length], [true, [], sent]);
  assert.deepEqual(marked(fake).map((n) => n.props["note"]).sort(), ["secret-label", "secret-seg"]);

  const inserted = await write(xml([INSERTED, ORIGINAL]));
  assert.deepEqual(handWarnings(inserted), []);
  assert.deepEqual(marked(fake).map((n) => [n.label, live(n), pinsOf(fake, n)]), [
    ["SchSeg", true, ["R1", "R2"]],
    ["SchLabel", true, ["R1", "R2"]],
  ]);

  const changed = await write(xml([INSERTED, CHANGED]));
  assert.deepEqual(marked(fake).map((n) => [n.props["key"], live(n)]), [
    [cseg("R1", "R2"), false],
    [`${cseg("R1", "R2")}/clabel/false`, false],
  ]);
  assert.deepEqual(handWarnings(changed), [
    `hand edits detached: SchSeg ${cseg("R1", "R2")} (note)`,
    `hand edits detached: SchLabel ${cseg("R1", "R2")}/clabel/false (note)`,
  ]);
  assert.ok(!JSON.stringify(changed).includes("secret"));

  // Reported once: the next changed file says nothing about them, a prune says they are deleted.
  assert.deepEqual(handWarnings(await write(xml([INSERTED, CHANGED, { parts: ["R6"] }]))), []);
  assert.equal(handWarnings(await write(xml([INSERTED, CHANGED, { parts: ["R6"] }]), true)).length, 2);
  assert.equal(marked(fake).length, 0);
});

// Two segments with the same pins on one sheet, one with those pins on another sheet, one with two labels of one xref.
const SAME: Seg = { parts: ["R1"], labels: [false] };
const TWICE: Seg = { parts: ["R2"], labels: [true, true] };
const AWAY: Seg = { parts: ["R3"], labels: [false] };
const tied = (extra: Seg[] = []) => xml([SAME, SAME, TWICE, AWAY, ...extra], [AWAY]);
const ORDINAL_KEYS = [`${cseg("R1")}/sheet-1/1`, `${cseg("R1")}/sheet-1/2`, `${cseg("R1")}/sheet-1/1/clabel/false`, `${cseg("R1")}/sheet-1/2/clabel/false`, `${cseg("R2")}/clabel/true/1`, `${cseg("R2")}/clabel/true/2`];

test("SD-VER-07 tied segments and labels get unique keys that are the same on every read", () => {
  assert.deepEqual(keysOf(tied(), "SchSeg"), [`${cseg("R1")}/sheet-1/1`, `${cseg("R1")}/sheet-1/2`, cseg("R2"), `${cseg("R3")}/sheet-1`, `${cseg("R3")}/sheet-2`].sort());
  const labels = keysOf(tied(), "SchLabel");
  assert.deepEqual(labels, [...ORDINAL_KEYS.slice(2), `${cseg("R3")}/sheet-1/clabel/false`, `${cseg("R3")}/sheet-2/clabel/false`].sort());
  assert.equal(new Set(labels).size, 6);
  assert.deepEqual(keysOf(tied(), "SchSeg"), keysOf(tied(), "SchSeg"));
  assert.deepEqual(keysOf(tied(), "SchLabel"), labels);
});

for (const prune of [false, true]) {
  test(`SD-VER-07 a changed file does not move hand edits on tiebroken nodes, prune ${prune}`, async (t) => {
    const { fake, write } = await setup(t);
    await write(tied());
    const tiedKeys = [...ORDINAL_KEYS, `${cseg("R3")}/sheet-2`];
    for (const n of fake.nodes) if (tiedKeys.includes(n.props["key"]!)) annotate(n, n.props["key"]!);
    assert.equal(marked(fake).length, 7);
    assert.equal((await write(tied())).noop, true);

    const r = await write(tied([{ parts: ["R4"] }]), prune);
    const reported = handWarnings(r);
    assert.equal(reported.length, 7);
    for (const key of tiedKeys) assert.ok(reported.some((w) => w.includes(` ${key} (note)`)), key);
    // Told apart by sheet or by order, no tiebroken node keeps its edit: no live node carries one.
    assert.deepEqual(marked(fake).filter(live), []);
    const retired = marked(fake).filter((n) => !live(n));
    if (prune) {
      assert.equal(retired.length, 0);
      assert.ok(fake.nodes.every((n) => !n.props["key"]!.includes("/retired/")));
    } else {
      assert.deepEqual(retired.map((n) => n.props["note"]).sort(), [...tiedKeys].sort());
      for (const n of retired) assert.match(n.props["key"]!, /^demo\/retired\/2\/\d+$/);
      assert.equal(new Set(retired.map((n) => n.props["key"])).size, 7);
      // The retired nodes' edges stay behind, flagged, and the new nodes have live ones of their own.
      for (const e of fake.edges) {
        assert.equal(e.props["stale"], retired.includes(e.from) || retired.includes(e.to) ? "true" : "false", e.type);
      }
      const eks = fake.edges.map((e) => e.props["ek"]);
      assert.equal(new Set(eks).size, eks.length);
    }
    for (const key of tiedKeys) {
      const fresh = fake.nodes.filter((n) => n.props["key"] === key);
      assert.deepEqual([fresh.length, fresh[0]!.props["note"], live(fresh[0]!)], [1, undefined, true], key);
    }

    // Retired once: a further change neither renames nor reports them again.
    const next = await write(tied([{ parts: ["R5"] }]), false);
    assert.deepEqual(handWarnings(next), []);
    assert.deepEqual(marked(fake).filter((n) => !live(n)).map((n) => n.props["key"]).sort(), retired.map((n) => n.props["key"]).sort());
  });
}

for (const prune of [false, true]) {
  test(`SD-VER-07 an inserted sheet moves no hand edit of a sheet-tiebroken segment or label, prune ${prune}`, async (t) => {
    const { fake, write } = await setup(t);
    const twin: Seg = { parts: ["R3"], labels: [false] };
    const before = xml([ORIGINAL, twin], [twin]);
    await write(before);
    // The segment and label on sheet 2, and those of a segment with no tiebreak.
    const second = [`${cseg("R3")}/sheet-2`, `${cseg("R3")}/sheet-2/clabel/false`];
    const unique = [cseg("R1", "R2"), `${cseg("R1", "R2")}/clabel/false`];
    for (const n of fake.nodes) if ([...second, ...unique].includes(n.props["key"]!)) annotate(n, n.props["key"]!);
    assert.equal(marked(fake).length, 4);
    const sent = mutations(fake).length;
    const again = await write(before);
    assert.deepEqual([again.noop, handWarnings(again), mutations(fake).length], [true, [], sent]);
    assert.equal(marked(fake).filter(live).length, 4);

    // The former sheet-1 segment now holds the key that ends /sheet-2.
    const r = await write(xml([], [ORIGINAL, twin], [twin]), prune);
    assert.deepEqual(handWarnings(r).sort(), [`hand edits detached: SchSeg ${second[0]} (note)`, `hand edits detached: SchLabel ${second[1]} (note)`].sort());
    assert.deepEqual(marked(fake).filter(live).map((n) => n.props["note"]).sort(), [...unique].sort());
    assert.deepEqual(marked(fake).filter((n) => !live(n)).map((n) => n.props["note"]).sort(), prune ? [] : [...second].sort());
    for (const key of second) {
      const fresh = fake.nodes.filter((n) => n.props["key"] === key);
      assert.deepEqual(fresh.map((n) => [n.props["note"], live(n)]), [[undefined, true]], key);
    }
  });
}

test('SD-VER-07 a "/" in a net name does not make a key tiebroken', async (t) => {
  const { fake, write } = await setup(t);
  // A net name that reads like the tail of a tiebroken key.
  const net = `N/${"a".repeat(64)}/sheet-1/2/clabel/true/1`;
  const named = (...segs: Seg[]) => xml(segs).replaceAll('<net name="N">', `<net name="${net}">`);
  await write(named(ORIGINAL));
  for (const n of [...kind(fake, "SchSeg"), ...kind(fake, "SchLabel")]) annotate(n, "kept");
  const r = await write(named(ORIGINAL, INSERTED));
  assert.equal(r.noop, false);
  assert.deepEqual(handWarnings(r), []);
  assert.deepEqual(marked(fake).map((n) => [n.label, live(n), n.props["key"]!.includes(net)]), [
    ["SchSeg", true, true],
    ["SchLabel", true, true],
  ]);
});

/** Rewrites what a first import stored into the shape the former position keys left. */
function toPositional(fake: FakeMemNet): void {
  const perSheet = new Map<FakeNode, string>();
  kind(fake, "SchSeg").forEach((n, i) => {
    perSheet.set(n, `${n.props["sheet"]}/${i + 1}`);
    n.props["key"] = `demo/seg/N/${perSheet.get(n)}`;
  });
  for (const n of kind(fake, "SchLabel")) {
    const seg = fake.edges.find((e) => e.type === "labelOf" && e.from === n)!.to;
    n.props["key"] = `demo/label/N/${perSheet.get(seg)}/1`;
  }
}

for (const prune of [false, true]) {
  test(`SD-VER-07 the unchanged file converts a graph stored with position keys and moves no hand edit, prune ${prune}`, async (t) => {
    const { fake, write } = await setup(t);
    fake.page = 1;
    const text = xml([ORIGINAL, INSERTED]);
    await write(text);
    toPositional(fake);
    for (const n of [...kind(fake, "SchSeg"), ...kind(fake, "SchLabel")]) annotate(n, n.props["key"]!);
    const former = marked(fake).map((n) => n.props["key"]!);

    const r = await write(text, prune);
    assert.equal(r.noop, false);
    assert.equal(handWarnings(r).length, 4);
    for (const key of former) assert.ok(handWarnings(r).some((w) => w.includes(` ${key} (note)`)), key);
    assert.deepEqual(marked(fake).map((n) => [n.props["key"], live(n)]), prune ? [] : former.map((key) => [key, false]));
    for (const label of ["SchSeg", "SchLabel"]) {
      const converted = kind(fake, label).filter(live);
      assert.deepEqual(converted.map((n) => n.props["key"]).sort(), keysOf(text, label as "SchSeg" | "SchLabel"));
      assert.ok(converted.every((n) => n.props["note"] === undefined));
    }
    assert.equal((await write(text)).noop, true);
  });
}

test("SD-VER-07 stored nodes sharing one key are each retired with their own hand edits", async (t) => {
  const { fake, write } = await setup(t);
  await write(xml([ORIGINAL]));
  const [first] = kind(fake, "SchSeg");
  const second: FakeNode = { label: "SchSeg", props: { ...first!.props, note: "b" } };
  fake.nodes.push(second);
  annotate(first!, "a");
  const r = await write(xml([ORIGINAL, INSERTED]));
  assert.equal(handWarnings(r).length, 2);
  assert.deepEqual([first!, second].map((n) => [n.props["note"], n.props["key"], live(n)]).sort(), [
    ["a", "demo/retired/2/1", false],
    ["b", "demo/retired/2/2", false],
  ]);
});

test("SD-VER-07 a node whose properties are a part of another's is retired after it, one request each", async (t) => {
  const { fake, write } = await setup(t);
  await write(xml([ORIGINAL]));
  const [first] = kind(fake, "SchSeg");
  annotate(first!, "a");
  const second: FakeNode = { label: "SchSeg", props: { ...first!.props, more: "x" } };
  fake.nodes.push(second);
  const r = await write(xml([ORIGINAL, INSERTED]));
  assert.equal(handWarnings(r).length, 2);
  assert.deepEqual([second, first!].map((n) => [n.props["key"], n.props["more"], live(n)]), [
    ["demo/retired/2/1", "x", false],
    ["demo/retired/2/2", undefined, false],
  ]);
});

test("SD-VER-07 a hand value holding a MemNet keyword is left out of the pattern that renames its node", async (t) => {
  const { fake, write } = await setup(t);
  await write(xml([ORIGINAL]));
  const [first] = kind(fake, "SchSeg");
  const second: FakeNode = { label: "SchSeg", props: { ...first!.props, note: "b" } };
  fake.nodes.push(second);
  annotate(first!, "please set aside");
  first!.props["more"] = "x";
  const r = await write(xml([ORIGINAL, INSERTED]));
  assert.equal(handWarnings(r).length, 2);
  assert.deepEqual([first!, second].map((n) => [n.props["note"], live(n)]), [
    ["please set aside", false],
    ["b", false],
  ]);
});

test("SD-VER-07 a serve that does not list every segment refuses the write and changes nothing", async (t) => {
  const { fake, write } = await setup(t);
  await write(xml([ORIGINAL]));
  // A key the pin map cannot show: it lists no empty value.
  kind(fake, "SchSeg")[0]!.props["key"] = "";
  const sent = mutations(fake).length;
  await assert.rejects(write(xml([ORIGINAL, INSERTED])), (e: unknown) => (e as { code?: string }).code === "memnetUnavailable");
  assert.equal(mutations(fake).length, sent);
});
