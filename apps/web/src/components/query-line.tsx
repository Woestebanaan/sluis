/**
 * The filter bar's query line (PLAN.md M22): the view's filters as one line of text, to read and
 * to type, with what the fields' lists can't say: "or" between fields, "not", brackets. "Query"
 * beside Filter opens it in the chips' place as one field, as wide as the view's tools leave room
 * for: "Query" at its start, which closes it and clears the filters, and Show and "?" at its end. Enter shows the view for what's typed;
 * Escape clears the filters. A mistake changes nothing: "?" becomes a warning's triangle that says
 * what's wrong. The line and the chips are two views of the same query (the address), so each
 * says what the other did. packages/core/src/query-text.ts reads and writes the text.
 *
 * Among the chips, the part the fields can't show is a chip with its text (WhereChip).
 */
import { parseQueryText, printQueryText, QUERY_TEXT_FIELDS, QueryTextError, type Query } from "@planner/core";
import { CircleHelp, CornerDownLeft, TextCursorInput, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type SVGProps } from "react";
import { useQueryNames } from "@/lib/query-names";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { cleanQuery } from "@/lib/view-spec";

const EXAMPLES = [
  "status = todo and (assignee = me or tag = urgent)",
  "kind != bug and sprint is empty",
  'text ~ "checkout" and updated >= 2026-11-01',
  "blocked = yes and end < 2026-12-05",
  "project = SHOP also SHOP-14, children of #1207",
];

/** A warning's triangle with a question mark in it, drawn as lucide draws its icons: it has the triangle only with "!". */
function TriangleQuestion(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M9.82 11a2.25 2.25 0 0 1 4.37.75c0 1.5-2.25 2.25-2.25 2.25" />
      <path d="M12 17.3h.01" />
    </svg>
  );
}

function HowTo() {
  return (
    <div className="flex flex-col gap-2">
      <p>
        Conditions joined by <code>and</code>, <code>or</code> and <code>not</code>, with brackets. Enter shows the view; Escape clears the filters.
      </p>
      <p className="text-muted-foreground">
        Fields: {QUERY_TEXT_FIELDS.join(", ")}. A field takes <code>=</code>, <code>!=</code>, <code>in (a, b)</code>, <code>not in (a, b)</code> or <code>is empty</code>; text takes <code>~</code>; updated takes{" "}
        <code>&gt;=</code> and <code>&lt;</code> a day; start and end, the first and the last day an item is planned for, take <code>&lt;</code>, <code>&lt;=</code>, <code>=</code>, <code>&gt;=</code> and{" "}
        <code>&gt;</code> a day; drafted, planned, blocked, blocking and duplicates take <code>= yes</code> or <code>= no</code>. A value with spaces goes in quotes.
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
  );
}

/**
 * The button at the line's end: "?" opens how to write a query. With a mistake in what was typed
 * it's a warning's triangle that says what the mistake is, with how to write one behind it.
 */
function Help({ problem, open, onOpenChange }: { problem: string | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  // With a mistake showing: whether how to write a query is open under it.
  const [howTo, setHowTo] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setHowTo(false);
  }
  const label = problem ? "What's wrong with this query" : "How to write a query";
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <InputGroupButton size="icon-xs" className={cn(problem ? "text-destructive hover:text-destructive" : "text-muted-foreground")} title={problem ?? label}>
          {problem ? <TriangleQuestion className="size-4" /> : <CircleHelp />}
          <span className="sr-only">{label}</span>
        </InputGroupButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className={cn("text-sm", problem && !howTo ? "w-80" : "w-[30rem]")}
        // A mistake opens it while the line has the keyboard, which stays there to go on typing.
        onOpenAutoFocus={(event) => problem && event.preventDefault()}
        // And when it closes while the keyboard is somewhere else, which is the line after I typed
        // on, it stays there too. Radix would hand it to this button, and the next letters were
        // lost. With the keyboard in the popover, which is gone by now, it goes to the button.
        onCloseAutoFocus={(event) => {
          if (document.activeElement && document.activeElement !== document.body) event.preventDefault();
        }}
      >
        {problem ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-2 text-destructive">
              <TriangleQuestion className="mt-0.5 size-4 shrink-0" />
              <p>{problem}</p>
            </div>
            {howTo ? (
              <div className="border-t pt-3">
                <HowTo />
              </div>
            ) : (
              <Button variant="link" size="sm" className="h-auto justify-start p-0 text-muted-foreground" onClick={() => setHowTo(true)}>
                How to write a query
              </Button>
            )}
          </div>
        ) : (
          <HowTo />
        )}
      </PopoverContent>
    </Popover>
  );
}

export function QueryLine({
  query,
  onChange,
  focus,
  onClear,
  onClose,
}: {
  query: Query;
  onChange: (query: Query) => void;
  /** Changes when the line should take the keyboard: it was just opened. */
  focus: number;
  /** Escape: every filter the line's text holds goes. */
  onClear: () => void;
  /** The "Query" at the line's start, which the line opened from: it closes the line, and clears as Escape does. */
  onClose: () => void;
}) {
  const names = useQueryNames();
  const written = useMemo(() => printQueryText(query, names), [query, names]);
  // What's typed and not shown yet; null while the line shows the view's own query.
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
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
      setHelp(false);
      setTyped(null);
      // The agent's neighborhood, the limit and Hide drafts aren't in the text: they stay as they are, but drafted = yes is
      // Only drafts, which Hide would contradict.
      onChange(cleanQuery({ ...parsed, around: query.around, limit: query.limit, includeDrafts: parsed.drafted ? undefined : query.includeDrafts }));
    } catch (error) {
      if (!(error instanceof QueryTextError)) throw error;
      setProblem(error.message);
      setHelp(true);
      input.current?.focus();
      input.current?.setSelectionRange(error.at, error.at);
    }
  };

  return (
    // As wide as the room the view's tools leave, down to 12rem: when it's narrow, Query and Show are their icons alone.
    <InputGroup className="@container/query h-8 min-w-48 flex-1 bg-background">
      <InputGroupAddon className="gap-1.5 pl-1 has-[>button]:ml-0">
        <InputGroupButton size="xs" aria-pressed className="gap-1.5 px-2 text-foreground [&>svg:not([class*='size-'])]:size-4" title="Clear the filters and close the query line" onClick={onClose}>
          <TextCursorInput />
          <span className="@max-sm/query:sr-only">Query</span>
        </InputGroupButton>
        <span aria-hidden className="h-4 w-px bg-border" />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        aria-label="Query"
        aria-invalid={problem !== null}
        aria-describedby={problem ? "query-line-problem" : undefined}
        className="h-full font-mono text-xs md:text-xs"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        disabled={!names}
        placeholder="status = todo and (assignee = me or tag = urgent)"
        value={text}
        onChange={(event) => {
          setTyped({ text: event.target.value, over: written });
          setProblem(null);
          setHelp(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            show();
          } else if (event.key === "Escape" && (text !== "" || written !== "" || problem)) {
            // Only when there's something to clear: otherwise Escape is the page's, as everywhere.
            event.preventDefault();
            // Empty at once, and still empty when the view's own query has followed.
            setTyped({ text: "", over: written });
            setProblem(null);
            setHelp(false);
            onClear();
          }
        }}
      />
      <InputGroupAddon align="inline-end" className="gap-1 pr-1 has-[>button]:mr-0">
        <InputGroupButton size="xs" variant={dirty ? "secondary" : "ghost"} disabled={!names || !dirty} onClick={show} title="Show the view for this query (Enter)">
          <CornerDownLeft />
          <span className="@max-sm/query:sr-only">Show</span>
        </InputGroupButton>
        <Help problem={problem} open={help} onOpenChange={setHelp} />
      </InputGroupAddon>
      {problem && (
        // Read out when it comes, and what the line is described by, also with its popover closed.
        <p id="query-line-problem" role="alert" className="sr-only">
          {problem}
        </p>
      )}
    </InputGroup>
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
