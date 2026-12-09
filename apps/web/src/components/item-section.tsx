/** One category of an item's details (components/item-details.tsx), with its title and count. */
import type { ReactNode } from "react";

/** One category. They show one at a time, so there's no frame around it. `keep`: Keep, while a draft changes it. */
export function Section({ title, count, keep, children }: { title: string; count?: number; keep?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="flex items-baseline gap-1.5 text-sm font-semibold">
        {title}
        {count !== undefined && <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
        {keep && <span className="self-center">{keep}</span>}
      </h3>
      {children}
    </section>
  );
}
