/**
 * Around every page: the changes flow, with its conflict dialog, and questions for the agent from
 * the command menu. The layout is _site.tsx.
 */
import { createRootRoute, Link, Outlet } from "@tanstack/react-router";
import { ProblemNotice } from "@/components/problem-notice";
import { BareTitleBar } from "@/components/window-buttons";
import { Button } from "@/components/ui/button";
import { AskAgentProvider } from "@/lib/ask-agent";
import { ChangesProvider } from "@/lib/changes";
import { errorMessage } from "@/lib/format";

// These two have no top bar: in the app's own window a bare one keeps the window movable, and closable on Windows.
function NotFound() {
  return (
    <>
      <BareTitleBar />
      <ProblemNotice title="There's nothing at this address.">
        <Button asChild variant="outline" size="sm">
          <Link to="/">Open your last view</Link>
        </Button>
      </ProblemNotice>
    </>
  );
}

function Root() {
  return (
    <ChangesProvider>
      {/* The command menu can ask the agent, in its sidebar. */}
      <AskAgentProvider>
        <Outlet />
      </AskAgentProvider>
    </ChangesProvider>
  );
}

export const Route = createRootRoute({
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: ({ error }) => (
    <>
      <BareTitleBar />
      <ProblemNotice title="Something went wrong on this page.">
        <p>{errorMessage(error, "Reloading usually sorts this out.")}</p>
        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      </ProblemNotice>
    </>
  ),
});
