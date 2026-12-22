import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { stage, type GridPoint } from "./workbench";

type View = GridPoint & { scale: number };
const MIN_SCALE = 0.15;
const MAX_SCALE = 3;
const ZOOM_STEP = 1.25;

function fitView({ width, height }: { width: number; height: number }): View {
  const scale = Math.max(
    MIN_SCALE,
    Math.min(1, (width - 24) / stage.width, (height - 24) / stage.height),
  );
  return {
    scale,
    x: (width - stage.width * scale) / 2,
    y: (height - stage.height * scale) / 2,
  };
}

function zoomAt(view: View, anchor: GridPoint, factor: number): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
  const ratio = scale / view.scale;
  return {
    scale,
    x: anchor.x - (anchor.x - view.x) * ratio,
    y: anchor.y - (anchor.y - view.y) * ratio,
  };
}

const panKeys: Record<string, GridPoint> = {
  ArrowLeft: { x: 40, y: 0 },
  ArrowRight: { x: -40, y: 0 },
  ArrowUp: { x: 0, y: 40 },
  ArrowDown: { x: 0, y: -40 },
};

export function useDiagramView() {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(stage);
  const [custom, setCustom] = useState<View | null>(null);
  const [panning, setPanning] = useState(false);
  const pan = useRef<{
    id: number;
    start: GridPoint;
    base: View;
    prior: View | null;
  } | null>(null);
  const fitted = fitView(size);
  const view = custom ?? fitted;

  useLayoutEffect(() => {
    const surface = viewport.current!;
    function measure() {
      const { clientWidth: width, clientHeight: height } = surface;
      if (width && height) setSize({ width, height });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const surface = viewport.current!;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      if (pan.current || !event.deltaY) return;
      const bounds = surface.getBoundingClientRect();
      const anchor = {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      };
      const delta =
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? bounds.height
            : 1);
      const factor = Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.004);
      setCustom((current) => zoomAt(current ?? fitView(size), anchor, factor));
    }
    surface.addEventListener("wheel", wheel, { passive: false });
    return () => surface.removeEventListener("wheel", wheel);
  }, [size]);

  function zoom(factor: number) {
    setCustom((current) =>
      zoomAt(
        current ?? fitted,
        { x: size.width / 2, y: size.height / 2 },
        factor,
      ),
    );
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (
      event.button !== 0 ||
      (event.target as Element).closest("button") ||
      pan.current
    )
      return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pan.current = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      base: view,
      prior: custom,
    };
    setPanning(true);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = pan.current;
    if (!current || event.pointerId !== current.id) return;
    setCustom({
      ...current.base,
      x: current.base.x + event.clientX - current.start.x,
      y: current.base.y + event.clientY - current.start.y,
    });
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (!pan.current || pan.current.id !== event.pointerId) return;
    pan.current = null;
    setPanning(false);
  }

  function cancel() {
    if (!pan.current) return;
    setCustom(pan.current.prior);
    pan.current = null;
    setPanning(false);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const delta = panKeys[event.key];
    if (delta) {
      event.preventDefault();
      setCustom((current) => {
        const base = current ?? fitted;
        return { ...base, x: base.x + delta.x, y: base.y + delta.y };
      });
    } else if (event.key === "+" || event.key === "=") {
      zoom(ZOOM_STEP);
    } else if (event.key === "-") {
      zoom(1 / ZOOM_STEP);
    } else if (event.key === "0") {
      setCustom(null);
    } else if (event.key === "Escape") {
      cancel();
    }
  }

  return {
    viewport,
    view,
    panning,
    zoomIn: () => zoom(ZOOM_STEP),
    zoomOut: () => zoom(1 / ZOOM_STEP),
    fit: () => setCustom(null),
    canZoomIn: view.scale < MAX_SCALE,
    canZoomOut: view.scale > MIN_SCALE,
    start,
    move,
    end,
    cancel,
    keyDown,
  };
}
