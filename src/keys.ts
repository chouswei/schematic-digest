import { createHash } from "node:crypto";

/**
 * SD-R04, SD-R05. The keys of net segments and labels. They come from what a segment connects, not from where it
 * stands in the file. A document key holds no "/", a net name may.
 */
export type PinRef = readonly [part: string, gate: string, pin: string];

export interface SegmentContent {
  net: string;
  sheet: number;
  /** The pin references that produce the segment's segPin edges, in any order, repeats allowed. */
  pins: readonly PinRef[];
}

/** UTF-8 byte order is Unicode code point order; the string comparison of JavaScript is not. */
const byCodePoint = (a: string, b: string): number => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
const byPin = (a: PinRef, b: PinRef): number => byCodePoint(a[0], b[0]) || byCodePoint(a[1], b[1]) || byCodePoint(a[2], b[2]);

/** The compact JSON array [net, pins] that is hashed: pins deduplicated and sorted. */
function content(s: SegmentContent): string {
  const unique = new Map(s.pins.map((p) => [JSON.stringify(p), p]));
  return JSON.stringify([s.net, [...unique.values()].sort(byPin)]);
}

function tally(values: readonly string[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return count;
}

/** 1, 2, 3 ... among equal values, in the order given. */
function ordinals(values: readonly string[]): number[] {
  const seen = new Map<string, number>();
  return values.map((v) => {
    const k = (seen.get(v) ?? 0) + 1;
    seen.set(v, k);
    return k;
  });
}

/** One key per segment of the document, in the order given (file order). */
export function segmentKeys(doc: string, segments: readonly SegmentContent[]): string[] {
  const contents = segments.map(content);
  const onSheet = segments.map((s, i) => `${s.sheet} ${contents[i]}`);
  const tied = tally(contents);
  const tiedOnSheet = tally(onSheet);
  const k = ordinals(onSheet);
  return segments.map((s, i) => {
    let key = `${doc}/cseg/${s.net}/${createHash("sha256").update(contents[i]!, "utf8").digest("hex")}`;
    if (tied.get(contents[i]!)! > 1) key += `/sheet-${s.sheet}`;
    if (tiedOnSheet.get(onSheet[i]!)! > 1) key += `/${k[i]}`;
    return key;
  });
}

/** One key per label of one segment, given each label's xref flag in file order. */
export function labelKeys(segmentKey: string, xrefs: readonly boolean[]): string[] {
  const values = xrefs.map(String);
  const count = tally(values);
  const k = ordinals(values);
  return values.map((v, i) => `${segmentKey}/clabel/${v}${count.get(v)! > 1 ? `/${k[i]}` : ""}`);
}

const after = (key: string, prefix: string): string | undefined => (key.startsWith(prefix) ? key.slice(prefix.length) : undefined);

/**
 * A sheet suffix or an ordinal in the key itself or, for a label, in the key of its segment (SD-R05
 * retireAmbiguousNodes). The suffixes are only looked for after the hash: a net name may hold "/".
 */
export function hasTiebreak(doc: string, key: string): boolean {
  const rest = after(key, `${doc}/cseg/`);
  if (rest === undefined) return false;
  return /\/[0-9a-f]{64}(\/sheet-\d+(\/\d+)?(\/clabel\/(true|false)(\/\d+)?)?|\/clabel\/(true|false)\/\d+)$/.test(rest);
}

/** <doc>/retired/<generation>/<m> */
export const isRetiredKey = (doc: string, key: string): boolean => /^\d+\/\d+$/.test(after(key, `${doc}/retired/`) ?? "");

/** The former keys by file position: <doc>/seg/<net>/<sheet>/<i> and <doc>/label/<net>/<sheet>/<i>/<j>. */
export function isPositionalKey(doc: string, label: "SchSeg" | "SchLabel", key: string): boolean {
  if (label === "SchSeg") return /\/\d+\/\d+$/.test(after(key, `${doc}/seg/`) ?? "");
  return /\/\d+\/\d+\/\d+$/.test(after(key, `${doc}/label/`) ?? "");
}
