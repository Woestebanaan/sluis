/**
 * Generated work items at scale, for measuring how queries hold up (docs/notes/graph-scale.md).
 *
 * The shape follows a large organization's backlog: 40 projects, 20 per tool, of uneven size
 * (the biggest about 15 times the smallest); each tool's own levels (Jira: epic, story,
 * sub-task, bug; Azure DevOps: epic, feature, user story, task, bug); parents picked with a
 * skew, so a few epics are very big; many bugs without a parent; 1.5% of items whose parent
 * isn't stored; and work under finished work mostly finished too. Titles and descriptions
 * draw from a vocabulary with a few common words and thousands of rare ones, so full-text
 * search has realistic selectivity.
 *
 * It replaces every work item, so its command (apps/desktop/src/cli/seed-scale.ts) only fills a
 * data folder that holds no real ones unless told to. The work is CPU-bound in Postgres (random
 * text, full-text vectors, nine indexes), so projects are generated in parallel where the
 * database has more than one connection; PGlite has one.
 */
import { SOURCE_SLOT } from "@planner/core";
import { count, sql } from "drizzle-orm";
import type { Db } from "./client";
import { rowsOf } from "./raw";
import { workItems } from "./schema";

const COMMON_WORDS =
  "checkout payment refund login search cart invoice report export import sync user admin order shipping mobile api billing tax discount profile account password email notification dashboard page button form field error timeout crash slow upload download file image video customer product price catalog inventory warehouse delivery address country currency language translation release deploy build pipeline test performance security audit log metric alert cache database query index migration backup restore schema table column filter sort pagination modal dialog menu sidebar header footer layout theme dark light accessibility keyboard focus screen reader tablet desktop browser chrome safari firefox edge android ios store push sms webhook integration partner vendor contract subscription plan trial upgrade downgrade cancel renew coupon voucher gift card loyalty points reward campaign marketing newsletter analytics tracking consent cookie privacy retention archive delete merge split approve reject review comment mention attachment share permission role team group organization tenant workspace project board sprint backlog roadmap milestone deadline estimate capacity velocity chart graph csv pdf excel print template";

export interface ScaleCounts {
  items: number;
  bySourceAndKind: { source: string; kind: string; count: number }[];
}

/** How many work items this generator didn't make: synced or sample data that a run would delete. */
export async function countRealItems(db: Db): Promise<number> {
  const [row] = await db.select({ count: count() }).from(workItems).where(sql`${workItems.raw}->>'generated' is distinct from 'true'`);
  return row?.count ?? 0;
}

const DROP_SETUP = sql`drop table if exists seed_vocab, seed_projects, seed_rules, seed_counts`;

/** Runs fn for each item, at most `limit` at a time. */
async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

/**
 * Replaces all work items with `items` generated ones (about half per tool). The 40 projects
 * are generated `concurrency` at a time, each in a transaction of its own.
 */
export async function seedScale(db: Db, { items, concurrency = 1 }: { items: number; concurrency?: number }): Promise<ScaleCounts> {
  const perTool = Math.round(items / 2);
  const setup = [
    sql`truncate work_items, relations, local_links, duplicate_candidates cascade`,
    DROP_SETUP,
    sql`create unlogged table seed_vocab as
      select array_agg(w order by ord) as v, count(*)::int as n from (
        select w, ord from unnest(string_to_array(${COMMON_WORDS}::text, ' ')) with ordinality as t(w, ord)
        union all
        select 'w' || substr(md5(i::text), 1, 6), 1000 + i from generate_series(1, 6000) i
      ) x`,
    sql`create unlogged table seed_projects as
      select p as pno,
        case when p <= 20 then 'jira' else 'azure-devops' end as source,
        case when p <= 20 then 'K' || p else 'Project ' || (p - 20) end as project,
        case when p <= 20 then p else p - 20 end as r,
        0 as size
      from generate_series(1, 40) p`,
    sql`update seed_projects set size = round(${perTool}::float8 * (1 / sqrt(r)) / (select sum(1 / sqrt(k)) from generate_series(1, 20) k))`,
    // Each kind's share of a project, and its parent: kind k1 with chance p1, k2 up to p2, else none.
    sql`create unlogged table seed_rules (source text, kind text, idx int, share float8, type text, k1 text, p1 float8, k2 text, p2 float8)`,
    sql`insert into seed_rules values
      ('jira', 'epic', 0, 0.015, 'Epic', null, 0, null, 0),
      ('jira', 'story', 1, 0.45, 'Story', 'epic', 0.85, null, 0.85),
      ('jira', 'task', 2, 0.30, 'Sub-task', 'story', 0.80, 'epic', 0.95),
      ('jira', 'bug', 3, 0.235, 'Bug', 'epic', 0.25, 'story', 0.40),
      ('azure-devops', 'epic', 0, 0.004, 'Epic', null, 0, null, 0),
      ('azure-devops', 'feature', 1, 0.036, 'Feature', 'epic', 0.95, null, 0.95),
      ('azure-devops', 'story', 2, 0.40, 'User Story', 'feature', 0.90, null, 0.90),
      ('azure-devops', 'task', 3, 0.36, 'Task', 'story', 0.95, null, 0.95),
      ('azure-devops', 'bug', 4, 0.20, 'Bug', 'feature', 0.40, null, 0.40)`,
    sql`create unlogged table seed_counts as
      select p.pno, r.kind, greatest(round(p.size * r.share)::int, 1) as cnt,
        coalesce(sum(greatest(round(p.size * r.share)::int, 1)) over (partition by p.pno order by r.idx rows between unbounded preceding and 1 preceding), 0)::int as off
      from seed_projects p join seed_rules r on r.source = p.source`,
    sql`insert into people (id, name)
      select 'person' || i || '@example.com', 'Person ' || i from generate_series(0, 2999) i
      on conflict (id) do nothing`,
    // Two weeks each, sprint 17 running now: half the stories, tasks and bugs are planned by their sprint (PLAN.md M20).
    sql`insert into sprints (id, source, connection, name, state, "start", "end")
      select case when p.source = 'jira' then 'jira:jira/' else 'ado:azureDevOps/' end || 'sprint:' || (p.pno * 20 + s), p.source, case when p.source = 'jira' then 'jira' else 'azureDevOps' end, p.project || ' Sprint ' || s,
        case when s < 17 then 'past' when s = 17 then 'current' else 'future' end,
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' + ((s - 17) * 14 - 3) * interval '1 day',
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' + ((s - 17) * 14 + 10) * interval '1 day'
      from seed_projects p, generate_series(0, 19) s
      on conflict (id) do update set "start" = excluded."start", "end" = excluded."end"`,
  ];
  // Random draws per item: us status, up which parent kind, um a parent that isn't stored,
  // uk which parent (skewed to the first ones, so some get very big), u2 to u5 the rest.
  const project = (pno: number) => [
    sql`select setseed(${pno / 100}::float8)`,
    sql`insert into work_items (id, source, connection, project, external_id, url, kind, type, title, description, status, state, parent_id,
        assignee_id, priority, sprint_id, rank, labels, points, start_date, end_date, created_at, updated_at, revision, raw)
      select
        case when s.source = 'jira' then 'jira:jira/' || s.ext else 'ado:azureDevOps/' || s.ext end,
        s.source, case when s.source = 'jira' then 'jira' else 'azureDevOps' end, s.project, s.ext,
        case when s.source = 'jira' then 'https://example.atlassian.net/browse/' || s.ext
          else 'https://dev.azure.com/example/' || replace(s.project, ' ', '%20') || '/_workitems/edit/' || s.ext end,
        s.kind, s.type,
        (select string_agg(v.v[1 + floor(power(random(), 2.2) * v.n)::int], ' ') from seed_vocab v, generate_series(1, 4 + (s.local % 6)) g),
        case when s.u5 < 0.2 then null
          else (select string_agg(v.v[1 + floor(power(random(), 2.2) * v.n)::int], ' ') from seed_vocab v, generate_series(1, 30 + (s.local % 70)) g) end,
        s.status,
        case s.status when 'removed' then 'Removed'
          when 'done' then case when s.source = 'jira' then 'Done' else 'Closed' end
          when 'in_progress' then case when s.source = 'jira' then 'In Progress' else 'Active' end
          else case when s.source = 'jira' then 'To Do' else 'New' end end,
        case when s.parent_local is null then null
          when s.source = 'jira' then 'jira:jira/' || s.project || '-' || s.parent_local
          else 'ado:azureDevOps/' || (s.pno * 1000000 + s.parent_local) end,
        case when s.u3 < 0.1 then null else 'person' || floor(3000 * power(s.u3, 2.5))::int || '@example.com' end,
        case when s.u4 < 0.3 then null else 1 + floor(s.u4 * 10)::int % 4 end,
        case when s.kind in ('epic', 'feature') or s.u4 < 0.5 then null
          else case when s.source = 'jira' then 'jira:jira/' else 'ado:azureDevOps/' end || 'sprint:' || (s.pno * 20 + floor(s.u5 * 20)::int) end,
        case when s.source = 'jira' then '0|' || lpad(to_hex((s.local::bigint * 2654435761) % 4294967291), 8, '0') || ':'
          else ((s.local::bigint * 2654435761) % 4294967291)::text end,
        case when s.u2 < 0.5 then '{}'::text[] else array['label' || floor(800 * power(s.u2, 3))::int, 'label' || floor(800 * s.u5)::int] end,
        case when s.kind = 'story' then 1 + floor(s.u4 * 13) end,
        -- Dates of their own: six in ten epics and features, one in ten of the rest, within 200 days of today.
        case when s.dated then (now() + ((0.5 - s.u2) * 400) * interval '1 day')::date end,
        case when s.dated then (now() + ((0.5 - s.u2) * 400 + 3 + floor(s.u4 * 45)) * interval '1 day')::date end,
        now() - (s.u2 * interval '730 days'),
        now() - (s.u3 * interval '90 days'),
        '1',
        jsonb_build_object('generated', true)
      from (
        select p.pno, p.source, p.project, r.kind, r.type, c.off + n as local,
          case when p.source = 'jira' then p.project || '-' || (c.off + n) else (p.pno * 1000000 + c.off + n)::text end as ext,
          case when u.us < 0.01 then 'removed' when u.us < 0.30 then 'done' when u.us < 0.50 then 'in_progress' else 'todo' end as status,
          case
            when u.up < r.p1 then case when u.um < 0.015 then pk1.off + pk1.cnt + 500000 else pk1.off + 1 + floor(pk1.cnt * power(u.uk, 1.6))::int end
            when u.up < r.p2 then case when u.um < 0.015 then pk2.off + pk2.cnt + 500000 else pk2.off + 1 + floor(pk2.cnt * power(u.uk, 1.6))::int end
          end as parent_local,
          u.u2, u.u3, u.u4, u.u5,
          (r.kind in ('epic', 'feature') and u.u5 < 0.6) or u.u5 > 0.9 as dated
        from seed_projects p
        join seed_rules r on r.source = p.source
        join seed_counts c on c.pno = p.pno and c.kind = r.kind and p.pno = ${pno}
        left join seed_counts pk1 on pk1.pno = p.pno and pk1.kind = r.k1
        left join seed_counts pk2 on pk2.pno = p.pno and pk2.kind = r.k2
        cross join lateral generate_series(1, c.cnt) n
        cross join lateral (select random() + 0 * n as us, random() + 0 * n as up, random() + 0 * n as um, random() + 0 * n as uk,
          random() + 0 * n as u2, random() + 0 * n as u3, random() + 0 * n as u4, random() + 0 * n as u5) u
      ) s`,
    // Work under finished work is mostly finished too, two levels down. Parents are always in the same project.
    ...[1, 2].map(
      () => sql`update work_items c set status = 'done', state = case when c.source = 'jira' then 'Done' else 'Closed' end
        from work_items p
        where c.parent_id = p.id and p.status = 'done' and c.status in ('todo', 'in_progress') and random() < 0.9
          and c.source = ${pno <= 20 ? "jira" : "azure-devops"} and c.project = ${pno <= 20 ? `K${pno}` : `Project ${pno - 20}`}`,
    ),
  ];

  try {
    for (const step of setup) await db.execute(step);
    // Biggest projects first, so the last ones to finish are small.
    const order = Array.from({ length: 20 }, (_, i) => [i + 1, i + 21]).flat();
    await eachLimited(order, concurrency, (pno) =>
      db.transaction(async (tx) => {
        // Same connection for the whole project, so its seed holds and runs come out the same.
        for (const step of project(pno)) await tx.execute(step);
      }),
    );
    // Blocking links for the Planning view's arrows and critical path: one in sixteen stories, features and
    // bugs, joined in twos and threes within their project.
    await db.execute(sql`
      with picked as (
        select id, source, project, row_number() over (partition by source, project order by md5(id)) as rn
        from work_items where kind in ('story', 'feature', 'bug') and status <> 'removed' and hashtext(id) % 16 = 0)
      insert into relations (id, from_id, to_id, type, source_system, raw_type)
      select a.id || '|blocks|' || b.id || '|' || a.source, a.id, b.id, 'blocks', a.source,
        case when a.source = 'jira' then 'Blocks' else 'System.LinkTypes.Dependency-Forward' end
      from picked a join picked b on b.source = a.source and b.project = a.project and b.rn = a.rn + 1
      where a.rn % 3 <> 0`);
    await db.execute(sql`analyze work_items`);
    await db.execute(sql`analyze relations`);
  } finally {
    await db.execute(DROP_SETUP);
  }

  const rows = await db
    .select({ source: workItems.source, kind: workItems.kind, count: count() })
    .from(workItems)
    .groupBy(workItems.source, workItems.kind)
    .orderBy(workItems.source, workItems.kind);
  return { items: rows.reduce((sum, row) => sum + row.count, 0), bySourceAndKind: rows };
}

export interface ScaleBoardCounts {
  boards: number;
  placements: number;
  drafts: number;
}

const JIRA_STATUS = { todo: "10000", doing: "3", review: "10002", done: "10001", unmapped: "10099" } as const;
const JIRA_TYPES = ["Epic", "Story", "Sub-task", "Bug"] as const;
const ADO_TYPES = ["Epic", "Feature", "User Story", "Task", "Bug"] as const;
/** Each generated Azure DevOps board keeps its column and done flag in fields of its own, as real ones do. */
const adoFields = (n: number, level: string) => ({
  column: `WEF_GEN${n}${level}_Kanban.Column`,
  ...(level === "S" ? { done: `WEF_GEN${n}${level}_Kanban.Column.Done` } : {}),
});

/** The boards a large organization's projects have: one per Jira project (two on the biggest three), three per Azure DevOps project. */
function scaleBoards(): { id: string; source: "jira" | "azure-devops"; name: string; config: unknown }[] {
  const boards: { id: string; source: "jira" | "azure-devops"; name: string; config: unknown }[] = [];
  for (let p = 1; p <= 20; p++) {
    boards.push({
      id: `jira:jira/gen-K${p}`,
      source: "jira",
      name: `K${p} board`,
      config: {
        tool: "jira",
        type: "kanban",
        projects: [`K${p}`],
        columns: [
          { name: "To Do", category: "todo", statusIds: [JIRA_STATUS.todo] },
          { name: "In Progress", category: "in_progress", statusIds: [JIRA_STATUS.doing] },
          { name: "In Review", category: "in_progress", statusIds: [JIRA_STATUS.review] },
          { name: "Done", category: "done", statusIds: [JIRA_STATUS.done] },
        ],
      },
    });
    if (p <= 3) {
      boards.push({
        id: `jira:jira/gen-K${p}-program`,
        source: "jira",
        name: `K${p} program`,
        config: {
          tool: "jira",
          type: "kanban",
          projects: [`K${p}`],
          columns: [
            { name: "Backlog", category: "todo", statusIds: [JIRA_STATUS.todo] },
            { name: "Doing", category: "in_progress", statusIds: [JIRA_STATUS.doing, JIRA_STATUS.review] },
            { name: "Done", category: "done", statusIds: [JIRA_STATUS.done] },
          ],
        },
      });
    }
  }
  for (let n = 1; n <= 20; n++) {
    const project = `Project ${n}`;
    const stories = { "User Story": "", Bug: "" };
    const mapped = (types: Record<string, string>, state: string) => Object.fromEntries(Object.keys(types).map((type) => [type, state]));
    boards.push({
      id: `ado:azureDevOps/gen-project-${n}-stories`,
      source: "azure-devops",
      name: `${project} stories`,
      config: {
        tool: "azure-devops",
        project,
        team: `${project} Team`,
        backlog: "Stories",
        columns: [
          { name: "New", category: "todo", stateMappings: mapped(stories, "New"), isSplit: false },
          { name: "Approved", category: "todo", stateMappings: mapped(stories, "Approved"), isSplit: false },
          { name: "Active", category: "in_progress", stateMappings: mapped(stories, "Active"), isSplit: false },
          { name: "Resolved", category: "in_progress", stateMappings: mapped(stories, "Resolved"), isSplit: true },
          { name: "Closed", category: "done", stateMappings: mapped(stories, "Closed"), isSplit: false },
        ],
        fields: adoFields(n, "S"),
      },
    });
    for (const [level, type, backlog] of [["F", "Feature", "Features"], ["E", "Epic", "Epics"]] as const) {
      boards.push({
        id: `ado:azureDevOps/gen-project-${n}-${backlog.toLowerCase()}`,
        source: "azure-devops",
        name: `${project} ${backlog.toLowerCase()}`,
        config: {
          tool: "azure-devops",
          project,
          team: `${project} Team`,
          backlog,
          columns: [
            { name: "New", category: "todo", stateMappings: { [type]: "New" }, isSplit: false },
            { name: "In Progress", category: "in_progress", stateMappings: { [type]: "Active" }, isSplit: false },
            { name: "Done", category: "done", stateMappings: { [type]: "Closed" }, isSplit: false },
          ],
          fields: adoFields(n, level),
        },
      });
    }
  }
  return boards;
}

/**
 * Gives the generated items boards, as `placements.rebuild` would find them: each item's raw
 * response gets the fields `placementPlan` reads (a Jira status id; an Azure DevOps board
 * column and done flag), padded to `rawBytes` so reading them costs what real responses
 * do, then the placements those fields give. About 1% of Jira items are in a status no column
 * shows, and 0.2% of Azure DevOps items in a column their board no longer has. With `drafts`,
 * it also opens that many drafts of each kind: field changes, moves, ranks, new items, deletes.
 * Runs on the items `seedScale` made, so they don't have to be generated again.
 */
export async function seedScaleBoards(
  db: Db,
  { rawBytes = 0, drafts = 0, concurrency = 1 }: { rawBytes?: number; drafts?: number; concurrency?: number } = {},
): Promise<ScaleBoardCounts> {
  const boards = scaleBoards();
  const pad = Math.max(0, Math.round(rawBytes / 32));
  const padding = pad > 0 ? sql`(select string_agg(md5(random()::text || g::text || w.id), '') from generate_series(1, ${pad}) g)` : sql`null`;

  await db.execute(sql`delete from drafts where batch_id = 'gen-batch'`);
  await db.execute(sql`delete from draft_batches where id = 'gen-batch'`);
  await db.execute(sql`delete from boards where id like 'jira:jira/gen-%' or id like 'ado:azureDevOps/gen-%'`);
  for (const board of boards) {
    await db.execute(sql`insert into boards (id, source, connection, name, config) values (${board.id}, ${board.source}, ${SOURCE_SLOT[board.source]}, ${board.name}, ${JSON.stringify(board.config)}::jsonb)`);
  }
  await db.execute(sql`delete from work_item_types where project ~ '^(K[0-9]+|Project [0-9]+)$'`);
  for (let p = 1; p <= 20; p++) {
    for (const type of JIRA_TYPES) {
      const kind = type === "Sub-task" ? "task" : type.toLowerCase();
      const states = [
        { name: "To Do", category: "todo" },
        { name: "In Progress", category: "in_progress" },
        { name: "In Review", category: "in_progress" },
        { name: "Done", category: "done" },
      ];
      await db.execute(sql`insert into work_item_types (source, connection, project, name, kind, states) values ('jira', 'jira', ${`K${p}`}, ${type}, ${kind}, ${JSON.stringify(states)}::jsonb)`);
    }
    for (const type of ADO_TYPES) {
      const kind = type === "User Story" ? "story" : type.toLowerCase();
      const states = [
        { name: "New", category: "todo" },
        { name: "Approved", category: "todo" },
        { name: "Active", category: "in_progress" },
        { name: "Resolved", category: "in_progress" },
        { name: "Closed", category: "done" },
        { name: "Removed", category: "removed" },
      ];
      await db.execute(sql`insert into work_item_types (source, connection, project, name, kind, states) values ('azure-devops', 'azureDevOps', ${`Project ${p}`}, ${type}, ${kind}, ${JSON.stringify(states)}::jsonb)`);
    }
  }

  const fields = (n: number, level: string) => adoFields(n, level);
  const project = (pno: number) => {
    if (pno <= 20) {
      const key = `K${pno}`;
      const steps = [
        sql`select setseed(${pno / 100 + 0.5}::float8)`,
        sql`update work_items w set raw = jsonb_build_object('generated', true, 'fields', jsonb_strip_nulls(jsonb_build_object(
            'status', jsonb_build_object('id', case
              when random() < 0.01 then ${JIRA_STATUS.unmapped}
              when w.status = 'in_progress' then case when random() < 0.5 then ${JIRA_STATUS.doing} else ${JIRA_STATUS.review} end
              when w.status = 'done' then ${JIRA_STATUS.done}
              else ${JIRA_STATUS.todo} end),
            'pad', ${padding})))
          where w.source = 'jira' and w.project = ${key} and w.raw ->> 'generated' = 'true'`,
        sql`insert into placements (item_id, board_id, "column")
          select w.id, ${`jira:jira/gen-${key}`}, c.col from work_items w
          cross join lateral (select case w.raw -> 'fields' -> 'status' ->> 'id'
            when ${JIRA_STATUS.todo} then 'To Do' when ${JIRA_STATUS.doing} then 'In Progress'
            when ${JIRA_STATUS.review} then 'In Review' when ${JIRA_STATUS.done} then 'Done' end as col) c
          where w.source = 'jira' and w.project = ${key} and w.status <> 'removed' and c.col is not null`,
      ];
      if (pno <= 3) {
        steps.push(sql`insert into placements (item_id, board_id, "column")
          select w.id, ${`jira:jira/gen-${key}-program`}, c.col from work_items w
          cross join lateral (select case w.raw -> 'fields' -> 'status' ->> 'id'
            when ${JIRA_STATUS.todo} then 'Backlog' when ${JIRA_STATUS.doing} then 'Doing'
            when ${JIRA_STATUS.review} then 'Doing' when ${JIRA_STATUS.done} then 'Done' end as col) c
          where w.source = 'jira' and w.project = ${key} and w.status <> 'removed' and c.col is not null`);
      }
      return steps;
    }
    const n = pno - 20;
    const name = `Project ${n}`;
    const s = fields(n, "S");
    const f = fields(n, "F");
    const e = fields(n, "E");
    return [
      sql`select setseed(${pno / 100 + 0.5}::float8)`,
      sql`update work_items w set raw = jsonb_build_object('generated', true, 'fields', jsonb_strip_nulls(
            case
              when w.kind in ('story', 'bug') then jsonb_build_object(
                ${s.column}::text, case when random() < 0.002 then 'Gone'
                  when w.status = 'in_progress' then case when random() < 0.6 then 'Active' else 'Resolved' end
                  when w.status = 'done' then 'Closed'
                  else case when random() < 0.5 then 'New' else 'Approved' end end,
                ${s.done ?? ""}::text, case when random() < 0.5 then 'true' else 'false' end)
              when w.kind = 'feature' then jsonb_build_object(${f.column}::text,
                case w.status when 'done' then 'Done' when 'in_progress' then 'In Progress' else 'New' end)
              when w.kind = 'epic' then jsonb_build_object(${e.column}::text,
                case w.status when 'done' then 'Done' when 'in_progress' then 'In Progress' else 'New' end)
              else '{}'::jsonb
            end || jsonb_strip_nulls(jsonb_build_object('pad', ${padding}))))
          where w.source = 'azure-devops' and w.project = ${name} and w.raw ->> 'generated' = 'true'`,
      sql`insert into placements (item_id, board_id, "column")
          select w.id, ${`ado:azureDevOps/gen-project-${n}-stories`}, w.raw -> 'fields' ->> ${s.column}::text
          from work_items w
          where w.source = 'azure-devops' and w.project = ${name} and w.status <> 'removed' and w.kind in ('story', 'bug')
            and w.raw -> 'fields' ->> ${s.column}::text is not null`,
      ...[
        [f.column, "features", "feature"],
        [e.column, "epics", "epic"],
      ].map(
        ([field, board, kind]) => sql`insert into placements (item_id, board_id, "column")
          select w.id, ${`ado:azureDevOps/gen-project-${n}-${board}`}, w.raw -> 'fields' ->> ${field}::text from work_items w
          where w.source = 'azure-devops' and w.project = ${name} and w.status <> 'removed' and w.kind = ${kind}
            and w.raw -> 'fields' ->> ${field}::text is not null`,
      ),
    ];
  };

  const order = Array.from({ length: 20 }, (_, i) => [i + 1, i + 21]).flat();
  await eachLimited(order, concurrency, (pno) =>
    db.transaction(async (tx) => {
      for (const step of project(pno)) await tx.execute(step);
    }),
  );
  await db.execute(sql`analyze work_items`);
  await db.execute(sql`analyze placements`);

  let made = 0;
  if (drafts > 0) {
    await db.execute(sql`insert into draft_batches (id, author, summary, created_at) values ('gen-batch', 'agent', 'Generated drafts', now())`);
    // Spread over the projects: every 7th item of K1 to K4 and of Project 1 to 4 that's on a board.
    const rows = await rowsOf<{ id: string; source: string; project: string; revision: string; board_id: string; column: string }>(db, sql`
      select w.id, w.source, w.project, w.revision, p.board_id, p."column" from work_items w
      join placements p on p.item_id = w.id and p.board_id not like '%-program'
      where w.project in ('K1', 'K2', 'K3', 'K4', 'Project 1', 'Project 2', 'Project 3', 'Project 4') and w.status <> 'removed'
      order by md5(w.id) limit ${drafts * 5 + 1}`);
    const ops: unknown[] = [];
    for (let i = 0; i < drafts; i++) {
      const item = (k: number) => rows[(i * 5 + k) % rows.length]!;
      const jira = (row: (typeof rows)[number]) => row.source === "jira";
      ops.push({ kind: "update", itemId: item(0).id, fields: { title: `Generated draft title ${i}`, assigneeId: `person${i}@example.com` } });
      const moving = item(1);
      ops.push({ kind: "move", itemId: moving.id, boardId: moving.board_id, column: jira(moving) ? (moving.column === "Done" ? "To Do" : "Done") : moving.column === "Closed" || moving.column === "Done" ? "New" : "Closed" });
      ops.push({ kind: "rank", itemId: item(2).id, beforeId: item(3).id });
      ops.push({
        kind: "create",
        tempId: `new:gen-draft-create-${i}`,
        target: { system: i % 2 === 0 ? "jira" : "azure-devops", project: i % 2 === 0 ? "K2" : "Project 2", type: i % 2 === 0 ? "Story" : "User Story" },
        fields: { title: `Generated new item ${i}` },
      });
      ops.push({ kind: "delete", itemId: item(4).id });
    }
    let index = 0;
    for (const op of ops) {
      const id = (op as { kind: string; tempId?: string }).tempId?.slice("new:".length) ?? `gen-draft-${index}`;
      await db.execute(sql`insert into drafts (id, batch_id, author, created_at, reason, op, state)
        values (${id}, 'gen-batch', 'agent', now() + ${`${index} milliseconds`}::interval, 'Generated for measuring', ${JSON.stringify(op)}::jsonb, 'open')`);
      index++;
      made++;
    }
  }

  const [placed] = await rowsOf<{ n: number }>(db, sql`select count(*)::int as n from placements where board_id like 'jira:jira/gen-%' or board_id like 'ado:azureDevOps/gen-%'`);
  return { boards: boards.length, placements: placed?.n ?? 0, drafts: made };
}
