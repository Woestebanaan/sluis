import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { raiseMark } from "./components/nav-history";
import { ApiError } from "./lib/api";
import { noteError, watchErrors } from "./lib/recent-errors";
import { listenForOpen } from "./lib/shell-open";
import { routeTree } from "./routeTree.gen";
import "./index.css";

// What went wrong in this window lately, for a bug report's technical details (components/bug-report.tsx).
watchErrors(window);

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => noteError(error) }),
  mutationCache: new MutationCache({ onError: (error) => noteError(error) }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Live updates refresh what changed, so returning to the tab doesn't need to.
      refetchOnWindowFocus: false,
      // A request sluis refused won't go better the second time. Only one that got no answer might.
      retry: (failures, error) => failures < 2 && error instanceof ApiError && error.status === 0,
      // The backend is on this machine: the machine's network says nothing about it, so nothing
      // waits for "online". A request that gets no answer fails and says so, and its view offers
      // Try again.
      networkMode: "always",
      refetchOnReconnect: false,
    },
    // A change is never kept to go out later (hard rule 1): it fails now.
    mutations: { networkMode: "always" },
  },
});

// The Planning view places its own chart: on today, on the selected item's bar, and where it was
// when the zoom changes. The router putting the old place back would undo that.
const router = createRouter({ routeTree, defaultPreload: false, scrollRestoration: ({ location }) => !location.pathname.startsWith("/views/plan") });

// The arrows' mark follows every entry, even while the top bar is away: the root's not-found and
// error pages replace the layout, and a push missed there leaves the mark high with nothing ahead
// of it when the bar comes back (components/nav-history.tsx). It starts where the app opened, so
// a back taken from a page without the bar — a reload there, then the browser's own back — still
// finds the page it left lying forward.
raiseMark(router.history.location.state.__TSR_index, true);
router.history.subscribe(({ location, action }) => raiseMark(location.state.__TSR_index, action.type === "PUSH"));

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// A click on one of sluis's notifications, in the desktop app's window: the shell says where to go (PLAN.md M27, step 8).
listenForOpen(window, (where) => void ("terminal" in where ? router.navigate({ to: "/terminals", search: { terminal: where.terminal } }) : router.navigate({ to: "/", search: where })));

// Follow the system's light or dark setting.
const scheme = window.matchMedia("(prefers-color-scheme: dark)");
const applyScheme = () => document.documentElement.classList.toggle("dark", scheme.matches);
applyScheme();
scheme.addEventListener("change", applyScheme);

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no element with the id root.");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
