/** RefusalCode in interfaces-schematic-digest.sysml. */
export const REFUSAL_CODES = [
  "usage", "notXml", "unsupportedFormat", "sessionRequired", "schemaMissing", "memnetUnavailable", "nonLoopbackHost",
  "graphExceedsCap", "memnetNotFound", "memnetNotRunning",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

/** A refusal: nothing was written. The CLI and MCP server render it as compact JSON {ok:false, code, message}. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
  ) {
    super(message);
    this.name = "Refusal";
  }
}

/** Compact JSON body for a refusal or failure; the given session ids are never repeated (SD-R03). */
export function errorBody(e: unknown, secrets: Iterable<string | undefined> = []): { ok: false; code: string; message: string } {
  let message = e instanceof Error ? e.message : "failed";
  for (const s of secrets) if (s && s.length >= 6) message = message.split(s).join("[redacted]");
  return { ok: false, code: e instanceof Refusal ? e.code : "error", message };
}
