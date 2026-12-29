/*
  schematic-digest -- behaviour.
*/
package SchematicDigestBehaviour {
  private import ScalarValues::*;

  action def DigestFlow {
    doc /* SD-R02 to SD-R12. Read a schematic into the MemNet circuit graph on the local memnet serve. */
    action selectReader;         /* pick the FormatReader for the file format; refuse unsupportedFormat */
    action readAndCheckFile;     /* local file; no DTD or external entity; refuse non-XML */
    action buildCircuitGraph;    /* eight node kinds, eleven edge kinds, stable keys, no geometry */
    action reportDryRun;         /* dryRun true: counts, warnings, sha256; stop, no MemNet connection */
    action openRaisedSession;    /* dryRun false: use the explicit session, else the session stored for this doc, else open one with the circuit SCHEMA map and store it, opt it into raised rows, read its actual row cap; refuse graphExceedsCap if the graph is larger (SD-R09, SD-R11) */
    action readExistingGraph;    /* dryRun false: read nodes with src=<doc> and edges with srcDoc=<doc> from the session on 127.0.0.1 */
    action mergeNodes;           /* MERGE on label and key, SET imported properties, gen=<n> */
    action createMissingEdges;   /* only edges not already present */
    action markStale;            /* older gen of this doc -> stale=true; prune deletes only those */
    action returnCounts;         /* created, updated, unchanged, stale, pruned, rowCap; no session id */
    first selectReader then readAndCheckFile;
    first readAndCheckFile then buildCircuitGraph;
    first buildCircuitGraph then reportDryRun;
    first buildCircuitGraph then openRaisedSession;
    first openRaisedSession then readExistingGraph;
    first readExistingGraph then mergeNodes;
    first mergeNodes then createMissingEdges;
    first createMissingEdges then markStale;
    first markStale then returnCounts;
  }

  action def MemNetUpFlow {
    doc /* SD-R10. Start schematic-digest's own local memnet serve. */
    action findEngine;       /* memnet 0.23.x on PATH or configured path; refuse memnetNotFound */
    action checkRunning;     /* already running: report it, stop */
    action startServe;       /* 127.0.0.1, data dir under the schematic-digest home, MEMNET_MAX_ROWS_RAISED=20000 for that process only */
    action recordPid;        /* pid and port file in the schematic-digest home */
    first findEngine then checkRunning;
    first checkRunning then startServe;
    first startServe then recordPid;
  }
}
