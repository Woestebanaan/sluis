/**
 * A planning day picked from a calendar: shadcn's Date Picker, which is its Popover around its
 * Calendar (react-day-picker). Every date field is one: the details' dates, changed in place
 * (item-fields.tsx). PLAN.md, M20.
 *
 * A day goes in and comes out as "2026-11-19", never as a moment, so no time zone moves it.
 * Picking a day closes the calendar, Clear takes the date away, and Escape or a click outside
 * changes nothing. Weeks start on Monday, as the Planning view's do.
 *
 * The docs' Base UI page has `render` on the trigger; the Popover here is the Radix one the app
 * already has, so it's `asChild`. The Calendar is the same either way.
 */
import { useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { dateOfDay, dayOfDate } from "@/lib/format";

/**
 * The calendar, opening from `children` (one button). `value` is a day, or "" for none, and
 * `onChange` gets the same, only when it's another. With no day yet the calendar opens on
 * `openOn`'s month (the item's other date) rather than on today.
 */
export function DatePicker({
  label,
  value,
  onChange,
  openOn,
  children,
}: {
  /** What the calendar is called for a screen reader: "Start date". */
  label: string;
  value: string;
  onChange: (day: string) => void;
  openOn?: string | undefined;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const selected = dateOfDay(value);
  const choose = (day: string) => {
    setOpen(false);
    if (day !== value) onChange(day);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      {/* Where the window has no room for all of it, it scrolls inside rather than running off the screen. */}
      <PopoverContent
        aria-label={label}
        align="start"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
        // Focus goes to the day the arrow keys start from (the one day the calendar lets Tab reach: the day picked, else
        // today), not to the first button, a month arrow. The calendar's own autoFocus loses to a dialog's focus trap.
        onOpenAutoFocus={(event) => {
          const day = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('table button[tabindex="0"]');
          if (!day) return;
          event.preventDefault();
          day.focus();
        }}
      >
        <Calendar
          mode="single"
          // A click on the day that's picked keeps it; Clear is how a date goes away.
          required
          weekStartsOn={1}
          // Six weeks always, so the arrows stay under the pointer from month to month.
          fixedWeeks
          selected={selected}
          defaultMonth={selected ?? dateOfDay(openOn ?? "")}
          onSelect={(date) => choose(dayOfDate(date))}
        />
        {value !== "" && (
          <div className="border-t p-2">
            <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => choose("")}>
              Clear
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
