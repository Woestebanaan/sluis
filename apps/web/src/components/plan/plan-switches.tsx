/**
 * The Planning view's own switches, in the chart's toolbar (PLAN.md M20): how much time a screen
 * holds, and under "Options" the sprints' bands, the critical path, and whether items without
 * dates show. Each is in the view's address, named for what isn't the first look.
 */
import { planZoomSchema, type PlanZoom } from "@planner/core";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DAY_COUNT_LABELS, usePlanDays } from "@/lib/plan-settings";
import type { PlanSpec } from "@/lib/view-spec";

const ZOOM_LABELS: Record<PlanZoom, string> = { week: "Week", month: "Month", quarter: "Quarter" };
const ZOOM_TITLES: Record<PlanZoom, string> = { week: "Days, a few weeks on screen", month: "Weeks, a few months on screen", quarter: "Months, a year or more on screen" };

type Flag = "criticalPath" | "hideSprints" | "allItems";

function PlanSwitch({ id, label, says, checked, onChange }: { id: string; label: string; says: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-md px-2 py-1.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Label htmlFor={id} className="text-sm font-normal">
          {label}
        </Label>
        <p id={`${id}-says`} className="text-xs text-muted-foreground">
          {says}
        </p>
      </div>
      <Switch id={id} size="sm" className="mt-1" checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-says`} />
    </div>
  );
}

export function PlanSwitches({ spec, onChange }: { spec: PlanSpec; onChange: (spec: PlanSpec) => void }) {
  const [days] = usePlanDays();
  /** A switch that's off leaves the address. */
  const set = (flag: Flag, on: boolean) => {
    const { [flag]: _was, ...rest } = spec;
    onChange(on ? { ...rest, [flag]: true } : rest);
  };
  const zoom = spec.zoom ?? "month";
  return (
    <>
      <ToggleGroup
        type="single"
        size="sm"
        value={zoom}
        aria-label="Zoom"
        className="mx-1"
        onValueChange={(value) => {
          const next = planZoomSchema.safeParse(value);
          if (!next.success) return;
          const { zoom: _zoom, ...rest } = spec;
          onChange(next.data === "month" ? rest : { ...rest, zoom: next.data });
        }}
      >
        {planZoomSchema.options.map((option) => (
          <ToggleGroupItem key={option} value={option} title={ZOOM_TITLES[option]} className="h-7 px-2">
            {ZOOM_LABELS[option]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2" title="What the chart shows: sprints, the critical path, items without dates">
            <SlidersHorizontal />
            Options
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-1">
          <PlanSwitch id="plan-sprints" label="Sprints" says="The sprints that have dates, as bands behind the bars." checked={spec.hideSprints !== true} onChange={(on) => set("hideSprints", !on)} />
          <PlanSwitch
            id="plan-critical-path"
            label="Critical path"
            says={`The chain of blocking links that decides the last end date in view, or the selected item's. Room is counted in ${DAY_COUNT_LABELS[days].toLowerCase()}.`}
            checked={spec.criticalPath === true}
            onChange={(on) => set("criticalPath", on)}
          />
          <PlanSwitch
            id="plan-only-planned"
            label="Only planned items"
            says="Leaves out items without a start or end date that aren't in a sprint with dates."
            checked={spec.allItems !== true}
            onChange={(on) => set("allItems", !on)}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}
