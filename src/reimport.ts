import { Refusal } from "./errors.js";
import { EDGE_KINDS, NODE_KINDS, NODE_PROPS, type EdgeKind, type Graph, type GraphNode, type NodeKind } from "./graph.js";
import { hasTiebreak, isPositionalKey, isRetiredKey } from "./keys.js";
import {
  assertLoopback,
  createEdgeLine,
  edgeKey,
  held,
  mergeNodeLine,
  mutate,
  pattern,
  probeSchema,
  propertyNames,
  quote,
  read,
  type Target,
} from "./memnet.js";

/**
 * SD-R05, SD-R03, SD-R09. The graph writer. It reads what the session already holds for the document, then writes the
 * difference: a first import and a repeated one are the same code. It only ever sets the properties it imports,
 * src, gen and stale, and it only marks or deletes items that carry this document key and a generation. The one
 * exception is a segment or label with hand edits whose owner cannot be told, which is also renamed.
 */
export interface WriteCounts {
  /** True when nothing was written. */
  noop: boolean;
  created: number;
  updated: number;
  unchanged: number;
  /** Items of the document that are flagged stale after the write. */
  stale: number;
  pruned: number;
}

export interface Written extends WriteCounts {
  /** One warning for each node whose hand edits this write detached or deleted (SD-R05). */
  warnings: string[];
}

/** The end labels of each edge type. */
const ENDS: Readonly<Record<EdgeKind, readonly [NodeKind, NodeKind]>> = {
  hasSheet: ["SchDoc", "SchSheet"],
  sheetOf: ["SchGate", "SchSheet"],
  gateOf: ["SchGate", "SchPart"],
  pinOf: ["SchPin", "SchPart"],
  pinGate: ["SchPin", "SchGate"],
  pinOnNet: ["SchPin", "SchNet"],
  segOf: ["SchSeg", "SchNet"],
  segOnSheet: ["SchSeg", "SchSheet"],
  segPin: ["SchSeg", "SchPin"],
  labelOf: ["SchLabel", "SchSeg"],
  labelOnSheet: ["SchLabel", "SchSheet"],
};

interface OldNode {
  label: NodeKind;
  key: string;
  gen: string;
  stale: boolean;
  props: Record<string, string>;
  /** The properties added by hand, with their values. Read only for segments and labels, and only before a write. */
  hand: Record<string, string>;
}

interface OldEdge {
  type: EdgeKind;
  from: string;
  to: string;
  ek: string;
  gen: string;
  stale: boolean;
}

interface Existing {
  /** More than one node can hold the same label and key. */
  nodes: Map<string, OldNode[]>;
  edges: Map<string, OldEdge[]>;
}

/** The labels whose hand edits are tracked (SD-R05). */
const EDITABLE: readonly NodeKind[] = ["SchSeg", "SchLabel"];
type HandNames = Partial<Record<NodeKind, string[]>>;

/** Properties that are MemNet's or the importer's own, whatever the label. */
const OWN_PROPS = new Set(["key", "src", "gen", "stale", "recycle", "id", "hid", "_memnet_hid", "elementId"]);

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const nodeId = (label: string, key: string): string => `${label}\u0000${key}`;
const edgeId = (type: string, from: string, to: string): string => `${type}\u0000${from}\u0000${to}`;
const allNodes = (old: Existing): OldNode[] => [...old.nodes.values()].flat();
const hasHandEdits = (n: OldNode): boolean => Object.keys(n.hand).length > 0;

/** The nodes and edges the session holds for one document. */
async function readExisting(t: Target, doc: string, handNames: HandNames = {}): Promise<Existing> {
  const found: Existing = { nodes: new Map(), edges: new Map() };
  for (const label of NODE_KINDS) {
    const hand = handNames[label] ?? [];
    const columns = [...NODE_PROPS[label].map((p, i) => `n.${p} AS p${i}`), ...hand.map((p, i) => `n.${p} AS h${i}`)].join(", ");
    const rows = await read(t, `MATCH (n:${label}) WHERE n.src = ${quote(doc)} RETURN n.key AS k, n.gen AS g, n.stale AS s, ${columns} LIMIT 500`);
    for (const r of rows) {
      const key = text(r["k"]);
      const props = Object.fromEntries(NODE_PROPS[label].map((p, i) => [p, text(r[`p${i}`])]));
      const added = Object.fromEntries(hand.map((p, i) => [p, text(r[`h${i}`])]).filter(([, v]) => v !== ""));
      const id = nodeId(label, key);
      found.nodes.set(id, [...(found.nodes.get(id) ?? []), { label, key, gen: text(r["g"]), stale: text(r["s"]) === "true", props, hand: added }]);
    }
  }
  for (const type of EDGE_KINDS) {
    const [a, b] = ENDS[type];
    const rows = await read(
      t,
      `MATCH (a:${a})-[r:${type}]->(b:${b}) WHERE r.srcDoc = ${quote(doc)} RETURN a.key AS f, b.key AS t, r.ek AS e, r.gen AS g, r.stale AS s LIMIT 500`,
    );
    for (const r of rows) {
      const e: OldEdge = { type, from: text(r["f"]), to: text(r["t"]), ek: text(r["e"]), gen: text(r["g"]), stale: text(r["s"]) === "true" };
      const id = edgeId(type, e.from, e.to);
      found.edges.set(id, [...(found.edges.get(id) ?? []), e]);
    }
  }
  return found;
}

const edgeWhere = (e: OldEdge, doc: string): string => `MATCH ()-[r:${e.type}]->() WHERE r.ek = ${quote(e.ek)} AND r.srcDoc = ${quote(doc)}`;

/** A value that is now empty is written as one space: MemNet keeps the old value on an empty SET. */
function nodeValues(n: GraphNode, old: OldNode | undefined): { values: Record<string, string>; changed: boolean } {
  const values: Record<string, string> = {};
  let changed = old?.stale === true;
  for (const [k, v] of Object.entries(n.props)) {
    const next = held(v);
    const before = old?.props[k] ?? "";
    const stillEmpty = next === "" && before.trim() === "";
    values[k] = next === "" && before !== "" ? " " : v;
    if (before !== next && !stillEmpty) changed = true;
  }
  return { values, changed };
}

function assertFits(rows: number, cap: number): void {
  if (rows > cap) {
    throw new Refusal("graphExceedsCap", `the graph needs ${rows} rows and the MemNet session holds at most ${cap}; nothing was written`);
  }
}

/** The names of the properties added by hand to this document's segments and labels. */
async function readHandNames(t: Target, doc: string, old: Existing): Promise<HandNames> {
  const names: HandNames = {};
  for (const label of EDITABLE) {
    const keys = allNodes(old).filter((n) => n.label === label).map((n) => n.key);
    if (keys.length === 0) continue;
    const listed = await propertyNames(t, label, doc);
    // A node that was not listed could hold hand edits nobody has seen: write nothing.
    if (keys.some((k) => !listed.keys.has(k))) {
      throw new Refusal("memnetUnavailable", `memnet serve did not list every ${label} of the document; nothing was written`);
    }
    names[label] = [...listed.names].filter((p) => !OWN_PROPS.has(p) && !NODE_PROPS[label].includes(p) && /^[A-Za-z_]\w*$/.test(p));
  }
  return names;
}

/** SD-R05 reportStaleHandEdits: the kind, the key and the names, never the values. */
const detached = (n: OldNode): string => `hand edits detached: ${n.label} ${n.key} (${Object.keys(n.hand).sort().join(", ")})`;

interface Retirement {
  node: OldNode;
  to: string;
  /** The statement that renames exactly this node. */
  line: string;
}

/**
 * SD-R05 retireAmbiguousNodes. The stored segments and labels whose hand edits cannot be given to a new node, each
 * with a new key <doc>/retired/<generation>/<m>. Nodes that share a key are told apart by their properties.
 */
function retirements(old: Existing, graph: Graph, doc: string, gen: string): Retirement[] {
  const inGraph = new Map<string, number>();
  for (const n of graph.nodes) inGraph.set(nodeId(n.label, n.key), (inGraph.get(nodeId(n.label, n.key)) ?? 0) + 1);
  const taken = new Set(allNodes(old).map((n) => n.key));
  // MemNet takes the last "})" as the end of a pattern and cuts a MATCH at these words even inside a string, so a
  // value holding either cannot be part of a pattern.
  const matchable = (v: string): boolean => v !== "" && held(v) === v && !/ (create|set|detach|delete) /i.test(v);
  const values = (n: OldNode): Record<string, string> =>
    Object.fromEntries(Object.entries({ gen: n.gen, ...n.props, ...n.hand }).filter(([, v]) => matchable(v)));
  const out: Retirement[] = [];
  let m = 0;

  for (const [id, sharing] of old.nodes) {
    const { label, key } = sharing[0]!;
    if (!EDITABLE.includes(label) || isRetiredKey(doc, key)) continue;
    if (!hasTiebreak(doc, key) && sharing.length === 1 && (inGraph.get(id) ?? 0) <= 1) continue;
    // The most detailed first, so a node whose properties are a part of another's is unique once that one is renamed.
    const marked = sharing.filter(hasHandEdits).sort((a, b) => Object.keys(values(b)).length - Object.keys(values(a)).length);
    let remaining = sharing;
    for (const node of marked) {
      const by = sharing.length > 1 ? Object.entries(values(node)) : [];
      if (remaining.filter((other) => by.every(([k, v]) => values(other)[k] === v)).length > 1) {
        throw new Refusal("memnetUnavailable", `two ${label} nodes with the key ${key} cannot be told apart; nothing was written`);
      }
      remaining = remaining.filter((other) => other !== node);
      let to: string;
      do to = `${doc}/retired/${gen}/${++m}`;
      while (taken.has(to));
      const match = [`key:${quote(key)}`, ...by.map(([k, v]) => `${k}:${quote(v)}`)].join(", ");
      out.push({ node, to, line: `MATCH (n:${label} {${match}}) SET n.key = ${quote(to)}, n.stale = 'true'` });
    }
  }
  return out;
}

/** What the session will hold once these nodes are renamed, to size the write before it starts. */
function renamed(old: Existing, retired: readonly Retirement[]): Existing {
  const to = new Map(retired.map((r) => [r.node, r.to]));
  const out: Existing = { nodes: new Map(), edges: new Map() };
  const moved = new Map<string, string>(); // an id that no node keeps, and the key its edges go with
  for (const [id, sharing] of old.nodes) {
    for (const n of sharing) {
      const key = to.get(n);
      const next = key === undefined ? n : { ...n, key, stale: true };
      const nextId = nodeId(next.label, next.key);
      out.nodes.set(nextId, [...(out.nodes.get(nextId) ?? []), next]);
    }
    if (sharing.every((n) => to.has(n))) moved.set(id, to.get(sharing[0]!)!);
  }
  for (const e of [...old.edges.values()].flat()) {
    const [a, b] = ENDS[e.type];
    const next = { ...e, from: moved.get(nodeId(a, e.from)) ?? e.from, to: moved.get(nodeId(b, e.to)) ?? e.to };
    const id = edgeId(next.type, next.from, next.to);
    out.edges.set(id, [...(out.edges.get(id) ?? []), next]);
  }
  return out;
}

/** The difference between what the session holds and the new graph. */
function difference(old: Existing, graph: Graph, same: boolean, retired: ReadonlySet<string>) {
  const nodeIds = new Set(graph.nodes.map((n) => nodeId(n.label, n.key)));
  const edgeIds = new Set(graph.edges.map((e) => edgeId(e.type, e.from.key, e.to.key)));
  // Only what an import wrote (it has a generation), or what is retired now, can become stale or be pruned.
  const goneNodes = allNodes(old).filter((n) => !nodeIds.has(nodeId(n.label, n.key)) && (n.gen !== "" || retired.has(n.key)) && (!same || n.stale));
  const goneEdges = [...old.edges]
    .filter(([id]) => !edgeIds.has(id))
    .flatMap(([, list]) => list)
    .filter((e) => e.gen !== "" && (!same || e.stale));
  return {
    goneNodes,
    goneEdges,
    gone: goneNodes.length + goneEdges.length,
    newNodes: graph.nodes.filter((n) => !old.nodes.has(nodeId(n.label, n.key))),
    newEdges: graph.edges.filter((e) => !old.edges.has(edgeId(e.type, e.from.key, e.to.key))),
  };
}

/**
 * Writes one document's graph. Nodes are MERGEd, only missing edges are created, items the new file no longer has
 * are flagged stale=true, and with prune they are deleted instead. The same file again writes nothing, except that
 * prune still removes what an earlier import flagged. Segments and labels stored under the former keys by file
 * position are converted even when the file is the same.
 */
export async function writeGraph(t: Target, graph: Graph, doc: string, sourceSha256: string, prune: boolean, sessionRows: number): Promise<Written> {
  assertLoopback(t.host);
  assertFits(graph.nodes.length + graph.edges.length, t.rowCap);
  await probeSchema(t);
  let old = await readExisting(t, doc);

  const oldDoc = old.nodes.get(nodeId("SchDoc", doc))?.[0];
  const positional = allNodes(old).some(
    (n) => !n.stale && n.gen !== "" && (n.label === "SchSeg" || n.label === "SchLabel") && isPositionalKey(doc, n.label, n.key),
  );
  const same = oldDoc?.props["sourceSha256"] === sourceSha256 && !positional;
  const total = graph.nodes.length + graph.edges.length;

  const before = difference(old, graph, same, new Set());
  if (same && (!prune || before.gone === 0)) {
    return { noop: true, created: 0, updated: 0, unchanged: total, stale: before.gone, pruned: 0, warnings: [] };
  }

  const handNames = await readHandNames(t, doc, old);
  old = await readExisting(t, doc, handNames);
  const gen = String((Number(oldDoc?.gen) || 0) + 1);
  // The same file is only pruned: nothing is merged, so nothing is retired.
  const retired = same ? [] : retirements(old, graph, doc, gen);
  const retiredKeys = new Set(retired.map((r) => r.to));
  const planned = difference(renamed(old, retired), graph, same, retiredKeys);
  // Rows the session already holds (this document and any other) plus what this write adds.
  assertFits(sessionRows + planned.newNodes.length + planned.newEdges.length - (prune ? planned.gone : 0), t.rowCap);

  const warnings = retired.filter((r) => prune || !r.node.stale).map((r) => detached(r.node));

  // Forget the finished sha first, so a write that stops half way is not taken for a finished one.
  if (!same && oldDoc?.props["sourceSha256"]?.trim()) {
    await mutate(t, [mergeNodeLine({ label: "SchDoc", key: doc, props: {} }, { sourceSha256: " " })]);
  }
  if (retired.length > 0) {
    // One request each: MemNet matches every line of a request against what was there before it, and the pattern of a
    // duplicate is only unique once the one before it is renamed.
    for (const r of retired) await mutate(t, [r.line]);
    old = await readExisting(t, doc, handNames);
  }

  const { goneNodes, goneEdges, gone, newNodes, newEdges } = difference(old, graph, same, retiredKeys);
  for (const n of goneNodes) {
    if (!retiredKeys.has(n.key) && hasHandEdits(n) && (prune || !n.stale)) warnings.push(detached(n));
  }
  const pruned = prune ? gone : 0;
  const eks = new Map<string, number>();
  for (const e of [...old.edges.values()].flat()) eks.set(e.ek, (eks.get(e.ek) ?? 0) + 1);
  // A relationship SET or DELETE needs exactly one match.
  const single = (e: OldEdge): boolean => e.ek !== "" && eks.get(e.ek) === 1;

  if (prune) {
    // Duplicated edges go only with their node's DETACH DELETE.
    await mutate(t, goneEdges.filter(single).map((e) => `${edgeWhere(e, doc)} DELETE r`));
    await mutate(t, goneNodes.map((n) => `MATCH ${pattern("n", n)} DETACH DELETE n`));
  }
  if (same) return { noop: false, created: 0, updated: 0, unchanged: total, stale: 0, pruned, warnings };

  const stamp = { src: doc, gen, stale: "false" };
  let updated = 0;
  let unchanged = 0;

  const nodeLines = graph.nodes.map((n) => {
    const stored = old.nodes.get(nodeId(n.label, n.key))?.[0];
    const { values, changed } = nodeValues(n, stored);
    if (stored && changed) updated++;
    else if (stored) unchanged++;
    return mergeNodeLine(n, { ...values, ...stamp });
  });
  const flagNodes = prune ? [] : goneNodes.filter((n) => !n.stale).map((n) => mergeNodeLine({ ...n, props: {} }, { stale: "true" }));
  await mutate(t, [...nodeLines, ...flagNodes]);

  const edgeLines = graph.edges.flatMap((e) => {
    const stored = old.edges.get(edgeId(e.type, e.from.key, e.to.key));
    if (!stored) {
      // An edge of a retired node still holds the handle made from the old key; a new edge must not share it.
      let ek = edgeKey(e);
      for (let salt = 0; eks.has(ek); salt++) ek = edgeKey(e, `\u0000${gen}/${salt}`);
      return [createEdgeLine(e, doc, gen, ek)];
    }
    if (stored.some((b) => b.stale)) updated++;
    else unchanged++;
    const addressable = stored.find((b) => b.ek !== "");
    return addressable ? [`${edgeWhere(addressable, doc)} SET r.gen = ${quote(gen)}, r.stale = 'false'`] : [];
  });
  const flagEdges = prune ? [] : goneEdges.filter((e) => !e.stale && single(e)).map((e) => `${edgeWhere(e, doc)} SET r.stale = 'true'`);
  await mutate(t, [...edgeLines, ...flagEdges]);

  // Last: the sha marks a finished import.
  await mutate(t, [mergeNodeLine({ label: "SchDoc", key: doc, props: {} }, { sourceSha256 })]);
  return { noop: false, created: newNodes.length + newEdges.length, updated, unchanged, stale: prune ? 0 : gone, pruned, warnings };
}
