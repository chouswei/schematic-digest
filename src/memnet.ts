import { createHash } from "node:crypto";
import { connect } from "node:net";
import { Refusal } from "./errors.js";
import { NODE_KINDS, NODE_PROPS, type GraphEdge, type GraphNode, type Ref } from "./graph.js";

/**
 * SD-R03, SD-R09. The local memnet serve client and the statements that create the graph. It connects to loopback only, sends the
 * length-prefixed JSON command envelope with no credential. It opens its own
 * sessions and opts a session into raised rows; it never closes one.
 * No error message carries the session id or the server's own error text, only its error code.
 */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1"]);
export const BATCH_LINES = 1000;
const BATCH_BYTES = 1_000_000;
const MAX_REPLY = 8 * 1024 * 1024;

export interface Reply {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface Target {
  host: string;
  port: number;
  session: string;
  /** The row cap in force on the session, as read from it (SD-R09). */
  rowCap: number;
  timeoutMs?: number;
}

export type Serve = Pick<Target, "host" | "port" | "timeoutMs">;

/** Minutes a session this package opens stays alive after its last use. */
const SESSION_TTL_MINUTES = 1440;

/** The SCHEMA map lines a session needs for the eight circuit labels (the edge row is built into MemNet). */
export function schemaMapLines(): string[] {
  return NODE_KINDS.map((k) => `SCHEMA ${k} ; fields=${["key", ...NODE_PROPS[k], "src", "gen", "stale", "recycle"].join(" ")}`);
}

function unavailable(why: string): Refusal {
  return new Refusal("memnetUnavailable", `memnet serve on the loopback port ${why}`);
}

export function assertLoopback(host: string): void {
  if (!LOOPBACK_HOSTS.has(host)) throw new Refusal("nonLoopbackHost", "memnet serve is only used on 127.0.0.1 or ::1");
}

function roundTrip(t: Serve, payload: unknown): Promise<Reply> {
  assertLoopback(t.host);
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return new Promise((resolve, reject) => {
    const socket = connect({ host: t.host, port: t.port });
    const chunks: Buffer[] = [];
    let got = 0;
    let want = -1;
    const fail = (why: string): void => {
      socket.destroy();
      reject(unavailable(why));
    };
    socket.setTimeout(t.timeoutMs ?? 60_000, () => fail("did not answer in time"));
    socket.on("error", () => fail("is not reachable"));
    socket.on("close", () => fail("closed the connection early"));
    socket.on("connect", () => socket.write(Buffer.concat([head, body])));
    socket.on("data", (d: Buffer) => {
      chunks.push(d);
      got += d.length;
      if (want < 0 && got >= 4) want = Buffer.concat(chunks).readUInt32BE(0);
      if (want > MAX_REPLY) return fail("sent an over-large reply");
      if (want < 0 || got < 4 + want) return;
      try {
        const r = JSON.parse(Buffer.concat(chunks).subarray(4, 4 + want).toString("utf8")) as Record<string, unknown>;
        resolve({ exitCode: Number(r["exit_code"]), stdout: String(r["stdout"] ?? ""), stderr: String(r["stderr"] ?? "") });
        socket.destroy();
      } catch {
        fail("sent a reply that is not JSON");
      }
    });
  });
}

const errorCode = (r: Reply): string | undefined => /@ERR:\s*([a-z_]{1,48})\b/.exec(r.stderr)?.[1];
const failed = (r: Reply): boolean => r.exitCode !== 0 || /\bfail=[1-9]/.test(r.stderr);

/** Throws the refusal for a failed command; only the MemNet error code is repeated. */
function check(r: Reply): void {
  if (!failed(r)) return;
  const code = errorCode(r);
  if (code === "unknown_tag") {
    throw new Refusal("schemaMissing", `the MemNet session lacks a circuit label; open it with these SCHEMA map lines:\n${schemaMapLines().join("\n")}`);
  }
  throw unavailable(`refused the request (${code ?? "no error code"})`);
}

function batches(lines: string[]): string[][] {
  const out: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    const n = Buffer.byteLength(line) + 1;
    if (batch.length >= BATCH_LINES || (batch.length > 0 && bytes + n > BATCH_BYTES)) {
      out.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(line);
    bytes += n;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}

export type Row = Record<string, unknown>;

/** Every row of one bounded read, following the cursor. An edge type the session has never seen gives no rows. */
export async function read(t: Target, query: string): Promise<Row[]> {
  const rows: Row[] = [];
  let page = ["--paged"];
  for (;;) {
    const r = await roundTrip(t, { args: ["query", "gql-read", "--query", query, "--session", t.session, ...page], stdin: "" });
    if (r.exitCode !== 0 && /@ERR:\s*unknown_relation\b/.test(r.stderr)) return rows;
    check(r);
    let cursor = "-";
    for (const line of r.stdout.split("\n")) {
      if (line.startsWith("@ROW: ")) {
        try {
          rows.push(JSON.parse(line.slice(line.indexOf("|") + 1)) as Row);
        } catch {
          throw unavailable("sent a row that is not JSON");
        }
      } else if (line.startsWith("@STAT: read_cursor|")) {
        cursor = line.split("|")[1] ?? "-";
      }
    }
    if (cursor === "-") return rows;
    if (rows.length > t.rowCap) throw unavailable("returned more rows than a session holds");
    page = ["--cursor", cursor];
  }
}

const UNESCAPED: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

/** The names in one shaped node line, "(:Label {a: 'x', b: 2})", and the value of its key. */
function shapedNode(line: string): { label: string; names: string[]; key: string | undefined } | undefined {
  const m = /^\(:(\w+) \{(.*)\}\)$/.exec(line);
  if (!m) return undefined;
  // A comma separates properties only outside strings, lists and maps.
  const tokens = m[2]!.match(/'(?:\\.|[^'\\])*'|[[\]{},]|[^'[\]{},]+/g) ?? [];
  const items = [""];
  let depth = 0;
  for (const token of tokens) {
    if (token === "[" || token === "{") depth++;
    else if (token === "]" || token === "}") depth--;
    if (token === "," && depth === 0) items.push("");
    else items[items.length - 1] += token;
  }
  let key: string | undefined;
  const names = items.map((item) => {
    const colon = item.indexOf(":");
    const name = item.slice(0, colon).trim();
    if (name === "key") {
      const value = item.slice(colon + 1).trim();
      key = value.startsWith("'") ? value.slice(1, -1).replace(/\\(.)/g, (_m, c: string) => UNESCAPED[c] ?? c) : value;
    }
    return name;
  });
  return { label: m[1]!, names, key };
}

/**
 * SD-R05. Every property name on this document's nodes of one label, and the keys of the nodes they were read from.
 * A bounded read returns only the properties it names, so the names added by hand come from the pin map, which lists
 * whole nodes.
 */
export async function propertyNames(t: Target, label: string, doc: string): Promise<{ names: Set<string>; keys: Set<string> }> {
  const found = { names: new Set<string>(), keys: new Set<string>() };
  const args = ["query", "pin-map", "--kind", label, "--locator", `src=${doc}`, "--depth", "0", "--max-rows", "500", "--session", t.session];
  let page = ["--paged"];
  for (let pages = 0; pages <= t.rowCap; pages++) {
    const r = await roundTrip(t, { args: [...args, ...page], stdin: "" });
    check(r);
    let cursor = "-";
    for (const line of r.stdout.split("\n")) {
      if (line.startsWith("@STAT: pin_map_cursor|")) cursor = line.split("|")[1] ?? "-";
      const node = shapedNode(line);
      if (node?.label.toLowerCase() !== label.toLowerCase()) continue;
      for (const name of node.names) found.names.add(name);
      if (node.key !== undefined) found.keys.add(node.key);
    }
    if (cursor === "-") return found;
    page = ["--cursor", cursor];
  }
  throw unavailable("did not finish listing the nodes");
}

/** Sends GQL mutate lines, at most BATCH_LINES in one request. */
export async function mutate(t: Target, lines: string[], dryRun = false): Promise<void> {
  for (const batch of batches(lines)) {
    const args = ["mutate", "--stdin", "--allow-new-relation", "--session", t.session, ...(dryRun ? ["--dry-run"] : [])];
    check(await roundTrip(t, { args, stdin: batch.join("\n") + "\n" }));
  }
}

/** One single-quoted GQL string. Line breaks are escaped and other control characters dropped. */
export function quote(v: string): string {
  const s = v
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "");
  return `'${s}'`;
}

/**
 * The string MemNet ends up holding for a SET value. It finds the end of a MERGE pattern at the last "})", so a
 * value must not hold one, and control characters other than line breaks and tabs are dropped.
 */
export const held = (v: string): string =>
  v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, "").replace(/\}(?=\s*\))/g, "]");

export const pattern = (name: string, r: Ref): string => `(${name}:${r.label} {key:${quote(r.key)}})`;

export function mergeNodeLine(n: GraphNode, props: Record<string, string>): string {
  const set = Object.entries(props).map(([k, v]) => `n.${k} = ${quote(held(v))}`);
  return `MERGE ${pattern("n", n)} SET ${set.join(", ")}`;
}

/** A stable handle for one edge: MemNet addresses relationships by their properties. */
export function edgeKey(e: GraphEdge, salt = ""): string {
  return createHash("sha256").update(`${e.type}\u0000${e.from.key}\u0000${e.to.key}${salt}`).digest("hex").slice(0, 32);
}

/**
 * SD-R05 provenance. MemNet reserves the edge field "src" for the edge's own start node, so an edge carries the
 * document key as "srcDoc"; nodes carry it as "src".
 */
export function createEdgeLine(e: GraphEdge, doc: string, gen: string, ek = edgeKey(e)): string {
  const props = `srcDoc:${quote(doc)}, ek:${quote(ek)}, gen:${quote(gen)}, stale:'false'`;
  return `MATCH ${pattern("a", e.from)}, ${pattern("b", e.to)} CREATE (a)-[:${e.type} {${props}}]->(b)`;
}

/** Refuses, writing nothing, unless the session knows all eight labels. A dry-run mutate stores nothing. */
export async function probeSchema(t: Target): Promise<void> {
  await mutate(t, NODE_KINDS.map((k) => `CREATE (n:${k} {key:'probe'})`), true);
}

/** Opens a session with the circuit SCHEMA map (SD-R09, SD-R11). The id goes to the caller only and is never printed. */
export async function openSession(s: Serve): Promise<string> {
  const map = schemaMapLines().flatMap((line) => ["--map", line]);
  const r = await roundTrip(s, { args: ["session", "open", ...map, "--ttl", String(SESSION_TTL_MINUTES)], stdin: "" });
  const id = /^@SESSION: ([^|\s]+)\|/m.exec(r.stdout)?.[1];
  if (failed(r) || !id) throw new Refusal("sessionRequired", `no MemNet session could be opened (${errorCode(r) ?? "no session id"}); nothing was written`);
  return id;
}

export interface Limits {
  rowCap: number;
  rows: number;
}

/**
 * SD-R09. Opts the session into raised rows and reads the row cap in force and the rows in use. A serve with no raised
 * ceiling keeps its default cap. null when the serve no longer has the session.
 */
export async function raiseRows(s: Serve, session: string): Promise<Limits | null> {
  const ask = (args: string[]) => roundTrip(s, { args: ["session", ...args, "--session", session], stdin: "" });
  let r = await ask(["set-limits", "--raise-rows"]);
  if (failed(r) && errorCode(r) === "limit_out_of_range") r = await ask(["limits"]);
  if (failed(r) && ["session_not_found", "session_expired"].includes(errorCode(r) ?? "")) return null;
  check(r);
  const cap = /^@STAT: max_rows\|(\d+)\|/m.exec(r.stdout)?.[1];
  const rows = /^@STAT: rows\|(\d+)\|/m.exec(r.stdout)?.[1];
  if (cap === undefined || rows === undefined) throw unavailable("did not report the session's row cap");
  return { rowCap: Number(cap), rows: Number(rows) };
}
