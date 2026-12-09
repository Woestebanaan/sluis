/**
 * The app's layout (PLAN.md section 15): the top bar, the menu on the left, the page, and the
 * details and the agent's sidebars on the right; the agent's only while AI is on (Settings, under
 * AI). A layout route without a path of its own, so the views and the activity keep their URLs.
 */
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useEffect, useRef, type RefObject } from "react";
import { AgentSidebar } from "@/components/agent-sidebar";
import { DetailsProvider, DetailsSidebar } from "@/components/details-sidebar";
import { NavMenu } from "@/components/nav-menu";
import { CollapseOnEscape } from "@/components/resizable-sidebar";
import { StatusBanners } from "@/components/status-banners";
import { TopBar } from "@/components/top-bar";
import { Toaster } from "@/components/ui/toast";
import { WhatsNew } from "@/components/whats-new";
import { useAiOn } from "@/lib/queries";

export const Route = createFileRoute("/_site")({ component: SiteLayout });

/** Keeps toasts at the bottom right of the page, beside the details and the agent rather than over them (index.css). */
function useToastsBesideThePage(page: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = page.current;
    if (!element) return;
    const place = () => document.documentElement.style.setProperty("--toast-right", `${Math.max(0, Math.round(window.innerWidth - element.getBoundingClientRect().right))}px`);
    // The page narrows when either sidebar opens, and while one is dragged wider.
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.documentElement.style.removeProperty("--toast-right");
    };
  }, [page]);
}

/** Escape collapses the details first, then the agent (the sidebars' names). */
const ESCAPE_ORDER = ["details", "agent"] as const;

function SiteLayout() {
  const page = useRef<HTMLElement>(null);
  useToastsBesideThePage(page);
  const ai = useAiOn();
  return (
    <CollapseOnEscape order={ESCAPE_ORDER}>
      <DetailsProvider className="h-dvh min-h-0 min-w-0 flex-col">
        <TopBar />
        <StatusBanners />
        <div className="flex min-h-0 min-w-0 flex-1">
          {/* The menu: the views and the activity, as icons. */}
          <NavMenu />
          {/* On a narrow window, the page keeps some room, and the sidebars give way (resizable-sidebar.tsx). */}
          <main ref={page} className="flex min-h-0 min-w-[min(20rem,30%)] flex-1 flex-col">
            <Outlet />
          </main>
          {/* The selected item's details, then the agent, on every page: each a strip on the edge when collapsed. The details aren't there at all while nothing is selected, the agent while AI is off. */}
          <DetailsSidebar />
          {ai && <AgentSidebar />}
        </div>
        {/* Toasts for every change, from the changes flow. Inside the details' provider, so a toast can open an item there. */}
        <Toaster limit={4} />
        {/* Once, on a new version's first start; and from the command menu. */}
        <WhatsNew />
      </DetailsProvider>
    </CollapseOnEscape>
  );
}
