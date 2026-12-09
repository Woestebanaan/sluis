# Links to a board in its tool

What the board's toolbar links the one board in view to (its name). The connectors build the
address when they read the board (`readBoard` in `packages/connectors/src/*/reader.ts`) and keep it
in the board's `config.url`; a board synced before 2026-11-26 has none until the next full sync
(`sync.full`, nightly), and its name shows as plain text until then.

## Azure DevOps

`https://dev.azure.com/{org}/{project}/_boards/board/t/{team}/{backlog level}`, each part
URL-encoded, for example `…/MyProject/_boards/board/t/MyProject%20Team/Stories`.

- This is the address the browser shows for a team's board (Boards > Boards, pick the team and the
  backlog level). Microsoft's docs describe getting there through the team selector but don't
  document the address itself:
  https://learn.microsoft.com/en-us/azure/devops/boards/boards/kanban-quickstart?view=azure-devops
- The last part is the backlog level's name ("Stories", "Features", "Backlog items"), which is also
  what the boards API takes as the board's id (`{team}/_apis/work/boards/{id}`, "the board's
  backlog level name (Eg: 'Stories') or Id"), and what the sync keeps as `config.backlog`:
  https://learn.microsoft.com/en-us/rest/api/azure/devops/work/boards/get?view=azure-devops-rest-7.1
- Not verified against the real organization yet (2026-11-26): check the link once after a full sync.

## Jira

`{site}/secure/RapidBoard.jspa?rapidView={board id}&projectKey={project}`, on the site address Jira
reports (`/rest/api/3/serverInfo`, as issue links use).

- Jira Cloud's own address for a board is `/jira/software/c/projects/{KEY}/boards/{id}` for a
  company-managed project and `/jira/software/projects/{KEY}/boards/{id}` for a team-managed one;
  the board API doesn't say which it is. `RapidBoard.jspa?rapidView=` still opens a board on Cloud
  (Atlassian uses it in a Cloud migration article) and works for both:
  https://confluence.atlassian.com/migrationkb/jcma-migration-error-cross-project-data-project-import-we-couldn-t-import-issue-source-issue-source-id-reason-issue-source-of-type-board-with-value-board-id-could-not-be-found-1157478027.html
- Without `projectKey` such a link opens the board without the sidebar's Backlog and Active sprints
  links; with it, it opens as from the project:
  https://support.atlassian.com/jira/kb/some-jira-boards-are-missing-left-bar-menu-elements-depending-on-how-they-are-accessed/
- Jira is off in production since 2026-11-11, so this one isn't checked against a real site.
