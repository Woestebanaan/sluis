/**
 * The Planning view's own switches, beside the filters in the filter bar (PLAN.md M20): how much
 * time a screen holds, the sprints' bands, the critical path, and whether items without dates
 * show. Each is in the view's address, named for what isn't the first look.
 */
import { planZoomSchema, type PlanZoom } from "@planner/core";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DAY_COUNT_LABELS, usePlanDays } from "@/lib/plan-settings";
import type { PlanSpec } from "@/lib/view-spec";

const ZOOM_LABELS: Record<PlanZoom, string> = { week: "Week", month: "Month", quarter: "Quarter" };
const ZOOM_TITLES: Record<PlanZoom, string> = { week: "Days, a few weeks on screen", month: "Weeks, a few months on screen", quarter: "Months, a year or more on screen" };

type Flag = "criticalPath" | "hideSprints" | "allItems";

function PlanSwitch({ id, label, title, checked, onChange }: { id: string; label: ReactNode; title: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border px-2.5 py-1" title={title}>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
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
        variant="outline"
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
          <ToggleGroupItem key={option} value={option} title={ZOOM_TITLES[option]} className="px-2.5">
            {ZOOM_LABELS[option]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <PlanSwitch id="plan-sprints" label="Sprints" title="Shows the sprints that have dates as bands behind the bars." checked={spec.hideSprints !== true} onChange={(on) => set("hideSprints", !on)} />
      <PlanSwitch
        id="plan-critical-path"
        label="Critical path"
        title={`Makes the chain of blocking links stand out that decides the last end date in view, or the selected item's. Room is counted in ${DAY_COUNT_LABELS[days].toLowerCase()} (Settings, Planning).`}
        checked={spec.criticalPath === true}
        onChange={(on) => set("criticalPath", on)}
      />
      <PlanSwitch
        id="plan-only-planned"
        label="Only planned items"
        title="Leaves out items without a start or end date that aren't in a sprint with dates. Their parents stay, to keep each item in its place."
        checked={spec.allItems !== true}
        onChange={(on) => set("allItems", !on)}
      />
    </>
  );
}
