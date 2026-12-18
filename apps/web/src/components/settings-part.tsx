/**
 * A part of a section of the Settings page (PLAN.md milestone 28): a tool's settings under
 * Connections and under Mapping; a model's, the skills and the MCP servers under AI. Its heading sits on a line with how it's
 * doing beside it, and the page's menu lists it under its section and brings it into view
 * (settings-page.tsx, lib/settings-anchors.ts).
 */
import type { ReactNode } from "react";
import { ANCHOR, partAnchor } from "@/lib/settings-sections";

export function SettingsPart({
  section,
  part,
  title,
  name,
  badge,
  detail,
  children,
}: {
  /** The section it's in and its own key there: together where the menu finds it. */
  section: string;
  part: string;
  title: string;
  /** What the part is called for a screen reader, when that's more than its title: "Jira mapping". */
  name?: string;
  /** How it's doing, beside the title. */
  badge?: ReactNode;
  /** A line under the title. */
  detail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={partAnchor(section, part)} {...{ [ANCHOR]: "" }} aria-label={name ?? title} className="flex flex-col gap-4">
      <header className="flex flex-col gap-0.5 border-b pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          {badge}
        </div>
        {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      </header>
      {children}
    </section>
  );
}
