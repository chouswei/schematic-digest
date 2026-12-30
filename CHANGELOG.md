# Changelog

## 0.2.0

Traces to the SysMLEdge desk schematic-digest@a46b0ec3.

- SchSeg and SchLabel keys are content keys, not file positions (SD-R04). A segment key is the document, the net and a SHA-256 of the net and its sorted pin references. Segments that share a net and pins are told apart by sheet, then by order on that sheet. A label key is its segment key plus the xref flag, with an order only when one segment has several labels with the same xref flag.
- On re-import, a hand edit whose key no longer matches exactly one node is marked stale, or deleted with `prune`, and listed in `warnings`. It is never moved to another node (SD-R05).
- On any changed write, hand edits on sheet- or ordinal-tiebroken segments and labels are reported stale and never moved.
- A stored graph that still has the former positional keys is converted on the next write, even when the file is unchanged. Hand edits on those old nodes are reported stale and are not transferred.
- Node keys change, so this is 0.2.0 rather than a patch release.
