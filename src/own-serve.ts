import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Refusal } from "./errors.js";
import { writePrivate } from "./private-file.js";

/**
 * SD-R10. schematic-digest's own local memnet serve: up, down and status. It listens on 127.0.0.1 only, keeps its data
 * and pid file under the schematic-digest home, and only ever signals the process this module started, matched by pid
 * and process start time. The engine is a memnet 0.23.x the user installed; it is not bundled.
 */
export const DEFAULT_PORT = 18765;
export const RAISED_ROW_CEILING = 20000;
export const ENGINE_VERSION = "0.23.x";
const HOST = "127.0.0.1";
const run = promisify(execFile);

/** MemNetStatusResult. It holds no session id. */
export interface MemNetStatus {
  running: boolean;
  servePort: number;
  pid?: number;
  rowCap?: number;
}

export interface PidFile {
  pid: number;
  port: number;
  /** When the process started, as the OS tells it; a reused pid does not match. */
  started: string;
}

const dataDir = (home: string): string => join(home, "memnet");
const pidPath = (home: string): string => join(dataDir(home), "serve.pid");

/** The start time of a live process, or null when there is none. */
export async function processStart(pid: number): Promise<string | null> {
  try {
    if (process.platform === "linux") {
      const raw = await readFile(`/proc/${pid}/stat`, "utf8");
      const f = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
      if (f[0] === "Z" || !f[19]) return null;
      const boot = await readFile("/proc/sys/kernel/random/boot_id", "utf8");
      return `${boot.trim()}:${f[19]}`;
    }
    const [cmd, args]: [string, string[]] =
      process.platform === "win32"
        ? ["powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`]]
        : ["ps", ["-o", "lstart=", "-p", String(pid)]];
    return (await run(cmd, args, { timeout: 15_000 })).stdout.trim() || null;
  } catch {
    return null;
  }
}

/** The serve schematic-digest started and that still runs, or null. */
export async function ownServe(home: string): Promise<PidFile | null> {
  let f: PidFile;
  try {
    f = JSON.parse(await readFile(pidPath(home), "utf8")) as PidFile;
  } catch {
    return null;
  }
  if (!Number.isInteger(f?.pid) || f.pid <= 1 || !Number.isInteger(f.port) || typeof f.started !== "string") return null;
  return (await processStart(f.pid)) === f.started ? f : null;
}

const running = (f: PidFile): MemNetStatus => ({ running: true, servePort: f.port, pid: f.pid, rowCap: RAISED_ROW_CEILING });

export async function memnetStatus(home: string, port = DEFAULT_PORT): Promise<MemNetStatus> {
  const f = await ownServe(home);
  return f ? running(f) : { running: false, servePort: port };
}

function accepting(port: number): Promise<boolean> {
  return new Promise((done) => {
    const s = connect({ host: HOST, port });
    const end = (ok: boolean): void => {
      s.destroy();
      done(ok);
    };
    s.setTimeout(1000, () => end(false));
    s.on("connect", () => end(true));
    s.on("error", () => end(false));
  });
}

const notFound = (why: string): Refusal => new Refusal("memnetNotFound", `${why}; schematic-digest needs memnet ${ENGINE_VERSION} on PATH, or give its path with --memnet`);

/** The configured path, else the first memnet on PATH (relative PATH entries are skipped). Refuses any other version. */
async function findEngine(configured: string | undefined, env: NodeJS.ProcessEnv): Promise<string> {
  const names = process.platform === "win32" ? ["memnet.exe"] : ["memnet"];
  const candidates =
    configured !== undefined
      ? [resolve(configured)]
      : (env.PATH ?? "").split(delimiter).filter((d) => isAbsolute(d)).flatMap((d) => names.map((n) => join(d, n)));
  for (const path of candidates) {
    try {
      await access(path, constants.X_OK);
      if (!(await stat(path)).isFile()) continue;
    } catch {
      continue;
    }
    // `version`, not `--version`: memnet forwards the flag to a running serve and fails without one.
    const out = await run(path, ["version"], { timeout: 30_000, env }).then(
      (r) => r.stdout,
      () => "",
    );
    if (/^@VER: memnet\|0\.23\.\d+\b/m.test(out)) return path;
    throw notFound("the memnet found is another version");
  }
  throw notFound("memnet was not found");
}

/** The serve's environment: the caller's without any MemNet setting, then only ours. */
function serveEnv(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const own = Object.fromEntries(Object.entries(env).filter(([k]) => !k.toUpperCase().startsWith("MEMNET_")));
  return { ...own, MEMNET_STATE_DIR: resolve(dataDir(home)), MEMNET_MAX_ROWS_RAISED: String(RAISED_ROW_CEILING) };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** One holder at a time per home and lock name, so two calls cannot both start a serve or lose a stored session. */
export async function locked<T>(home: string, name: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(dataDir(home), { recursive: true, mode: 0o700 });
  const lock = join(dataDir(home), `${name}.lock`);
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      await (await open(lock, "wx", 0o600)).close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const age = await stat(lock).then(
        (s) => Date.now() - s.mtimeMs,
        () => 0,
      );
      if (age > 60_000) await rm(lock, { force: true });
      else if (Date.now() > until) throw new Refusal("memnetUnavailable", `another call still holds the ${name} lock in this schematic-digest home`);
      else await sleep(100);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}

export interface UpOptions {
  port?: number;
  memnet?: string;
  env?: NodeJS.ProcessEnv;
}

export async function memnetUp(home: string, o: UpOptions = {}): Promise<MemNetStatus> {
  const env = o.env ?? process.env;
  return locked(home, "serve", async () => {
    const have = await ownServe(home);
    if (have) return running(have);
    const port = o.port ?? DEFAULT_PORT;
    const engine = await findEngine(o.memnet, env);
    if (await accepting(port)) {
      throw new Refusal("memnetUnavailable", `port ${port} is taken by a process schematic-digest did not start; it is left alone, choose another with --port`);
    }
    const child: ChildProcess = spawn(engine, ["serve", "--host", HOST, "--port", String(port)], {
      cwd: dataDir(home),
      env: serveEnv(env, home),
      detached: true,
      stdio: "ignore",
    });
    let exited = false;
    child.on("error", () => (exited = true));
    child.on("exit", () => (exited = true));
    const until = Date.now() + 30_000;
    let ready = false;
    while (!exited && Date.now() < until) {
      if (await accepting(port)) {
        await sleep(200);
        ready = !exited;
        break;
      }
      await sleep(100);
    }
    const started = ready && child.pid ? await processStart(child.pid) : null;
    if (!child.pid || !started) {
      child.kill("SIGKILL");
      throw new Refusal("memnetUnavailable", `memnet serve did not start on port ${port}`);
    }
    const f: PidFile = { pid: child.pid, port, started };
    await writePrivate(dataDir(home), "serve.pid", JSON.stringify(f) + "\n");
    child.unref();
    return running(f);
  });
}

export async function memnetDown(home: string, port = DEFAULT_PORT): Promise<MemNetStatus> {
  return locked(home, "serve", async () => {
    const f = await ownServe(home);
    if (f) {
      for (const signal of ["SIGTERM", "SIGKILL"] as const) {
        // Checked again before each signal: only the very process that was started.
        if ((await processStart(f.pid)) !== f.started) break;
        process.kill(f.pid, signal);
        const until = Date.now() + 10_000;
        while (Date.now() < until && (await processStart(f.pid)) === f.started) await sleep(100);
      }
      if ((await processStart(f.pid)) === f.started) throw new Refusal("memnetUnavailable", "the memnet serve schematic-digest started did not stop");
      // A multi-threaded process can read as gone a moment before its socket closes.
      const closed = Date.now() + 5_000;
      while (Date.now() < closed && (await accepting(f.port))) await sleep(50);
    }
    await rm(pidPath(home), { force: true });
    return { running: false, servePort: f?.port ?? port };
  });
}
