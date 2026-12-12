/**
 * The filter bar's query line (PLAN.md M22): the view's filters as one line of text, to read and
 * to type, with what the fields' lists can't say: "or" between fields, "not", brackets. It shows
 * in the chips' place, and under the bar's buttons when the bar is narrow. Enter shows the view
 * for what's typed; Escape puts back what was there; a mistake shows under the line and changes
 * nothing. The line and the chips are two views of the same query (the address), so each says
 * what the other did. packages/core/src/query-text.ts reads and writes the text.
 *
 * Among the chips, the part the fields can't show is a chip with its text (WhereChip).
 */
import { parseQueryText, printQueryText, QUERY_TEXT_FIELDS, QueryTextError, type Query } from "@planner/core";
import { CircleHelp, CornerDownLeft, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryNames } from "@/lib/query-names";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cleanQuery } from "@/lib/view-spec";

const EXAMPLES = [
  "status = todo and (assignee = me or tag = urgent)",
  "kind != bug and sprint is empty",
  'text ~ "checkout" and updated >= 2026-11-01',
  "blocked = yes and end < 2026-12-05",
  "project = SHOP also SHOP-14, children of #1207",
];

function Help() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" title="How to write a query">
          <CircleHelp />
          <span className="sr-only">How to write a query</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[30rem] text-sm">
        <div className="flex flex-col gap-2">
          <p>
            Conditions joined by <code>and</code>, <code>or</code> and <code>not</code>, with brackets. Enter shows the view.
          </p>
          <p className="text-muted-foreground">
            Fields: {QUERY_TEXT_FIELDS.join(", ")}. A field takes <code>=</code>, <code>!=</code>, <code>in (a, b)</code>, <code>not in (a, b)</code> or <code>is empty</code>; text takes <code>~</code>; updated takes{" "}
            <code>&gt;=</code> and <code>&lt;</code> a day; start and end, the first and the last day an item is planned for, take <code>&lt;</code>, <code>&lt;=</code>, <code>=</code>, <code>&gt;=</code> and{" "}
            <code>&gt;</code> a day; drafted, planned, blocked and blocking take <code>= yes</code> or <code>= no</code>. A value with spaces goes in quotes.
          </p>
          <ul className="flex flex-col gap-1 font-mono text-xs">
            {EXAMPLES.map((example) => (
              <li key={example}>{example}</li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            After <code>also</code>: items that show whatever the filters say, and items whose children do.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function QueryLine({ query, onChange, focus }: { query: Query; onChange: (query: Query) => void; /** Changes when the line should take the keyboard: it was just opened. */ focus: number }) {
  const names = useQueryNames();
  const written = useMemo(() => printQueryText(query, names), [query, names]);
  // What's typed and not shown yet; null while the line shows the view's own query.
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The view changed under the line (a tick in the Filter menu, Back): it follows.
  const text = typed && typed.over === written ? typed.text : written;
  const dirty = text !== written;

  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);

  const show = () => {
    if (!names) return;
    try {
      const parsed = parseQueryText(text, names);
      setProblem(null);
      setTyped(null);
      // The agent's neighborhood, the limit and Show drafts aren't in the text: they stay as they are.
      onChange(cleanQuery({ ...parsed, around: query.around, limit: query.limit, includeDrafts: query.includeDrafts }));
    } catch (error) {
      if (!(error instanceof QueryTextError)) throw error;
      setProblem(error.message);
      input.current?.focus();
      input.current?.setSelectionRange(error.at, error.at);
    }
  };

  return (
    <div className="flex min-w-80 flex-1 flex-col gap-1 @max-3xl:order-last @max-3xl:basis-full">
      <div className="flex items-center gap-1">
        <Input
          ref={input}
          aria-label="Query"
          aria-invalid={problem !== null}
          aria-describedby={problem ? "query-line-problem" : undefined}
          className="h-8 font-mono text-xs md:text-xs"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          disabled={!names}
          placeholder="status = todo and (assignee = me or tag = urgent)"
          value={text}
          onChange={(event) => {
            setTyped({ text: event.target.value, over: written });
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              show();
            } else if (event.key === "Escape" && (dirty || problem)) {
              // Only when there's something to put back: otherwise Escape is the page's, as everywhere.
              event.preventDefault();
              setTyped(null);
              setProblem(null);
            }
          }}
        />
        <Button variant="outline" size="sm" className="shrink-0" disabled={!names || !dirty} onClick={show} title="Show the view for this query (Enter)">
          <CornerDownLeft />
          Show
        </Button>
        <Help />
      </div>
      {problem && (
        <p id="query-line-problem" role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The part of the filters the fields can't show, as text: a click opens the query line, the × takes it away. */
export function WhereChip({ query, onChange, onEdit }: { query: Query; onChange: (query: Query) => void; onEdit: () => void }) {
  const names = useQueryNames();
  if (!query.where) return null;
  const text = printQueryText({ where: query.where }, names);
  return (
    <ButtonGroup>
      <Button variant="secondary" size="sm" className="max-w-96" title={`${text}\nClick to change it in the query line.`} onClick={onEdit}>
        <span className="truncate font-mono text-xs">{text}</span>
      </Button>
      <Button
        variant="secondary"
        size="sm"
        className="px-1.5"
        title="Remove this condition"
        onClick={() => {
          const { where: _where, ...rest } = query;
          onChange(cleanQuery(rest));
        }}
      >
        <X />
        <span className="sr-only">Remove the condition {text}</span>
      </Button>
    </ButtonGroup>
  );
}
