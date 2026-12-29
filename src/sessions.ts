import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writePrivate } from "./private-file.js";

/**
 * SD-R11. The local state file that maps each document key to the MemNet session opened for it, mode 0600 in the
 * schematic-digest home. The ids are never printed or returned.
 */
export const SESSION_MAP_FILE = "schematic-sessions.json";

async function load(home: string): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse(await readFile(join(home, SESSION_MAP_FILE), "utf8")) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {}; // no file, or not readable as one: a new session is opened and stored
  }
}

export async function storedSession(home: string, doc: string): Promise<string | undefined> {
  const map = await load(home);
  const v = Object.hasOwn(map, doc) ? map[doc] : undefined;
  return typeof v === "string" ? v : undefined;
}

export async function storeSession(home: string, doc: string, session: string): Promise<void> {
  const map = { ...(await load(home)), [doc]: session };
  await writePrivate(home, SESSION_MAP_FILE, JSON.stringify(map, null, 2) + "\n");
}
