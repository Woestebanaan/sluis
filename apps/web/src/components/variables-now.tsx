/**
 * What the variables a setting names are now (PLAN.md M38), in small lines under its control: the
 * control shows `${variable:name}`, as the setting's line does, and this says what's used. A file
 * of its own, since a setting's row and the Variables section (variable-settings.tsx) are each
 * built from the other's neighbours.
 */
import { Variable } from "lucide-react";
import { useVariables } from "@/lib/queries";

/** Nothing for one without a value: the setting's own problem says that. */
export function VariablesNow({ names }: { names: readonly string[] }) {
  const all = useVariables({ enabled: names.length > 0 }).data?.variables ?? [];
  const known = names.flatMap((name) => all.filter((variable) => variable.name === name && variable.value !== null));
  if (known.length === 0) return null;
  return (
    <ul aria-label="Variables in it" className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      {known.map((variable) => (
        <li key={variable.name} className="flex flex-wrap items-center gap-x-1.5">
          <Variable aria-hidden className="size-3.5 shrink-0" />
          <span className="font-mono">{variable.name}</span> is <span className="font-mono text-foreground wrap-anywhere">{variable.value}</span>
        </li>
      ))}
    </ul>
  );
}
