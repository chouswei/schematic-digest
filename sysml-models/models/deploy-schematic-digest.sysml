/*
  schematic-digest -- deployment.
*/
package SchematicDigestDeploy {
  private import ScalarValues::*;

  part def Node { attribute name : String; }
  part def UserMachine :> Node { doc /* Runs schematic-digest, the calling package and memnet. */ }
  part def LocalMemNetServe :> Node {
    doc /* schematic-digest's own local memnet serve on 127.0.0.1, started by schematic-digest memnet up with its data dir under the schematic-digest home and MEMNET_MAX_ROWS_RAISED=20000; engine memnet 0.23.x on PATH or a configured path, not bundled; never a shared or live serve (SD-R09, SD-R10). */
    attribute host : String = "127.0.0.1";
  }
  part def Link { attribute viaHttps : Boolean = false; }
  part def ToLocalMemNet :> Link { doc /* digestSchematic writes and reads the circuit graph on the local memnet serve, loopback only, no credential (SD-R03). */ }
  part def LibraryCall :> Link { doc /* In-process call from a client package to the library API (SD-R01). */ }

  part schematicDigestDeployment {
    part machine : UserMachine { :>> name = "user machine"; }
    part memnetServe : LocalMemNetServe { :>> name = "local memnet serve"; }
    part memnetLink : ToLocalMemNet;
    part libraryLink : LibraryCall;
  }
}
