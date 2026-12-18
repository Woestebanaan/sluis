/**
 * What a message to the agent can start with, over the message box while I type a / (PLAN.md M29;
 * lib/agent-commands.ts): /clear, and the skills that are on, each with what it does. The arrows
 * pick one and Enter or Tab puts it in the box, as a click does; Escape closes the list. The box
 * keeps the focus, so it names the list and the one that's picked (agent-sidebar.tsx).
 */
import { useEffect, useRef } from "react";
import type { Offer } from "@/lib/agent-commands";
import { cn } from "@/lib/utils";

export const offerId = (list: string, name: string): string => `${list}-${name}`;

export function CommandOffers({ id, offers, picked, onPick }: { id: string; offers: readonly Offer[]; picked: string; onPick: (name: string) => void }) {
  const at = useRef<HTMLLIElement>(null);
  // A block, not an expression: newer browsers return a Promise from scrollIntoView, and an effect may only return a function.
  useEffect(() => {
    void at.current?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <ul id={id} role="listbox" aria-label="Start with" className="max-h-56 overflow-y-auto rounded-lg border bg-popover p-1 text-sm shadow-md">
      {offers.map((offer) => (
        <li
          key={offer.name}
          ref={offer.name === picked ? at : undefined}
          id={offerId(id, offer.name)}
          role="option"
          aria-selected={offer.name === picked}
          className={cn("flex cursor-pointer flex-col rounded-md px-2 py-1 hover:bg-accent", offer.name === picked && "bg-accent")}
          // Before the box loses the focus.
          onPointerDown={(event) => {
            event.preventDefault();
            onPick(offer.name);
          }}
        >
          <span className="font-mono text-xs leading-5 font-medium">/{offer.name}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{offer.words}</span>
        </li>
      ))}
    </ul>
  );
}
