import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const HOME_ENV = "SCHEMATIC_DIGEST_CONFIG_DIR";

/** SD-R10, SD-R11. The schematic-digest home: the serve data and the session state file. */
export function configHome(env: NodeJS.ProcessEnv = process.env): string {
  const set = env[HOME_ENV];
  return set ? resolve(set) : join(homedir(), ".config", "schematic-digest");
}
