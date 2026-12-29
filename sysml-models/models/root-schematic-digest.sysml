/*
  schematic-digest -- root. Load order: last.
*/
package SchematicDigestRoot {
  private import ScalarValues::*;
  private import SchematicDigestInterfaces::*;

  part def Component {
    doc /* One buildable part. satisfies lists the SD-R ids it must meet. */
    attribute satisfies : String[1..*];
  }

  part def LibraryApi :> Component { doc /* digestSchematic, the interface client packages call (SD-R01). */ }
  part def Cli :> Component { doc /* schematic-digest digest, memnet up | down | status, mcp (SD-R01, SD-R10). */ }
  part def McpServer :> Component { doc /* Optional stdio MCP server with schematic_digest (SD-R01). */ }
  part def EagleReader :> Component {
    doc /* Reads a Fusion / Eagle .sch XML file into the circuit graph (SD-R07). */
    port reader : FormatReader;
  }
  part def GraphWriter :> Component {
    doc /* Writes the circuit graph idempotently, with raised-rows sessions and the cap check (SD-R03, SD-R05, SD-R09, SD-R11). */
    port memnet : MemNetServePort;
  }
  part def LocalServeManager :> Component { doc /* Starts, stops and reports schematic-digest's own local memnet serve (SD-R10). */ }

  part schematicDigest {
    doc /* Digests electronic schematics into a MemNet knowledge graph. */
    part libraryApi : LibraryApi { :>> satisfies = ("SD-R01"); }
    part cli : Cli { :>> satisfies = ("SD-R01", "SD-R10"); }
    part mcpServer : McpServer { :>> satisfies = ("SD-R01"); }
    part eagleReader : EagleReader { :>> satisfies = ("SD-R02", "SD-R04", "SD-R06", "SD-R07", "SD-R12"); }
    part graphWriter : GraphWriter { :>> satisfies = ("SD-R02", "SD-R03", "SD-R04", "SD-R05", "SD-R09", "SD-R11"); }
    part localServeManager : LocalServeManager { :>> satisfies = ("SD-R09", "SD-R10"); }
  }

  part externalActors {
    part clientPackage;  /* a package that calls the library API */
    part agent;          /* drives the CLI or the optional MCP server */
    part human;          /* runs the CLI */
  }
}
