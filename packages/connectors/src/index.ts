/**
 * Jira and Azure DevOps readers and field mapping.
 *
 * Never re-export a writer from here. Only apps/api/src/apply/** may import
 * writers (CLAUDE.md, hard rule 2), through their own subpaths.
 */
export { errorText, type ToolReader } from "./reader";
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
export { liveConfig, loadMapping, missingParts, readerEnvSchema, writerConfig, writerEnvSchema } from "./config";
/** For `pnpm fixtures:record` (apps/desktop/src/cli/record-fixtures.ts), which reads the connections from Settings. */
export { recordAdo, recordJira } from "./recording";
export { fixturePath } from "./fixtures";
