/**
 * One of the website's recordings of the app (PLAN.md section 15, "The product page"), made by
 * scripts/record.mjs: a silent video that repeats while it's in view, with its last frame as the
 * still. It plays by itself unless the system asks for less motion, and has a button to stop it
 * either way.
 */
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Each recording's size in pixels, so the page keeps its room before it has loaded. */
const SIZES = {
  graph: [1600, 1000],
  board: [1600, 1000],
  list: [1600, 1000],
  plan: [1600, 1000],
  draft: [1600, 1000],
  terminal: [1600, 1000],
  commands: [1600, 1000],
  connect: [1600, 1000],
  filter: [1600, 1000],
  create: [1600, 1000],
  model: [1600, 1000],
  shortcut: [1600, 1000],
  duplicates: [896, 1394],
  agent: [784, 1366],
} as const;

export type ClipName = keyof typeof SIZES;

/** `shows` says what happens in it, for who can't see it. */
export function Clip({ name, shows, className = "" }: { name: ClipName; shows: string; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [wanted, setWanted] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [inView, setInView] = useState(false);
  const [width, height] = SIZES[name];

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const watch = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting ?? false), { threshold: 0.25 });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    // A browser may refuse to play by itself, to save power: the still stays, and the button starts it.
    if (wanted && inView) element.play().catch(() => setWanted(false));
    else element.pause();
  }, [wanted, inView]);

  return (
    <div className={`relative overflow-hidden rounded-xl bg-[#0a0a0a] shadow-2xl ring-1 shadow-black/25 ring-black/20 dark:ring-white/15 ${className}`}>
      <video ref={video} className="block h-auto w-full" width={width} height={height} poster={`clips/${name}.webp`} src={`clips/${name}.webm`} preload="none" muted loop playsInline aria-label={shows} />
      <button
        type="button"
        onClick={() => setWanted(!wanted)}
        aria-label={wanted ? "Stop this recording" : "Play this recording"}
        className="absolute bottom-0 left-0 grid size-11 place-items-center text-white outline-offset-[-6px]"
      >
        <span className="grid size-7 place-items-center rounded-full bg-black/60 ring-1 ring-white/25">{wanted ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}</span>
      </button>
    </div>
  );
}
