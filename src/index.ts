/** SD-R01. The library API. digestSchematic is the main interface. */
export { digestSchematic as default, digestSchematic, DOC_RE, MAX_SCH_BYTES, SESSION_RE, type DigestInput, type DigestOptions, type DigestResult } from "./digest.js";
export { errorBody, Refusal, REFUSAL_CODES, type RefusalCode } from "./errors.js";
export { SCHEMATIC_FORMATS, type FormatReader, type Schematic, type SchematicFormat } from "./reader.js";
export { configHome } from "./home.js";
export { DEFAULT_PORT, memnetDown, memnetStatus, memnetUp, type MemNetStatus, type UpOptions } from "./own-serve.js";
export { VERSION } from "./version.js";
