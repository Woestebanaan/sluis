/**
 * The bug report's screenshot, to hide and mark parts of where it shows in the report (PLAN.md
 * section 15, "Reporting a bug"; components/bug-report.tsx): a small row of tools over it, and a
 * drag on it draws a box. Hide, the first choice, is black, over what shouldn't be shared; Mark
 * is a red frame around the problem. Ctrl/⌘+Z takes the last one away (the report's dialog
 * does, while no field has the focus), and Retake starts again without any; the report's own
 * buttons for the screenshot sit in the row's right corner. The boxes are in the
 * image's own pixels (lib/screenshot-boxes.ts), drawn over it here, and burnt into the PNG only
 * when it's copied (`withBoxes` in lib/screenshot.ts).
 */
import { Square, SquareDashed } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { boxBetween, frameOf, inDrawingOrder, MARK_COLOR, markWidth, type Box, type BoxKind, type Point, type Size } from "@/lib/screenshot-boxes";

/** The boxes as SVG, in the image's pixels: every Hide, then every Mark. */
function Boxes({ boxes, image }: { boxes: readonly Box[]; image: Size }) {
  const stroke = markWidth(image.width);
  return (
    <>
      {inDrawingOrder(boxes).map((box, index) => {
        if (box.kind === "hide") return <rect key={index} x={box.x} y={box.y} width={box.width} height={box.height} fill="#000000" />;
        const frame = frameOf(box, image.width);
        return <rect key={index} x={frame.x} y={frame.y} width={frame.width} height={frame.height} fill="none" stroke={MARK_COLOR} strokeWidth={stroke} />;
      })}
    </>
  );
}

/** As high as half the window at most, so the report's fields stay in sight above and below it. */
const TALLEST = 0.5;

interface EditorProps {
  url: string;
  image: Size;
  /** What the screenshot is, for a screen reader. */
  alt: string;
  boxes: readonly Box[];
  onBoxes: (boxes: Box[]) => void;
  /** Buttons for the screenshot as a whole, in the right corner of the row of tools. */
  actions?: ReactNode;
}

export function ScreenshotEditor({ url, image, alt, boxes, onBoxes, actions }: EditorProps) {
  const [kind, setKind] = useState<BoxKind>("hide");
  const hides = boxes.filter((box) => box.kind === "hide").length;
  const marks = boxes.length - hides;
  const counted = [hides > 0 && `${hides} hidden`, marks > 0 && `${marks} marked`].filter(Boolean).join(", ");

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <ToggleGroup type="single" variant="outline" size="sm" value={kind} onValueChange={(value) => value && setKind(value as BoxKind)} aria-label="What a drag on the screenshot draws">
          <ToggleGroupItem value="hide" className="h-6 min-w-6 gap-1 px-2 text-xs [&_svg]:size-3">
            <Square className="fill-current" aria-hidden />
            Hide
          </ToggleGroupItem>
          <ToggleGroupItem value="mark" className="h-6 min-w-6 gap-1 px-2 text-xs [&_svg]:size-3">
            <SquareDashed style={{ color: MARK_COLOR }} aria-hidden />
            Mark
          </ToggleGroupItem>
        </ToggleGroup>
        {/* How many boxes there are, for a screen reader only: the boxes themselves show it. */}
        <span className="sr-only" role="status" aria-label="Boxes on the screenshot">
          {counted}
        </span>
        <div className="ml-auto flex items-center gap-0.5">{actions}</div>
      </div>
      <Stage url={url} image={image} alt={alt} boxes={boxes} kind={kind} onAdd={(box) => onBoxes([...boxes, box])} />
    </div>
  );
}

interface StageProps {
  url: string;
  image: Size;
  alt: string;
  boxes: readonly Box[];
  kind: BoxKind;
  onAdd: (box: Box) => void;
}

/** The screenshot as wide as the report, and the drawing on it. */
function Stage({ url, image, alt, boxes, kind, onAdd }: StageProps) {
  const room = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Size>();
  const [drag, setDrag] = useState<{ from: Point; to: Point }>();

  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    const place = () => {
      const scale = Math.min(element.clientWidth / image.width, (window.innerHeight * TALLEST) / image.height);
      setFit(scale > 0 ? { width: Math.floor(image.width * scale), height: Math.floor(image.height * scale) } : undefined);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [image.width, image.height]);

  /** Where the pointer is, in the image's pixels. */
  const pointOf = (event: PointerEvent<SVGSVGElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - bounds.left) * image.width) / bounds.width, y: ((event.clientY - bounds.top) * image.height) / bounds.height };
  };
  const drawn = drag && boxBetween(kind, drag.from, drag.to, image);
  const stroke = markWidth(image.width);

  return (
    // Nothing here is selected by a drag: WebKit (the app's window on a Mac and Linux) selected the whole screenshot, blue.
    <div ref={room} className="flex w-full justify-center select-none">
      {fit && (
        // Takes the focus on a press, since the press is cancelled: Ctrl/⌘+Z then takes the last box away, not a field's text.
        <div ref={stage} tabIndex={-1} className="relative overflow-hidden rounded-md border outline-none" style={{ width: fit.width, height: fit.height }}>
          <img src={url} alt={alt} className="absolute inset-0 size-full select-none" draggable={false} />
          <svg
            viewBox={`0 0 ${image.width} ${image.height}`}
            className="absolute inset-0 size-full cursor-crosshair touch-none"
            role="img"
            aria-label={`The screenshot to draw on: drag to ${kind === "hide" ? "hide a part" : "mark a part"}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              // Cancelled, so the press starts no selection and no dragging of the image.
              event.preventDefault();
              stage.current?.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              const at = pointOf(event);
              setDrag({ from: at, to: at });
            }}
            onPointerMove={(event) => {
              if (!drag) return;
              const to = pointOf(event);
              setDrag((current) => current && { ...current, to });
            }}
            onPointerUp={(event) => {
              if (!drag) return;
              const box = boxBetween(kind, drag.from, pointOf(event), image);
              setDrag(undefined);
              if (box) onAdd(box);
            }}
            onPointerCancel={() => setDrag(undefined)}
          >
            <Boxes boxes={boxes} image={image} />
            {drawn && (
              <rect
                x={drawn.x}
                y={drawn.y}
                width={drawn.width}
                height={drawn.height}
                fill={kind === "hide" ? "#000000" : "none"}
                fillOpacity={kind === "hide" ? 0.6 : undefined}
                stroke={kind === "hide" ? "#ffffff" : MARK_COLOR}
                strokeWidth={stroke}
                strokeDasharray={kind === "hide" ? `${stroke * 2}` : undefined}
              />
            )}
          </svg>
        </div>
      )}
    </div>
  );
}
