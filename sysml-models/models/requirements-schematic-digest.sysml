/*
  schematic-digest -- requirements.
  ID scheme: SD-Rnn. Product code traces to an SD-R id; a change to behaviour starts with a change to this model.
  The digester requirements describe the schematic digester.
*/
package SchematicDigestRequirements {
  private import ScalarValues::*;
  private import SchematicDigestInterfaces::*;

  requirement def SdReq {
    attribute method : VerificationMethod;
    attribute verifiedBy : String[0..*];
    attribute group : String;
  }

  requirement <'SD-R01'> PackageSurfaces : SdReq {
    doc /* schematic-digest SHALL offer a library API function digestSchematic as its main interface, its own CLI schematic-digest digest, and an optional MCP server over stdio with the tool schematic_digest. */
    doc /* Reason: a client package calls the library API; people and agents can also use the CLI or the MCP server directly. */
    requirement sameContract : SdReq {
      doc /* The library API, the CLI and the MCP tool SHALL take the same SchematicDigestInput and return the same SchematicDigestResult or refusal. */
    }
    requirement mitPublic : SdReq {
      doc /* The package SHALL be published as open source under the MIT license. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-01"); :>> group = "surfaces";
  }

  requirement <'SD-R02'> DigestInput : SdReq {
    doc /* digestSchematic SHALL read an Autodesk Fusion / Eagle schematic (.sch XML) into a MemNet circuit graph. */
    requirement inputs : SdReq {
      doc /* digestSchematic SHALL take file, doc, optional session, dryRun (default true) and prune (default false), and an optional local serve port. */
    }
    requirement dryRunOption : SdReq {
      doc /* With dryRun true, digestSchematic SHALL parse the file and return counts, warnings and the source sha256, and SHALL NOT connect to MemNet. */
    }
    requirement sessionChoice : SdReq {
      doc /* With dryRun false and no session given, digestSchematic SHALL reuse the session stored for this doc, or open one on schematic-digest's own local memnet serve (SD-R09, SD-R11); the sessionRequired refusal applies only when that session cannot be opened. */
    }
    requirement noSessionClose : SdReq {
      doc /* digestSchematic SHALL NOT close a MemNet session; on its own local memnet serve it MAY open its session with the circuit SCHEMA map and MAY opt that session into raised rows (SD-R09). */
    }
    requirement missingLabels : SdReq {
      doc /* When the target session lacks a circuit node label, digestSchematic SHALL refuse with schemaMissing and return the SCHEMA map lines to use, writing nothing. */
    }
    requirement xmlGuards : SdReq {
      doc /* The XML reader SHALL resolve no DTD and no external entity, SHALL cap the file size, and SHALL refuse a non-XML or pre-version-6 .sch file with notXml. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-01", "SD-VER-02"); :>> group = "digest";
  }

  requirement <'SD-R03'> LocalMemNetServeWrite : SdReq {
    doc /* With dryRun false, digestSchematic SHALL write the circuit graph to the local memnet serve on 127.0.0.1. */
    requirement loopbackOnly : SdReq {
      doc /* digestSchematic SHALL connect to memnet serve only on 127.0.0.1 (or ::1) and SHALL refuse any other host with nonLoopbackHost. */
    }
    requirement noCredential : SdReq {
      doc /* digestSchematic SHALL send no credential to memnet serve and SHALL never print or log a session id. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-02"); :>> group = "digest";
  }

  requirement <'SD-R04'> SchematicGraphSchema : SdReq {
    doc /* The circuit graph SHALL use the eight node labels SchDoc, SchSheet, SchPart, SchGate, SchPin, SchNet, SchSeg and SchLabel, and the eleven edge types hasSheet, sheetOf, gateOf, pinOf, pinGate, pinOnNet, segOf, segOnSheet, segPin, labelOf and labelOnSheet. */
    doc /* Reason: consumers need nets as first-class nodes with pin endpoints, and sheet membership of parts and net segments to draw net by net and print xref sheet numbers. */
    requirement stableKeys : SdReq {
      doc /* Every node SHALL carry a key property built from the document key doc and the schematic names: <doc>, <doc>/sheet/<n>, <doc>/part/<name>, <doc>/gate/<part>/<gate>, <doc>/pin/<part>/<gate>/<pin>, <doc>/net/<name>, <doc>/seg/<net>/<sheet>/<i> and <doc>/label/<net>/<sheet>/<i>/<j>. */
    }
    requirement netsFirstClass : SdReq {
      doc /* Each net SHALL be a SchNet node, each pin of each placed gate a SchPin node, joined by pinOnNet (SchPin to SchNet) and pinOf (SchPin to SchPart). */
    }
    requirement sheetMembership : SdReq {
      doc /* Each SchGate SHALL link to its SchSheet by sheetOf, and each SchSeg and SchLabel to its SchSheet by segOnSheet and labelOnSheet. */
    }
    requirement xrefFlag : SdReq {
      doc /* Each SchLabel SHALL carry xref true when its label is a cross-reference label. */
    }
    requirement provenance : SdReq {
      doc /* Every imported node SHALL carry src=<doc> and every imported edge SHALL carry srcDoc=<doc>, and both gen=<n>, the import generation. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-01"); :>> group = "graph";
  }

  requirement <'SD-R05'> ReimportIdempotent : SdReq {
    doc /* Importing the same schematic again into the same session SHALL leave the same graph: no duplicate nodes or edges. */
    requirement nodeMerge : SdReq {
      doc /* Nodes SHALL be written with MERGE on label and key, then SET of the imported properties. */
    }
    requirement edgeDiff : SdReq {
      doc /* Edges SHALL be created only when no edge of the same type, ends and srcDoc=<doc> exists, found by a read first. */
    }
    requirement staleNotDeleted : SdReq {
      doc /* An imported item of this doc absent from the new file SHALL be marked stale=true and SHALL NOT be deleted unless prune is true. */
    }
    requirement pruneScope : SdReq {
      doc /* prune SHALL delete only stale nodes with src=<doc> and stale edges with srcDoc=<doc>. */
    }
    requirement keepManualEdits : SdReq {
      doc /* A re-import SHALL NOT change or remove properties that digestSchematic does not write. */
    }
    requirement sameFileNoop : SdReq {
      doc /* When the file sha256 equals the sourceSha256 stored on SchDoc, a write SHALL be a no-op. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-02"); :>> group = "graph";
  }

  requirement <'SD-R06'> NoGeometry : SdReq {
    doc /* digestSchematic SHALL NOT model or store wire points, junctions, symbol shapes or part, gate or label positions (x, y, rot). */
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-01"); :>> group = "graph";
  }

  requirement <'SD-R07'> EagleCoverage : SdReq {
    doc /* v1 SHALL read sheets and their descriptions, parts (name, value, library, deviceset, device, technology), the package from the library device, placed gate instances and their sheet, symbol pins and pin-to-pad connects, nets and net classes, net segments, pinrefs, labels and xrefs, multi-gate parts and supply symbols. */
    requirement outOfV1 : SdReq {
      doc /* Boards, buses, part and device attributes other than value, plain texts, frames, hierarchical modules, variants and net classes as nodes are out of v1 and SHALL be reported as warnings with counts, never dropped silently. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-01"); :>> group = "reader";
  }

  requirement <'SD-R08'> FixturePrivacy : SdReq {
    doc /* The public repository, its tests and fixtures, README, CHANGELOG, PR text and npm package SHALL contain only synthetic schematic fixtures. */
    requirement privateLocalOnly : SdReq {
      doc /* A private schematic SHALL be read only from a local path outside the repository, and its names SHALL NOT appear in public text. */
    }
    requirement genericText : SdReq {
      doc /* Public text SHALL NOT name internal lanes, internal tracking ids, internal tools or agents, or a private schematic. */
    }
    :>> method = VerificationMethod::inspection; :>> verifiedBy = ("SD-VER-01"); :>> group = "privacy";
  }

  requirement <'SD-R09'> RaisedRowCap : SdReq {
    doc /* When writing, digestSchematic SHALL use a session on schematic-digest's own local memnet serve that is opted into raised rows, and SHALL read that session's actual row cap before writing. */
    doc /* Reason: a real schematic can need more rows than the default cap of 5000 rows per session. */
    requirement ownServeRaised : SdReq {
      doc /* schematic-digest SHALL start its own local memnet serve with MEMNET_MAX_ROWS_RAISED=20000, the suggested raised ceiling. */
    }
    requirement ownServeOnly : SdReq {
      doc /* schematic-digest SHALL configure only its own local memnet serve, and SHALL never set the environment or limits of a shared or live serve. */
    }
    requirement openRaisedSession : SdReq {
      doc /* With dryRun false and no session given, digestSchematic SHALL open its session on that serve with the circuit SCHEMA map, then opt it into raised rows with session set-limits --raise-rows. */
    }
    requirement givenSessionRaised : SdReq {
      doc /* With dryRun false and a session given, digestSchematic SHALL opt that session into raised rows the same way before reading its cap. */
    }
    requirement readActualCap : SdReq {
      doc /* Before writing, digestSchematic SHALL read the session's actual row cap in force and SHALL return it as rowCap. */
    }
    requirement refuseOverCap : SdReq {
      doc /* When the graph has more rows than that actual cap, digestSchematic SHALL refuse with graphExceedsCap and SHALL write nothing. */
    }
    requirement noRaiseAvailable : SdReq {
      doc /* When the serve has no raised ceiling, the actual cap stays the serve's default, and the same check applies. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-03"); :>> group = "serve";
  }

  requirement <'SD-R10'> LocalMemNetLifecycle : SdReq {
    doc /* schematic-digest SHALL offer schematic-digest memnet up, down and status to run its own local memnet serve on 127.0.0.1. */
    requirement up : SdReq {
      doc /* memnet up SHALL start schematic-digest's own local memnet serve on 127.0.0.1, with its data dir under the schematic-digest home and MEMNET_MAX_ROWS_RAISED=20000 set only for that process. */
    }
    requirement upIdempotent : SdReq {
      doc /* memnet up SHALL leave a serve it already started running and SHALL report it, starting no second serve. */
    }
    requirement down : SdReq {
      doc /* memnet down SHALL stop only the serve that schematic-digest started. */
    }
    requirement status : SdReq {
      doc /* memnet status SHALL report whether that serve runs, its port, its pid and its row cap. */
    }
    requirement engineDependency : SdReq {
      doc /* schematic-digest SHALL use memnet 0.23.x found on PATH or at a configured path, and SHALL NOT bundle memnet. */
    }
    requirement engineMissing : SdReq {
      doc /* When no memnet 0.23.x is found, memnet up SHALL refuse with memnetNotFound and a message naming the needed version. */
    }
    requirement serveNotRunning : SdReq {
      doc /* When its own local serve is not running, a write SHALL refuse with memnetNotRunning and SHALL write nothing. */
    }
    requirement ownServeOnlyLifecycle : SdReq {
      doc /* memnet up, down and status SHALL never start, stop, signal or reconfigure a shared or live serve. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-04"); :>> group = "serve";
  }

  requirement <'SD-R11'> SessionReuse : SdReq {
    doc /* schematic-digest SHALL keep a local state file in its home, mode 0600, that maps each schematic doc key to the MemNet session id opened for it. */
    requirement reuseStored : SdReq {
      doc /* With dryRun false and no session given, digestSchematic SHALL reuse the session stored for this doc when that session still exists. */
    }
    requirement openAndStore : SdReq {
      doc /* When no session is stored for this doc, or the stored session no longer exists, digestSchematic SHALL open a new session with the circuit SCHEMA map and raised rows, and SHALL store it for this doc. */
    }
    requirement explicitOverride : SdReq {
      doc /* When the caller passes session, digestSchematic SHALL use that session instead of the stored one. */
    }
    requirement noSessionInResult : SdReq {
      doc /* digestSchematic SHALL NOT return or log a session id. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-05"); :>> group = "serve";
  }

  requirement <'SD-R12'> FormatReaderInterface : SdReq {
    doc /* schematic-digest SHALL define a FormatReader interface that turns one schematic file into the circuit graph of SD-R04, so that readers for KiCad, EasyEDA, EDIF, SPICE, Altium and OrCAD can be added later. */
    requirement eagleReader : SdReq {
      doc /* v1 SHALL ship only the Eagle / Fusion reader behind FormatReader. */
    }
    requirement laterReaders : SdReq {
      doc /* Readers for KiCad, EasyEDA, EDIF, SPICE, Altium and OrCAD are out of v1 and SHALL NOT be implemented yet. */
    }
    requirement unsupported : SdReq {
      doc /* A file whose format has no reader SHALL be refused with unsupportedFormat. */
    }
    :>> method = VerificationMethod::test; :>> verifiedBy = ("SD-VER-06"); :>> group = "reader";
  }
}
