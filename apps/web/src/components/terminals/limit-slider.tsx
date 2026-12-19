/**
 * The most a pod's terminal may use of one thing, its memory or its processors, as a slider with
 * its number beside it (PLAN.md M31; 2026-12-19: "make the memory and processor limits a slider
 * based on the kubernetes limits"). The slider ends where the clusters I switched on do (core's
 * `limitScale`), and the number can be typed past it, since a quota can be raised. Moving the
 * slider types in the field, and both save as a field does: when I let go of it, or leave it.
 *
 * It's Radix's slider with the looks of shadcn/ui's, whose own component has no way to give its
 * thumb a name for a screen reader.
 */
import type { LimitScale } from "@planner/core";
import { Slider } from "radix-ui";
import { useRef } from "react";
import { draftKeys, useDraftText } from "@/components/setting-row";
import { Input } from "@/components/ui/input";

const NO_LIMIT = "No limit";

/** `empty` is what counts while nothing is set; without one that's no limit, which is then the slider's last place. */
export function LimitSlider({ label, value, unit, empty, scale, onSave }: { label: string; value: number | undefined; unit: string; empty?: number; scale: LimitScale; onSave: (value: number | undefined) => void }) {
  const stored = value === undefined ? "" : String(value);
  const draft = useDraftText(stored);
  // What the slider was moved to last: letting go can come before the page has drawn it.
  const moved = useRef<string>(undefined);

  const { step } = scale;
  const most = Math.max(scale.most, value ?? 0);
  const end = empty === undefined ? most + step : most;
  const number = Number(draft.text.trim().replace(",", "."));
  const at = draft.text.trim() !== "" && number > 0 ? Math.min(Math.max(number, step), most) : Math.min(empty ?? end, end);

  const commit = (text: string) => {
    moved.current = undefined;
    const typed = text.trim().replace(",", ".");
    if (typed === stored) return draft.settle(stored);
    if (typed !== "" && !(Number.isFinite(Number(typed)) && Number(typed) > 0)) return draft.settle(stored);
    draft.settle(typed);
    onSave(typed === "" ? undefined : Number(typed));
  };
  const letGo = () => {
    if (moved.current !== undefined) commit(moved.current);
  };

  return (
    <div className="flex items-center gap-3">
      <Slider.Root
        data-slot="slider"
        min={step}
        max={end}
        step={step}
        value={[at]}
        className="relative flex w-full max-w-64 touch-none items-center select-none"
        onValueChange={([to = at]) => {
          moved.current = to > most ? "" : String(to);
          draft.type(moved.current);
        }}
        onPointerUp={letGo}
        onKeyUp={letGo}
        onBlur={letGo}
      >
        <Slider.Track data-slot="slider-track" className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
          <Slider.Range data-slot="slider-range" className="absolute h-full bg-primary" />
        </Slider.Track>
        <Slider.Thumb
          data-slot="slider-thumb"
          aria-label={`${label}, slider`}
          aria-valuetext={at > most ? NO_LIMIT : `${at}${unit}`}
          className="block size-4 shrink-0 rounded-full border border-primary bg-white shadow-sm ring-ring/50 transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden"
        />
      </Slider.Root>
      <Input
        aria-label={label}
        inputMode="decimal"
        value={draft.text}
        placeholder={empty === undefined ? NO_LIMIT : String(empty)}
        autoComplete="off"
        className="h-8 w-20 shrink-0 md:text-sm"
        onChange={(event) => draft.type(event.target.value)}
        onBlur={() => commit(draft.text)}
        onKeyDown={draftKeys(() => commit(draft.text), () => draft.settle(stored))}
      />
      {unit && <span className="text-xs text-muted-foreground">{unit.trim()}</span>}
    </div>
  );
}
