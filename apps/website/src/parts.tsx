/**
 * What the website's two pages share (PLAN.md section 15, "The product page"): the addresses they
 * link to, the bar at the top, the links at the bottom, a key and a block of commands.
 */
import type { ReactNode } from "react";
import logo from "../../../docs/logo.svg";

export const REPOSITORY = "https://github.com/smeding-cloud/sluis";
export const WIDTH = "mx-auto w-full max-w-[1240px]";

/** `home` is the product page's address, seen from the page this is on: nothing on that page itself. */
export function Bar({ home }: { home: "" | "index.html" }) {
  return (
    <nav aria-label="Site" className={`${WIDTH} flex h-20 items-center gap-x-6 text-[15px] font-medium max-sm:gap-x-4`}>
      <a href={`${home}#top`} className="mr-auto flex items-center gap-2.5 text-xl font-bold tracking-tight">
        <img src={logo} alt="" className="size-9 rounded-[9px] ring-1 ring-cream/40" />
        sluis
      </a>
      <a href="guides.html" aria-current={home ? "page" : undefined} className="py-3 hover:underline aria-[current]:underline aria-[current]:underline-offset-4">
        Guides
      </a>
      <a href={`${home}#source`} className="py-3 hover:underline">
        Source
      </a>
      <a href={`${home}#download`} className="py-3 hover:underline">
        Download
      </a>
    </nav>
  );
}

export function BottomLinks() {
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-2 border-t border-cream/35 pt-3 text-[15px]">
      <a href={REPOSITORY} className="py-2 underline-offset-4 hover:underline">
        Source on GitHub
      </a>
      <a href="guides.html" className="py-2 underline-offset-4 hover:underline">
        Guides
      </a>
      <a href={`${REPOSITORY}/blob/main/CHANGELOG.md`} className="py-2 underline-offset-4 hover:underline">
        What's new
      </a>
      <a href={`${REPOSITORY}/issues`} className="py-2 underline-offset-4 hover:underline">
        Issues
      </a>
      <p className="py-2 sm:ml-auto">Recorded in the app, on made-up work items and a scripted model.</p>
    </div>
  );
}

export function Key({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-8 min-w-8 place-items-center rounded-md border border-b-2 border-line bg-page px-2 font-sans text-sm font-medium">{children}</kbd>;
}
