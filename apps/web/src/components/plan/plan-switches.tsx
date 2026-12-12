/**
 * The Planning view's own switches, in the chart's toolbar on the filter bar's line (PLAN.md M20,
 * components/view-tools.tsx): how much time a screen holds, and under "Options" the sprints'
 * bands, the critical path, and whether items without dates show. Each is in the view's address,
 * named for what isn't the first look.
 */
import { planZoomSchema, type PlanZoom } from "@planner/core";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { OptionSwitch, ViewOptions } from "@/components/view-tools";
import { DAY_COUNT_LABELS, usePlanDays } from "@/lib/plan-settings";
import type { PlanSpec } from "@/lib/view-spec";

const ZOOM_LABELS: Record<PlanZoom, string> = { week: "Week", month: "Month", quarter: "Quarter" };
const ZOOM_TITLES: Record<PlanZoom, string> = { week: "Days, a few weeks on screen", month: "Weeks, a few months on screen", quarter: "Months, a year or more on screen" };

type Flag = "criticalPath" | "hideSprints" | "allItems";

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
        onValueChange={(value) => {
          const next = planZoomSchema.safeParse(value);
          if (!next.success) return;
          const { zoom: _zoom, ...rest } = spec;
          onChange(next.data === "month" ? rest : { ...rest, zoom: next.data });
        }}
      >
        {planZoomSchema.options.map((option) => (
          <ToggleGroupItem key={option} value={option} title={ZOOM_TITLES[option]} className="px-2">
            {ZOOM_LABELS[option]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ViewOptions title="What the chart shows: sprints, the critical path, items without dates">
        <OptionSwitch id="plan-sprints" label="Sprints" says="The sprints that have dates, as bands behind the bars." checked={spec.hideSprints !== true} onChange={(on) => set("hideSprints", !on)} />
        <OptionSwitch
          id="plan-critical-path"
          label="Critical path"
          says={`The chain of blocking links that decides the last end date in view, or the selected item's. Room is counted in ${DAY_COUNT_LABELS[days].toLowerCase()}.`}
          checked={spec.criticalPath === true}
          onChange={(on) => set("criticalPath", on)}
        />
        <OptionSwitch
          id="plan-only-planned"
          label="Only planned items"
          says="Leaves out items without a start or end date that aren't in a sprint with dates."
          checked={spec.allItems !== true}
          onChange={(on) => set("allItems", !on)}
        />
      </ViewOptions>
    </>
  );
}
