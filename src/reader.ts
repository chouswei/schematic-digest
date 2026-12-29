import { extname } from "node:path";
import { Refusal } from "./errors.js";
import type { Graph } from "./graph.js";
import { eagleReader } from "./readers/eagle.js";

/** SD-R12, SchematicFormat in interfaces-schematic-digest.sysml. */
export const SCHEMATIC_FORMATS = ["eagle", "kicad", "easyeda", "edif", "spice", "altium", "orcad"] as const;
export type SchematicFormat = (typeof SCHEMATIC_FORMATS)[number];

export interface Schematic {
  graph: Graph;
  warnings: string[];
  eagleVersion: string;
}

/** The FormatReader port: one schematic format in, one circuit graph out. */
export interface FormatReader {
  format: SchematicFormat;
  read(source: string, doc: string, docName: string): Schematic;
}

/** v1 has the Eagle / Fusion reader only. */
const READERS: readonly FormatReader[] = [eagleReader];

const BY_EXTENSION: Record<string, SchematicFormat> = {
  ".kicad_sch": "kicad",
  ".edf": "edif",
  ".edif": "edif",
  ".edn": "edif",
  ".cir": "spice",
  ".sp": "spice",
  ".spice": "spice",
  ".net": "spice",
  ".schdoc": "altium",
  ".dsn": "orcad",
  ".opj": "orcad",
};

/** Recognizes another format by its first characters or file extension; anything else goes to the Eagle reader. */
export function detectFormat(file: string, source: string): SchematicFormat {
  const head = source.slice(0, 256).replace(/^\uFEFF/, "").trimStart();
  if (head.startsWith("<")) return "eagle";
  if (head.startsWith("(kicad_sch") || head.startsWith("EESchema")) return "kicad";
  if (/^\(edif\b/i.test(head)) return "edif";
  const ext = extname(file).toLowerCase();
  if (ext === ".json" && head.startsWith("{")) return "easyeda";
  return BY_EXTENSION[ext] ?? "eagle";
}

/** The reader for a format; refuses unsupportedFormat when there is none. */
export function readerFor(format: string): FormatReader {
  const reader = READERS.find((r) => r.format === format);
  if (!reader) throw new Refusal("unsupportedFormat", "only Eagle 6+ / Fusion .sch XML schematics are read; nothing was written");
  return reader;
}
