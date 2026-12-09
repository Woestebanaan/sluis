/**
 * One dashed line for a link between two cards on the graph, with what kind of link it is
 * halfway along and an arrow at the card it points to (relation-lines.ts says where it runs).
 * The selected card's lines stand out; a link a draft adds is amber, like the drafts' outline.
 * Hovering the line or its label says which items it links, and anything more about it.
 */
import { BaseEdge, EdgeLabelRenderer, useInternalNode, type EdgeProps } from "@xyflow/react";
import { cn } from "cn";
import { memo } from "react";
import { relationPath, type RelationFlowEdge } from "./relation-lines";

export const RelationEdge = memo(function RelationEdge({ id, source, target, data }: EdgeProps<RelationFlowEdge>) {
  // The cards' places as they are now, so a line follows a card while it's dragged.
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  if (!from || !to || !data) return null;
  const line = relationPath(from.internals.positionAbsolute, to.internals.positionAbsolute, data.directed);
  const color = data.draft ? "text-amber-500" : data.active ? "text-primary" : "text-muted-foreground";
  return (
    <>
      <g className={color} data-relation={id}>
        <title>{data.title}</title>
        <BaseEdge
          id={id}
          path={line.path}
          interactionWidth={12}
          style={{ stroke: "currentColor", strokeWidth: data.active ? 2 : 1.25, strokeDasharray: "6 4", opacity: data.active || data.draft ? 1 : 0.8 }}
        />
        {line.arrow && <path d={line.arrow} fill="currentColor" />}
      </g>
      <EdgeLabelRenderer>
        <div
          className={cn(
            "nodrag nopan pointer-events-auto absolute rounded-sm border bg-card px-1 text-[10px] leading-4 whitespace-nowrap",
            color,
            data.active && "border-primary/60 font-medium",
            data.draft && "border-dashed border-amber-500/80",
          )}
          style={{ transform: `translate(-50%, -50%) translate(${line.labelX}px, ${line.labelY}px)` }}
          title={data.title}
          data-relation-label={id}
        >
          {data.label}
        </div>
      </EdgeLabelRenderer>
    </>
  );
});
