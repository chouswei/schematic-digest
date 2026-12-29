/*
  schematic-digest -- interfaces.
  Library API, CLI commands, optional MCP server, format-reader interface,
  MemNet circuit graph vocabulary and the local memnet serve port.
  Load order: first.
*/
package SchematicDigestInterfaces {
  private import ScalarValues::*;

  enum def VerificationMethod { enum test; enum inspection; enum analysisMethod; enum demonstration; }

  enum def SchematicFormat {
    doc /* Schematic file formats. Only eagle is read in v1; the others are named for later readers behind FormatReader (SD-R12). */
    enum eagle;    /* Autodesk Fusion / Eagle .sch XML, Eagle 6 and later */
    enum kicad;
    enum easyeda;
    enum edif;
    enum spice;
    enum altium;
    enum orcad;
  }

  enum def RefusalCode {
    doc /* Compact machine code returned on refusal. */
    enum usage;             /* bad arguments */
    enum notXml;            /* schematic file is not Eagle XML, or is older than Eagle 6 (SD-R02) */
    enum unsupportedFormat; /* file format has no reader yet (SD-R12) */
    enum sessionRequired;   /* write for which no session could be opened or reused (SD-R02) */
    enum schemaMissing;     /* target MemNet session lacks a circuit node label (SD-R02) */
    enum memnetUnavailable; /* local memnet serve on 127.0.0.1 not reachable or refused the write (SD-R03) */
    enum nonLoopbackHost;   /* memnet serve host is not loopback (SD-R03) */
    enum graphExceedsCap;   /* circuit graph has more rows than the target session's actual row cap; nothing written (SD-R09) */
    enum memnetNotFound;    /* memnet 0.23.x not on PATH and no configured memnet path, or the found memnet is not 0.23.x (SD-R10) */
    enum memnetNotRunning;  /* write while schematic-digest's own local memnet serve is not running; start it with schematic-digest memnet up (SD-R10) */
  }

  enum def SchematicNodeKind {
    doc /* Node labels of the MemNet circuit graph (SD-R04). Eight kinds; consumers use these names unchanged. */
    enum SchDoc;
    enum SchSheet;
    enum SchPart;
    enum SchGate;
    enum SchPin;
    enum SchNet;
    enum SchSeg;
    enum SchLabel;
  }

  enum def SchematicEdgeKind {
    doc /* Edge types of the MemNet circuit graph (SD-R04). */
    enum hasSheet;     /* SchDoc -> SchSheet */
    enum sheetOf;      /* SchGate -> SchSheet */
    enum gateOf;       /* SchGate -> SchPart */
    enum pinOf;        /* SchPin -> SchPart */
    enum pinGate;      /* SchPin -> SchGate */
    enum pinOnNet;     /* SchPin -> SchNet */
    enum segOf;        /* SchSeg -> SchNet */
    enum segOnSheet;   /* SchSeg -> SchSheet */
    enum segPin;       /* SchSeg -> SchPin */
    enum labelOf;      /* SchLabel -> SchSeg */
    enum labelOnSheet; /* SchLabel -> SchSheet */
  }

  attribute def SchematicDigestInput {
    doc /* Input of the library function digestSchematic, the CLI and the MCP tool schematic_digest (SD-R01, SD-R02). No credential field. */
    attribute file : String;            /* local path of a schematic file; v1 reads Autodesk Fusion / Eagle .sch XML */
    attribute docKey : String;          /* document key: the key prefix of every node of this schematic */
    attribute session : String[0..1];   /* optional explicit MemNet session id, overrides the stored session of this doc; when missing, the stored session is reused or one is opened with raised rows (SD-R09, SD-R11) */
    attribute dryRun : Boolean = true;  /* true: parse and report only, no connection to MemNet */
    attribute prune : Boolean = false;  /* true: delete stale imported items of this doc (SD-R05) */
    attribute servePort : Integer[0..1];  /* local memnet serve port on 127.0.0.1; default the port of schematic-digest's own serve */
    attribute format : SchematicFormat[0..1];  /* optional; default: detected from the file (SD-R12) */
  }

  attribute def SchematicDigestResult {
    doc /* Result of digestSchematic (SD-R02). Counts per node and edge kind, warnings with counts for skipped content, source sha256, and write counts. Holds no session id. */
    attribute dryRun : Boolean;
    attribute sourceSha256 : String;
    attribute noop : Boolean;
    attribute nodeCounts : String[0..*];
    attribute edgeCounts : String[0..*];
    attribute warnings : String[0..*];
    attribute created : Integer;
    attribute updated : Integer;
    attribute unchanged : Integer;
    attribute stale : Integer;
    attribute pruned : Integer;
    attribute rowCap : Integer[0..1];  /* actual row cap of the target session, read before writing; absent on dryRun (SD-R09) */
  }

  action def DigestSchematic {
    doc /* Library API. Mutating only when dryRun is false: writes the circuit graph to the local memnet serve (SD-R01, SD-R03). */
    in input : SchematicDigestInput;
    out result : SchematicDigestResult;
  }

  /* ---- format readers ---- */
  port def FormatReader {
    doc /* Interface every schematic reader implements (SD-R12): detect a format, parse the file into the neutral circuit graph of SD-R04, and report skipped content as warnings with counts. v1 ships only the Eagle / Fusion reader. */
    attribute format : SchematicFormat;
    in item source : String;
    out item graph : String;
  }

  /* ---- CLI ---- */
  part def CliSurface {
    doc /*
      schematic-digest digest <file> --doc D [--session S] [--dry-run | --write] [--prune] [--port N]   (schematic to the MemNet circuit graph; default is a dry run; SD-R02)
      schematic-digest memnet up | down | status [--port N] [--memnet path]   (start, stop or show schematic-digest's own local memnet serve on 127.0.0.1 with MEMNET_MAX_ROWS_RAISED=20000; SD-R10)
      schematic-digest mcp   (optional MCP server over stdio offering schematic_digest; SD-R01)
      schematic-digest --help | -h | help
      Exit codes: 0 ok, 1 refused, 2 usage.
    */
    attribute commands : String[1..*] = ("digest", "memnet up", "memnet down", "memnet status", "mcp", "--help", "-h", "help");
  }

  /* ---- optional MCP server ---- */
  part def McpToolSet {
    doc /* Optional stdio MCP server. One tool, schematic_digest, with the same input and result as the library API (SD-R01). */
    perform action schematicDigest : DigestSchematic;
    attribute toolNames : String[1] = ("schematic_digest");
  }

  port def MemNetServePort {
    doc /* Local memnet serve on 127.0.0.1, length-prefixed JSON command envelope. Used for mutate (CREATE, MERGE, MATCH SET, DELETE), read-only gql_read, session open with the circuit SCHEMA map and session set-limits. No credential is sent. Never a remote host (SD-R03). */
    attribute host : String = "127.0.0.1";
    attribute defaultPort : Integer = 18765;
    out item command : String;
    in item reply : String;
  }

  attribute def LocalMemNetControl {
    doc /* schematic-digest memnet up | down | status (SD-R10). up starts schematic-digest's own local memnet serve on 127.0.0.1 with its data dir under the schematic-digest home (~/.config/schematic-digest, or SCHEMATIC_DIGEST_CONFIG_DIR) and MEMNET_MAX_ROWS_RAISED=20000 in that process only. down stops only that serve. status reports port, pid, running and rowCap. The engine is memnet 0.23.x on PATH or at the configured path; it is not bundled. Never a shared or live serve. */
    attribute raisedRowCeiling : Integer = 20000;
    attribute engineVersion : String = "0.23.x";
  }

  attribute def MemNetStatusResult {
    doc /* Result of schematic-digest memnet status (SD-R10). Holds no session id. */
    attribute running : Boolean;
    attribute servePort : Integer;
    attribute pid : Integer[0..1];
    attribute rowCap : Integer[0..1];  /* raised row ceiling of that serve when running */
  }

  attribute def SchematicSessionMap {
    doc /* Local state file in the schematic-digest home, mode 0600, mapping each schematic doc key to the MemNet session id opened for it (SD-R11). Never printed or returned. */
    attribute fileName : String = "schematic-sessions.json";
  }
}
