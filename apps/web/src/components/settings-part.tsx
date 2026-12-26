/**
 * A part of a section of the Settings page (PLAN.md milestone 28): a tool's settings under
 * Connections and under Mapping; a model's, the skills and the MCP servers under AI. Its heading sits on a line with how it's
 * doing beside it, and the page's menu lists it under its section and brings it into view
 * (settings-page.tsx, lib/settings-sections.ts). Its key is the second part of the ids of the
 * settings in it, and its title is core's (SETTING_PARTS, M36): the same words as the command
 * bar's and settings.jsonc's headings. A connection's part is keyed by the connection's name and
 * called what the connection is (M40). A note above a section's parts is here too (Note).
 */
import { partTitle, type SettingSection } from "@planner/core";
import type { ReactNode } from "react";
import { ANCHOR, partAnchor } from "@/lib/settings-sections";

/** A note above a section's parts: that it runs on sample data, or that nothing is connected yet. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border bg-muted/50 p-3 text-sm">{children}</p>;
}

export function SettingsPart({
  section,
  part,
  title: given,
  name,
  badge,
  detail,
  children,
}: {
  /** The section it's in and its own key there: together where the menu finds it, and its title. */
  section: SettingSection;
  part: string;
  /** Its title, when that isn't core's for the part: what a connection is called. */
  title?: string;
  /** What the part is called for a screen reader, when that's more than its title: "Jira mapping". */
  name?: string;
  /** How it's doing, beside the title. */
  badge?: ReactNode;
  /** A line under the title. */
  detail?: ReactNode;
  children: ReactNode;
}) {
  const title = given ?? partTitle(section, part);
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
