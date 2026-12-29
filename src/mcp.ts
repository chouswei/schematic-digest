import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { digestSchematic, DOC_RE, SESSION_RE, type DigestInput, type DigestOptions } from "./digest.js";
import { errorBody } from "./errors.js";
import { SCHEMATIC_FORMATS } from "./reader.js";
import { VERSION } from "./version.js";

/** SD-R01. The optional stdio MCP server: one tool, schematic_digest, and no listener. */
export const INPUT_SCHEMA = z
  .object({
    file: z.string().min(1).max(1024).describe("local path of an Eagle 6+ / Fusion .sch XML file"),
    doc: z.string().regex(DOC_RE, "doc uses 1-64 chars of A-Z a-z 0-9 _ . -").describe("document name; prefixes every node of this schematic"),
    session: z.string().regex(SESSION_RE, "session is not a valid MemNet session id").optional().describe("MemNet session to write into; omit to use the one stored for doc, or a new one"),
    dryRun: z.boolean().optional().describe("default true: parse and count only, no connection"),
    prune: z.boolean().optional().describe("delete this document's stale items"),
    port: z.number().int().min(1).max(65535).optional().describe("port of the serve started by memnet up; omit to use it wherever it is"),
    format: z.enum(SCHEMATIC_FORMATS).optional().describe("schematic format; only eagle (Eagle / Fusion) is read"),
  })
  .strict();

export function buildServer(options: DigestOptions = {}): McpServer {
  const server = new McpServer({ name: "schematic-digest", version: VERSION });
  server.registerTool(
    "schematic_digest",
    {
      description:
        "Read a local Eagle 6+ / Fusion schematic (.sch) into a MemNet circuit graph: nets, pins, parts and sheet membership, no geometry. dryRun (default true) returns counts, warnings and the file sha256 without connecting. With dryRun false it writes to the local serve started by schematic-digest memnet up.",
      inputSchema: INPUT_SCHEMA,
      // Annotations are fixed per tool, so it is marked mutating; only dryRun false writes.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (a: DigestInput) => {
      try {
        return { content: [{ type: "text" as const, text: JSON.stringify(await digestSchematic(a, options)) }] };
      } catch (e) {
        return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(errorBody(e, [a.session])) }] };
      }
    },
  );
  return server;
}

export async function serveStdio(options: DigestOptions = {}): Promise<void> {
  await buildServer(options).connect(new StdioServerTransport());
}
