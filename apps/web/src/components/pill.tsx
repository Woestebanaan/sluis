/**
 * A field with its buttons inside: the agent's message box. One rounded box with the field and
 * its round buttons (Send, Stop, the eye), so they're part of the field instead of beside it.
 */
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The box: rounded, ringed while its field has focus. */
export function FieldPill({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-h-12 rounded-3xl border bg-background pr-0.5 shadow-xs has-[:is(input,textarea):focus]:border-ring has-[:is(input,textarea):focus]:ring-[3px] has-[:is(input,textarea):focus]:ring-ring/50 dark:bg-input/30",
        className,
      )}
      {...props}
    />
  );
}
