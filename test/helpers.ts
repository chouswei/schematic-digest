import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { NODE_KINDS } from "../src/graph.js";
import { HOME_ENV } from "../src/home.js";
import { processStart } from "../src/own-serve.js";
import { fakeMemNet, type FakeMemNet } from "./fake-memnet.js";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE = join(HERE, "fixtures", "two-sheet.sch");

export const NODE_COUNTS = ["SchDoc=1", "SchSheet=2", "SchPart=6", "SchGate=8", "SchPin=15", "SchNet=5", "SchSeg=7", "SchLabel=4"];
export const EDGE_COUNTS = ["hasSheet=2", "sheetOf=8", "gateOf=8", "pinOf=15", "pinGate=15", "pinOnNet=12", "segOf=7", "segOnSheet=7", "segPin=12", "labelOf=4", "labelOnSheet=4"];
export const NODES = 48;
export const EDGES = 94;

export const refuses = (code: string) => (e: unknown) => (e as { code?: string }).code === code;
export const tmp = (): Promise<string> => mkdtemp(join(tmpdir(), "sd-"));
export const rowsOf = (fake: FakeMemNet): number => fake.nodes.length + fake.edges.length;

/** A throwaway home whose environment points the package at it. */
export async function home(): Promise<{ dir: string; env: NodeJS.ProcessEnv }> {
  const dir = await tmp();
  return { dir, env: { ...process.env, [HOME_ENV]: dir } };
}

/**
 * A fake serve recorded as the home's own serve. The pid is the test process, so these homes must never be given to
 * memnetDown.
 */
export async function ownFake(t: TestContext, labels: readonly string[] = NODE_KINDS) {
  const fake = await fakeMemNet([...labels]);
  t.after(() => fake.close());
  const h = await home();
  await mkdir(join(h.dir, "memnet"), { recursive: true });
  await writeFile(join(h.dir, "memnet", "serve.pid"), JSON.stringify({ pid: process.pid, port: fake.port, started: await processStart(process.pid) }));
  return { fake, ...h };
}

/** A made-up schematic of `parts` unconnected resistors: 10 rows each, plus 3 for the document and its sheet. */
export async function bigSchematic(parts: number): Promise<string> {
  const fixture = await readFile(FIXTURE, "utf8");
  const libraries = /<libraries>[\s\S]*<\/libraries>/.exec(fixture)![0];
  const names = Array.from({ length: parts }, (_, i) => `R${i + 1}`);
  const list = names.map((n) => `<part name="${n}" library="demo-passive" deviceset="RES" device="0603" value="1k"/>`).join("\n");
  const placed = names.map((n) => `<instance part="${n}" gate="G$1" x="0" y="0"/>`).join("\n");
  const file = join(await tmp(), "big.sch");
  await writeFile(
    file,
    `<?xml version="1.0"?><eagle version="9.7.0"><drawing><schematic>${libraries}<parts>${list}</parts><sheets><sheet><instances>${placed}</instances></sheet></sheets></schematic></drawing></eagle>`,
  );
  return file;
}

/** The fixture with R3 and its connections taken out and R1 given another value. */
export async function changedFixture(): Promise<string> {
  const before = await readFile(FIXTURE, "utf8");
  const after = before
    .replace(/<part name="R3"[^>]*\/>/, "")
    .replace(/<instance part="R3"[^>]*\/>/g, "")
    .replace(/<pinref part="R3"[^>]*\/>/g, "")
    .replace('value="1k"', 'value="1k5"');
  const file = join(await tmp(), "two-sheet.sch");
  await writeFile(file, after);
  return file;
}
