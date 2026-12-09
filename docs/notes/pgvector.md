# Creating the pgvector extension

The first migration runs `CREATE EXTENSION IF NOT EXISTS vector`, and the duplicate scan's
embeddings need it (`docs/notes/duplicate-scan.md`).

**On PGlite, as sluis runs since M27**, the extension comes with the database: PGlite is opened
with `@electric-sql/pglite-pgvector`'s `vector` (and `pg_trgm`) in its extensions
(`apps/desktop/src/database.ts`, and `packages/db/src/test-support.ts` for the tests), and the
migration runs as PGlite's only role, a superuser, so it creates the extension with nothing more.
Checked by every database test and by every start of the desktop app.

**On a Postgres server** it's different, which mattered while sluis ran in a cluster (until M27):
pgvector isn't a trusted extension, so only a superuser can create it.
<https://github.com/pgvector/pgvector/blob/master/vector.control> has no `trusted = true`, and
`pg_available_extension_versions` reports `trusted = f`. Checked 2026-11-06 on PostgreSQL 17.11
(pgvector 0.8.0) and PostgreSQL 18.6 (pgvector 0.8.7):

| Who runs the migration | Extension already there? | Result |
|---|---|---|
| superuser | no | Works |
| normal role that owns the database | no | Fails: `permission denied to create extension "vector"` |
| normal role that owns the database | yes | Works: `IF NOT EXISTS` skips the permission check |

The cluster had a superuser create it first, when its database was made.
