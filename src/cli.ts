import { digestSchematic } from "./digest.js";
import { errorBody, Refusal } from "./errors.js";
import { configHome } from "./home.js";
import { memnetDown, memnetStatus, memnetUp } from "./own-serve.js";

/**
 * SD-R01, SD-R10. The CLI, a thin layer over the library. Results are compact JSON on stdout.
 * Exit codes: 0 ok, 1 refused or failed, 2 usage.
 */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  env?: NodeJS.ProcessEnv;
}

export const USAGE = `schematic-digest digest <file> --doc D [--session S] [--dry-run | --write] [--prune] [--port N]
    Eagle 6+ / Fusion .sch into a MemNet circuit graph. The default is a dry run; --write goes to the serve started by "memnet up".
schematic-digest memnet up [--port N] [--memnet path] | memnet down | memnet status
    its own local memnet serve on 127.0.0.1 (needs memnet 0.23.x)
schematic-digest mcp
    optional MCP server over stdio with the tool schematic_digest
schematic-digest help | --help | -h`;

const BOOL_FLAGS = new Set(["dry-run", "write", "prune"]);

/** The flags each command takes. */
const FLAGS: Record<string, readonly string[]> = {
  digest: ["doc", "session", "dry-run", "write", "prune", "port"],
  up: ["port", "memnet"],
  down: ["port"],
  status: ["port"],
  mcp: [],
};

function parse(argv: string[]): { pos: string[]; flags: Map<string, string | true> } {
  const pos: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) {
      pos.push(a);
      continue;
    }
    const k = a.slice(2);
    if (BOOL_FLAGS.has(k)) flags.set(k, true);
    else {
      const v = argv[++i];
      // SD-R11: in --name=value the value may be a session id, so only the name is repeated.
      if (v === undefined) throw new Refusal("usage", `--${k.split("=")[0]} needs a value`);
      flags.set(k, v);
    }
  }
  return { pos, flags };
}

function wantsHelp(argv: string[]): boolean {
  if (argv[0] === "help") return true;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") return true;
    if (a.startsWith("--") && !BOOL_FLAGS.has(a.slice(2))) i++; // skip the flag's value
  }
  return false;
}

function portOf(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Refusal("usage", "port must be 1 to 65535");
  return n;
}

export async function main(argv: string[], io: Io): Promise<number> {
  const env = io.env ?? process.env;
  const secrets: string[] = [];
  const print = (v: unknown): void => io.out(JSON.stringify(v));
  try {
    if (wantsHelp(argv)) {
      io.out(USAGE);
      return 0;
    }
    const { pos, flags } = parse(argv);
    const flag = (k: string): string | undefined => {
      const v = flags.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const session = flag("session");
    if (session) secrets.push(session); // SD-R03: the session id is never echoed
    const [a, b] = pos;
    if (!a) {
      io.err(USAGE);
      return 2;
    }
    const command = a === "memnet" ? b : a;
    const allowed = command !== undefined && Object.hasOwn(FLAGS, command) ? FLAGS[command]! : undefined;
    if (!allowed || [...flags.keys()].some((k) => !allowed.includes(k))) throw new Refusal("usage", USAGE);
    const port = portOf(flag("port"));

    if (a === "digest") {
      const [, file, extra] = pos;
      const doc = flag("doc");
      if (!file || extra !== undefined || !doc) throw new Refusal("usage", USAGE);
      if (flags.has("write") && flags.has("dry-run")) throw new Refusal("usage", "give --dry-run or --write, not both");
      print(
        await digestSchematic(
          {
            file,
            doc,
            dryRun: !flags.has("write"),
            prune: flags.has("prune"),
            ...(session !== undefined ? { session } : {}),
            ...(port !== undefined ? { port } : {}),
          },
          { env },
        ),
      );
      return 0;
    }
    if (a === "memnet" && pos.length === 2) {
      const home = configHome(env);
      const memnet = flag("memnet");
      if (b === "up") print(await memnetUp(home, { env, ...(port !== undefined ? { port } : {}), ...(memnet !== undefined ? { memnet } : {}) }));
      else if (b === "down") print(await memnetDown(home, port));
      else print(await memnetStatus(home, port));
      return 0;
    }
    if (a === "mcp" && pos.length === 1) {
      const { serveStdio } = await import("./mcp.js");
      await serveStdio({ env });
      return 0; // the transport keeps the process alive until stdin closes
    }
    throw new Refusal("usage", USAGE);
  } catch (e) {
    const body = errorBody(e, secrets);
    io.out(JSON.stringify(body));
    return body.code === "usage" ? 2 : 1;
  }
}
