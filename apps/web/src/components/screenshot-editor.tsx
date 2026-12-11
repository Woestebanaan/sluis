/**
 * Hide or mark parts of a bug report's screenshot (PLAN.md section 15, "Reporting a bug"): a
 * dialog over the report, as large as the window, with the screenshot fitted in it. A drag draws
 * a box: Hide, black, over what shouldn't be shared, or Mark, a red frame around the problem.
 * Undo (or Ctrl/⌘+Z) takes the last one away. The boxes are in the image's own pixels
 * (lib/screenshot-boxes.ts), drawn over it here and in the report, and burnt into the PNG only
 * when it's copied (`withBoxes` in lib/screenshot.ts).
 */
import { Square, SquareDashed, Undo2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { boxBetween, frameOf, inDrawingOrder, MARK_COLOR, markWidth, type Box, type BoxKind, type Point, type Size } from "@/lib/screenshot-boxes";
import { cn } from "@/lib/utils";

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

interface AnnotatedImageProps {
  url: string;
  image: Size;
  boxes: readonly Box[];
  alt: string;
  className?: string;
}

/** The screenshot with its boxes over it, as the report shows it. */
export function AnnotatedImage({ url, image, boxes, alt, className }: AnnotatedImageProps) {
  return (
    <div className={cn("relative overflow-hidden rounded-md border", className)}>
      <img src={url} alt={alt} className="block h-auto w-full" draggable={false} />
      <svg viewBox={`0 0 ${image.width} ${image.height}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        <Boxes boxes={boxes} image={image} />
      </svg>
    </div>
  );
}

interface EditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  image: Size;
  boxes: readonly Box[];
  onBoxes: (boxes: Box[]) => void;
}

export function ScreenshotEditor({ open, onOpenChange, url, image, boxes, onBoxes }: EditorProps) {
  const [kind, setKind] = useState<BoxKind>("hide");
  const undo = () => onBoxes(boxes.slice(0, -1));
  const hides = boxes.filter((box) => box.kind === "hide").length;
  const marks = boxes.length - hides;
  const counted = [hides > 0 && `${hides} hidden`, marks > 0 && `${marks} marked`].filter(Boolean).join(", ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 p-0 sm:max-w-none"
        onKeyDown={(event) => {
          if (event.key.toLowerCase() === "z" && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
            event.preventDefault();
            undo();
          }
        }}
      >
        <DialogHeader className="border-b px-4 py-3 pr-12">
          <DialogTitle>Hide or mark parts of the screenshot</DialogTitle>
          <DialogDescription>Drag over the screenshot to draw a box. Hide covers what's under it in black, in the image itself, so it never leaves your computer. Mark draws a red frame around the problem.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={kind} onValueChange={(value) => value && setKind(value as BoxKind)} aria-label="What a box does">
            <ToggleGroupItem value="hide" className="gap-1.5 px-3">
              <Square className="fill-current" aria-hidden />
              Hide
            </ToggleGroupItem>
            <ToggleGroupItem value="mark" className="gap-1.5 px-3">
              <SquareDashed style={{ color: MARK_COLOR }} aria-hidden />
              Mark
            </ToggleGroupItem>
          </ToggleGroup>
          <Button variant="ghost" size="sm" onClick={undo} disabled={boxes.length === 0}>
            <Undo2 aria-hidden />
            Undo
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onBoxes([])} disabled={boxes.length === 0}>
            Remove all boxes
          </Button>
          <span className="text-xs text-muted-foreground" role="status">
            {counted}
          </span>
          <Button size="sm" className="ml-auto" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
        <Stage url={url} image={image} boxes={boxes} kind={kind} onAdd={(box) => onBoxes([...boxes, box])} />
      </DialogContent>
    </Dialog>
  );
}

interface StageProps {
  url: string;
  image: Size;
  boxes: readonly Box[];
  kind: BoxKind;
  onAdd: (box: Box) => void;
}

/** The screenshot fitted into the room there is, and the drawing on it. */
function Stage({ url, image, boxes, kind, onAdd }: StageProps) {
  const room = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Size>();
  const [drag, setDrag] = useState<{ from: Point; to: Point }>();

  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    const place = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const scale = Math.min(width / image.width, height / image.height);
      setFit(scale > 0 ? { width: Math.floor(image.width * scale), height: Math.floor(image.height * scale) } : undefined);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [image.width, image.height]);

  /** Where the pointer is, in the image's pixels. */
  const pointOf = (event: PointerEvent<SVGSVGElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - bounds.left) * image.width) / bounds.width, y: ((event.clientY - bounds.top) * image.height) / bounds.height };
  };
  const drawn = drag && boxBetween(kind, drag.from, drag.to, image);

  return (
    <div ref={room} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/40 p-4">
      {fit && (
        <div className="relative shadow-md" style={{ width: fit.width, height: fit.height }}>
          <img src={url} alt="" className="absolute inset-0 size-full select-none" draggable={false} />
          <svg
            viewBox={`0 0 ${image.width} ${image.height}`}
            className="absolute inset-0 size-full cursor-crosshair touch-none"
            role="img"
            aria-label={`The screenshot to draw on: drag to ${kind === "hide" ? "hide a part" : "mark a part"}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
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
                strokeWidth={markWidth(image.width)}
                strokeDasharray={kind === "hide" ? `${markWidth(image.width) * 2}` : undefined}
              />
            )}
          </svg>
        </div>
      )}
    </div>
  );
}
