/**
 * A kind of terminal tested, under the kind in Settings › Terminals (PLAN.md M33, "A kind tested,
 * on my click"). From the settings alone, what it needs that its network won't let through: the
 * addresses its config files name and its list's entries (`kindAddressChecks`), which is nothing
 * on a cluster known not to hold a terminal to its network. On my click, Test
 * it: a small container on a cluster I switched on, with the kind's network, looks the names up
 * and tries each address (POST /api/terminals/kinds/test). No secret goes in. Its last test on
 * each cluster is kept and shown with when, and the agent reads it with the settings.
 */
import { type ClusterRow, isLoopback, kindAddressChecks, kindAddressLabel, type KindTest, kindTestIsCurrent, kindTestNotHeldWords, kindTriedWords, type TerminalProfile } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useKindTests, useTerminalClusters } from "@/lib/queries";

const AMBER = "text-amber-700 dark:text-amber-400";

/** What a test found, each address with where it's named and what came of it. */
function Found({ test, kind }: { test: KindTest; kind: TerminalProfile }) {
  if (test.said) return <p className={`text-xs ${AMBER}`}>Couldn&apos;t test it on {test.context}: {test.said}</p>;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p className="text-muted-foreground">
        Tested on {test.context}, {dateTime(test.at)}.{kindTestIsCurrent(test, kind) ? "" : " Its network or addresses changed since: test it again."}
      </p>
      {test.tried.length === 0 ? (
        <p className="text-muted-foreground">It names no address to try: no config file names one, and its network lists none.</p>
      ) : (
        <ul aria-label={`What the test of ${kind.name} found`} className="flex flex-col gap-0.5">
          {test.tried.map((tried) => (
            <li key={kindAddressLabel(tried)} className={tried.result === "reached" || (tried.result === "not-tried" && !isLoopback(tried.host)) ? "" : AMBER}>
              <code className="font-mono">{kindAddressLabel(tried)}</code> <span className="text-muted-foreground">from {tried.from.join(" and ")}</span>: {kindTriedWords(tried, test.network)}.
            </li>
          ))}
        </ul>
      )}
      {test.held === false && <p className={AMBER}>{kindTestNotHeldWords(test.context)}</p>}
    </div>
  );
}

export function KindTestPart({ kind }: { kind: TerminalProfile }) {
  const clusters = (useTerminalClusters().data?.contexts ?? []).filter((row) => row.enabled && !row.moved);
  const [chosen, setChosen] = useState<string>();
  const context: ClusterRow | undefined = clusters.find((row) => row.name === chosen) ?? clusters.find((row) => row.state === "ready") ?? clusters[0];
  const client = useQueryClient();
  const tests = useKindTests().data ?? [];
  const test = useMutation({
    mutationFn: api.testKind,
    onSuccess: (found) => client.setQueryData<KindTest[]>(queryKeys.kindTests, (all = []) => [...all.filter((one) => !(one.kind === found.kind && one.context === found.context && one.server === found.server)), found]),
  });
  const checks = kindAddressChecks(kind.files, kind, context?.network?.held).filter((check) => check.verdict === "blocked" || check.verdict === "itself");
  const last = context && tests.find((one) => one.kind === kind.name && one.context === context.name && one.server === context.server);
  const testing = test.isPending && test.variables.kind === kind.name;

  return (
    <div className="flex flex-col gap-1.5">
      {checks.map((check) => (
        <p key={kindAddressLabel(check)} className={`text-xs ${AMBER}`}>
          <code className="font-mono">{kindAddressLabel(check)}</code> <span className="text-muted-foreground">from {check.from.join(" and ")}</span>: {check.words}
        </p>
      ))}
      {context ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {clusters.length > 1 && (
            <Select value={context.name} onValueChange={setChosen}>
              <SelectTrigger size="sm" aria-label={`${kind.name}: cluster to test it on`} className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {clusters.map((row) => (
                  <SelectItem key={row.name} value={row.name}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button type="button" size="xs" variant="outline" disabled={testing} onClick={() => test.mutate({ kind: kind.name, context: { name: context.name, server: context.server } })}>
            {last ? "Test again" : "Test it"}
            {clusters.length > 1 ? "" : ` on ${context.name}`}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Switch a cluster on, above, to test it there.</p>
      )}
      {testing ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 aria-hidden className="size-3 animate-spin" />
          Trying its addresses from a test container on {context?.name}…
        </p>
      ) : (
        <>
          <Problem text={test.isError && test.variables.kind === kind.name ? errorMessage(test.error) : null} />
          {last && <Found test={last} kind={kind} />}
        </>
      )}
    </div>
  );
}
