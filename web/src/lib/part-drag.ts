import { useEffect, useRef, useState, type PointerEvent } from "react";
import { clampPart, type GridPoint } from "./workbench";

export type PartDragKind = "new" | "move";
export type StartPartDrag = (
  event: PointerEvent<HTMLButtonElement>,
  name: string,
  kind: PartDragKind | null,
) => void;
export type DraggedPart = {
  name: string;
  kind: PartDragKind;
  point: GridPoint;
};

export function usePartDrag(
  place: (name: string, point: GridPoint, kind: PartDragKind) => void,
) {
  const surface = useRef<HTMLDivElement>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<DraggedPart | null>(null);

  useEffect(() => () => cleanup.current?.(), []);

  const startDrag: StartPartDrag = (event, name, kind) => {
    if (event.button !== 0 || cleanup.current) return;
    suppressClick.current = false;
    const current = surface.current;
    if (!kind || !current) return;
    const diagram: HTMLDivElement = current;
    const dragKind: PartDragKind = kind;
    const handle = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY };
    const pointer = event.pointerId;
    const handleBounds = handle.parentElement!.getBoundingClientRect();
    const offset =
      dragKind === "new"
        ? { x: 85, y: 25 }
        : {
            x: start.x - handleBounds.left,
            y: start.y - handleBounds.top,
          };
    let frame = 0;
    let cursor = start;
    let moved = false;
    handle.setPointerCapture?.(pointer);

    function position(origin: DOMRect, point: GridPoint) {
      return {
        x: point.x - offset.x - origin.left,
        y: point.y - offset.y - origin.top,
      };
    }

    function queue() {
      if (!moved || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const point =
          dragKind === "new"
            ? { x: cursor.x - offset.x, y: cursor.y - offset.y }
            : position(diagram.getBoundingClientRect(), cursor);
        setDrag({ name, kind: dragKind, point });
      });
    }

    function move(next: globalThis.PointerEvent) {
      if (next.pointerId !== pointer) return;
      cursor = { x: next.clientX, y: next.clientY };
      if (!moved && Math.hypot(cursor.x - start.x, cursor.y - start.y) >= 5) {
        moved = true;
        suppressClick.current = true;
      }
      queue();
    }

    function detach() {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", queue, true);
      window.removeEventListener("blur", clear);
      cleanup.current = null;
    }

    function clear() {
      detach();
      setDrag(null);
    }

    function finish(next: globalThis.PointerEvent) {
      if (next.pointerId !== pointer) return;
      clear();
      if (!moved) return;
      const origin = diagram.getBoundingClientRect();
      const viewport = diagram.parentElement!.getBoundingClientRect();
      const { clientX: x, clientY: y } = next;
      if (
        x >= Math.max(origin.left, viewport.left) &&
        x <= Math.min(origin.right, viewport.right) &&
        y >= Math.max(origin.top, viewport.top) &&
        y <= Math.min(origin.bottom, viewport.bottom)
      ) {
        place(name, clampPart(position(origin, { x, y })), dragKind);
      }
    }

    function cancel(next: globalThis.PointerEvent) {
      if (next.pointerId === pointer) clear();
    }

    function escape(next: KeyboardEvent) {
      if (next.key === "Escape") {
        suppressClick.current = true;
        clear();
      }
    }

    cleanup.current = detach;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", queue, true);
    window.addEventListener("blur", clear);
  };

  return {
    surface,
    drag,
    startDrag,
    isDragClick: (event: { detail: number }) =>
      event.detail > 0 && suppressClick.current,
  };
}
