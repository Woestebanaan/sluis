/**
 * The readers of Jira, Azure DevOps and GitHub and what they're built from: the connections and
 * the mapping, with the look for what the mapping needs. Also the shape a writer has, and the
 * pretend tool.
 *
 * Never re-export a writer from here. Only apps/api/src/apply/** may import
 * writers (CLAUDE.md, hard rule 2), through their own subpaths.
 */
export { type Discovery, type ToolReader } from "./reader";
export { createFixtureReaders, createReaders, type Readers } from "./readers";
export { findMapping } from "./find-mapping";
export { placementPlan, placementsForItem } from "./placements";
export { ToolRequestError, type FetchLike } from "./http";
export {
  type AttachmentUpload,
  PartialWriteError,
  WriteConflictError,
  WriteRefusedError,
  type ToolWriter,
  type WriteContext,
  type WriteOutcome,
} from "./writing";
export { createFakeTool, type FakeTool } from "./fake-tool";
export { liveConfig, mappingSection, missingParts, placeOf, readerEnvSchema, withStandIns, writerConfig, writerEnvSchema, type ReadyConnection, type WriterConfig } from "./config";
/** For `pnpm fixtures:record` (apps/desktop/src/cli/record-fixtures.ts), which reads the connections from Settings. */
export { recordAdo, recordJira } from "./recording";
export { fixturePath } from "./fixtures";
