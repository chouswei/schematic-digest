# schematic-digest

Reads an Eagle 6+ / Fusion schematic (`.sch`, XML) into a [MemNet](https://pypi.org/project/memnet-llm/) circuit graph:
parts, gates, pins, nets, segments, labels and sheet membership. No geometry. It is a library, a CLI and an optional MCP
server. Node 22 or newer. Not published to npm yet.

## Library

```ts
import { digestSchematic } from "schematic-digest";

const result = await digestSchematic({ file: "board.sch", doc: "board" }); // dry run
```

| Input | Meaning |
| --- | --- |
| `file` | path of the schematic |
| `doc` | document name; prefixes every node key |
| `dryRun` | default `true`: parse and count only, no connection |
| `prune` | delete this document's stale items |
| `session` | write into this MemNet session instead of the stored one |
| `port` | must be the port of your own serve if given |
| `format` | only `eagle` is read; others refuse with `unsupportedFormat` |

The result has `dryRun`, `sourceSha256`, `noop`, `nodeCounts`, `edgeCounts`, `warnings`, `created`, `updated`,
`unchanged`, `stale`, `pruned`, and `rowCap` for a write.

## CLI

```text
schematic-digest digest <file> --doc D [--session S] [--dry-run | --write] [--prune] [--port N]
schematic-digest memnet up [--port N] [--memnet path] | memnet down | memnet status
schematic-digest mcp
```

Output is compact JSON. Exit codes: 0 ok, 1 refused, 2 usage.

## MCP

`schematic-digest mcp` is a stdio server with one tool, `schematic_digest`, with the same input and result.

## Writing

Writes go only to the serve that `schematic-digest memnet up` started: on `127.0.0.1`, port 18765 by default, with its
data under `~/.config/schematic-digest` (or `SCHEMATIC_DIGEST_CONFIG_DIR`). It needs `memnet` 0.23.x on `PATH` or given
with `--memnet`; it is not bundled. That process alone gets `MEMNET_MAX_ROWS_RAISED=20000`. `memnet down` stops only that
process.

The session opened for each document name is kept in `schematic-sessions.json` (mode 0600) in the same directory and is
reused on re-import. Session ids are never printed.

A graph larger than the session's row cap is refused (`graphExceedsCap`) with nothing written. Importing the same file
again writes nothing. Items gone from the file are flagged `stale`, or deleted with `prune`. Properties you added by hand
are kept.

A net segment is keyed by its net and the pins it connects, so adding or reordering other segments does not move your
properties to another one. Segments with the same net and pins are told apart by sheet and then by order, and labels of
one segment with the same xref flag by order; neither survives a change of the file, so on any changed file your
properties on such a segment or label, and on the labels of such a segment, are detached. When your properties on a
segment or label can no longer be matched to exactly one node, that node is flagged `stale` (deleted with `prune`),
nothing is copied, and `warnings` names the node and the properties. A node that could be confused with a new one is
renamed to `<doc>/retired/<generation>/<m>`. Segments and
labels stored under the earlier keys by file position are converted on the next write, even of the same file.

## Refusals

`usage`, `notXml`, `unsupportedFormat`, `sessionRequired`, `schemaMissing`, `memnetUnavailable`, `nonLoopbackHost`,
`graphExceedsCap`, `memnetNotFound`, `memnetNotRunning`.

## Development

```sh
npm ci && npm run lint && npm test && npm run build && npm run stamp
```

Tests against a real MemNet run when `memnet` 0.23.x is on `PATH`, on a temporary serve, and are skipped otherwise.
The model is in `sysml-models/`; code and tests cite its `SD-R` and `SD-VER` ids.
The SysML model under `sysml-models/` is exported from the live SysMLEdge desk and is never hand-edited; model export PRs carry no CHANGELOG line.

## License

MIT
