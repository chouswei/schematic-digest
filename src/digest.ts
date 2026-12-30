import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { Refusal } from "./errors.js";
import { EDGE_KINDS, NODE_KINDS, type Graph } from "./graph.js";
import { configHome } from "./home.js";
import { assertLoopback, openSession, raiseRows, type Limits, type Serve } from "./memnet.js";
import { locked, ownServe } from "./own-serve.js";
import { detectFormat, readerFor } from "./reader.js";
import { writeGraph, type WriteCounts, type Written } from "./reimport.js";
import { storedSession, storeSession } from "./sessions.js";

/** SD-R01. The one operation behind the library API, the CLI command and the schematic_digest tool. */
export const MAX_SCH_BYTES = 16 * 1024 * 1024;
export const DOC_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

/** SchematicDigestInput. `doc` is the document key; `port` names the local serve port. */
export interface DigestInput {
  file: string;
  doc: string;
  session?: string;
  dryRun?: boolean;
  prune?: boolean;
  port?: number;
  format?: string;
}

/** SchematicDigestResult. rowCap is present when something could be written (dryRun false). */
export interface DigestResult extends WriteCounts {
  dryRun: boolean;
  sourceSha256: string;
  nodeCounts: string[];
  edgeCounts: string[];
  warnings: string[];
  rowCap?: number;
}

export interface DigestOptions {
  env?: NodeJS.ProcessEnv;
  /** Not a caller input: it exists so the loopback rule can be tested. */
  host?: string;
}

async function readSchematicFile(file: string): Promise<{ text: string; sha256: string }> {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new Refusal("usage", "the schematic file cannot be read");
  if (info.size > MAX_SCH_BYTES) throw new Refusal("notXml", `the schematic file is larger than ${MAX_SCH_BYTES} bytes`);
  const bytes = await readFile(file);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Refusal("notXml", "the schematic file is not UTF-8 XML");
  }
  return { text, sha256: createHash("sha256").update(bytes).digest("hex") };
}

const counts = (kinds: readonly string[], found: string[]): string[] => kinds.map((k) => `${k}=${found.filter((f) => f === k).length}`);

/**
 * SD-R09, SD-R11. The session to write into, with its raised limits: the given one, else the one stored for this
 * document, else a new one, which is stored before anything is written.
 */
async function sessionFor(home: string, serve: Serve, doc: string, given: string | undefined): Promise<Limits & { session: string }> {
  if (given !== undefined) {
    const limits = await raiseRows(serve, given);
    if (!limits) throw new Refusal("memnetUnavailable", "MemNet has no such session or it has expired; nothing was written");
    return { session: given, ...limits };
  }
  return locked(home, "sessions", async () => {
    const stored = await storedSession(home, doc);
    if (stored !== undefined && SESSION_RE.test(stored)) {
      const limits = await raiseRows(serve, stored);
      if (limits) return { session: stored, ...limits };
    }
    const session = await openSession(serve);
    await storeSession(home, doc, session);
    const limits = await raiseRows(serve, session);
    if (!limits) throw new Refusal("sessionRequired", "the MemNet session just opened is not there; nothing was written");
    return { session, ...limits };
  });
}

/** SD-R03, SD-R10. Writes go to the loopback serve this package started, and to no other. */
async function write(input: DigestInput, graph: Graph, sha256: string, o: DigestOptions): Promise<Written & { rowCap: number }> {
  const host = o.host ?? "127.0.0.1";
  assertLoopback(host);
  const home = configHome(o.env);
  const own = await ownServe(home);
  if (!own) throw new Refusal("memnetNotRunning", "no local memnet serve is running; start it with: schematic-digest memnet up");
  if (input.port !== undefined && input.port !== own.port) {
    throw new Refusal("memnetNotRunning", `the local memnet serve of schematic-digest is not on port ${input.port}; see: schematic-digest memnet status`);
  }
  const serve: Serve = { host, port: own.port };
  const { session, rowCap, rows } = await sessionFor(home, serve, input.doc, input.session);
  const written = await writeGraph({ ...serve, session, rowCap }, graph, input.doc, sha256, input.prune ?? false, rows);
  return { ...written, rowCap };
}

/** SD-R01, SD-R02. Reads one schematic file; with dryRun false also writes its circuit graph to MemNet. */
export async function digestSchematic(input: DigestInput, options: DigestOptions = {}): Promise<DigestResult> {
  const dryRun = input.dryRun ?? true;
  if (!DOC_RE.test(input.doc)) throw new Refusal("usage", "doc is 1 to 64 characters of A-Z a-z 0-9 _ . - and starts with a letter or digit");
  if (input.port !== undefined && (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)) {
    throw new Refusal("usage", "port must be 1 to 65535");
  }
  if (input.session !== undefined && !SESSION_RE.test(input.session)) throw new Refusal("usage", "session is not a valid MemNet session id");
  if (input.format !== undefined) readerFor(input.format);

  const { text, sha256 } = await readSchematicFile(input.file);
  const reader = readerFor(input.format ?? detectFormat(input.file, text));
  const sch = reader.read(text, input.doc, basename(input.file, extname(input.file)));

  const base = {
    dryRun,
    sourceSha256: sha256,
    nodeCounts: counts(NODE_KINDS, sch.graph.nodes.map((n) => n.label)),
    edgeCounts: counts(EDGE_KINDS, sch.graph.edges.map((e) => e.type)),
  };
  if (dryRun) return { ...base, warnings: sch.warnings, noop: false, created: 0, updated: 0, unchanged: 0, stale: 0, pruned: 0 };
  const { warnings, ...written } = await write(input, sch.graph, sha256, options);
  return { ...base, warnings: [...sch.warnings, ...warnings], ...written };
}
