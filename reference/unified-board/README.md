# unified-board (prototype)

An earlier Next.js prototype. Port from it; don't import it or copy its Next.js setup.

- `lib/unified-board.ts`: WorkItem model, unified board columns and lanes, move planning
- `lib/work-graph.ts`: graph building, merge mode, connections per item
- `lib/duplicates.ts`: word-based duplicate matching (stage 1 of duplicate detection)
- `lib/unified-board.sample.ts`: sample data with cross-tool duplicates (use for `db:seed`)
- `components/work-graph.tsx`: graph view (d3-force) with duplicate suggestions and merge toggle
- `components/unified-board.tsx`: board view (uses native drag events; replace with dnd-kit)

On the sample data at "balanced" strictness the matcher finds 7 suggested pairs plus 1 confirmed,
and merging turns 24 items into 16 nodes. Keep that result when porting.
