/*
  schematic-digest -- verification cases.
*/
package SchematicDigestVerification {
  private import ScalarValues::*;
  private import SchematicDigestInterfaces::*;

  part def VerificationCase {
    attribute id : String;
    attribute covers : String[0..*];
    attribute steps : String;

    part ver01 : VerificationCase { :>> id = "SD-VER-01"; :>> covers = ("SD-R01", "SD-R02", "SD-R04", "SD-R06", "SD-R07", "SD-R08");
      :>> steps = "Dry-run on the synthetic two-sheet fixture through the library API, the CLI and the MCP tool: all three return the same result; counts match the fixture for the eight node kinds and eleven edge kinds; nets link to pins and pins to parts; gates, segments and labels carry their sheet; xref labels are flagged; no position, wire point or junction is in the output; a bus gives a warning with its count; a non-XML file refuses with notXml; no connection to MemNet is made. Inspect the repo and package for synthetic fixtures only and for generic public text, and check the MIT license file."; }
    part ver02 : VerificationCase { :>> id = "SD-VER-02"; :>> covers = ("SD-R02", "SD-R03", "SD-R05");
      :>> steps = "Against a throwaway local memnet serve on 127.0.0.1 with the circuit SCHEMA map: write the synthetic fixture, write it again, and the node and edge counts are unchanged; change the fixture, and removed items are stale=true, deleted only with prune; properties added by hand survive; the same file again is a no-op; dryRun false without session opens its own session (SD-R09); a session missing a label refuses with the map lines; a non-loopback serve host refuses; no session id in output or logs."; }
    part ver03 : VerificationCase { :>> id = "SD-VER-03"; :>> covers = ("SD-R09");
      :>> steps = "Against a throwaway local memnet serve on 127.0.0.1 started with MEMNET_MAX_ROWS_RAISED=20000: a synthetic schematic whose graph has more than 5000 rows but no more than the raised cap writes, and the result rowCap is the raised cap; a graph with more rows than the raised cap refuses with graphExceedsCap and the session holds no rows of that doc; with no session given, the write opens its own session with the circuit SCHEMA map and raised rows; with the raised ceiling unset, a graph over 5000 rows refuses and nothing is written."; }
    part ver04 : VerificationCase { :>> id = "SD-VER-04"; :>> covers = ("SD-R10");
      :>> steps = "With a throwaway schematic-digest home and memnet 0.23.x on PATH: memnet up starts its own serve on 127.0.0.1 with its data dir under that home and MEMNET_MAX_ROWS_RAISED=20000 in that process only; a second up starts no second serve; status shows running, port, pid and row cap 20000; down stops it and status shows not running; with memnet missing or not 0.23.x, up refuses with memnetNotFound; a write while the serve is down refuses with memnetNotRunning and writes nothing; a shared or live serve on another port is untouched."; }
    part ver05 : VerificationCase { :>> id = "SD-VER-05"; :>> covers = ("SD-R11", "SD-R05");
      :>> steps = "Against the serve started by memnet up: write the synthetic fixture with no session, and the state file in the schematic-digest home maps the doc to one session; write it again with no session, and the same session is reused and the node and edge counts are unchanged; pass an explicit session, and that session is used instead; no result or log contains a session id; the state file is mode 0600."; }
    part ver06 : VerificationCase { :>> id = "SD-VER-06"; :>> covers = ("SD-R12");
      :>> steps = "The Eagle / Fusion reader implements FormatReader and produces the same graph as before; a file of a format with no reader refuses with unsupportedFormat; inspect that no KiCad, EasyEDA, EDIF, SPICE, Altium or OrCAD reader is shipped."; }
  }
}
