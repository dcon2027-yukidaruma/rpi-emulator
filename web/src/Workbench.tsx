import {
  Fragment,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type RefObject,
} from "react";
import { CircuitBoard, Grip, Maximize, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDiagramView } from "@/lib/diagram-view";
import { cn } from "@/lib/utils";
import type { DraggedPart, StartPartDrag } from "@/lib/part-drag";
import {
  clampPart,
  connections,
  headerPosition,
  partInfo,
  sameTerminal,
  stage,
  terminalPosition,
  type Catalog,
  type GridPoint,
  type Scenario,
  type Terminal,
} from "@/lib/workbench";

const arrowSteps: Record<string, GridPoint> = {
  ArrowLeft: { x: -16, y: 0 },
  ArrowRight: { x: 16, y: 0 },
  ArrowUp: { x: 0, y: -16 },
  ArrowDown: { x: 0, y: 16 },
};

function PartLabel({ name }: { name: string }) {
  const part = partInfo[name];
  return (
    <>
      <span>
        <b>{part.title}</b>
        <small>{part.detail}</small>
      </span>
      <Grip size={14} aria-hidden="true" />
    </>
  );
}

function WireLayer({
  catalog,
  scenario,
  layout,
  active,
  pending,
  preview,
}: {
  catalog: Catalog;
  scenario: Scenario;
  layout: Record<string, GridPoint>;
  active: string | null;
  pending: Terminal | null;
  preview: GridPoint | null;
}) {
  const surface = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = surface.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = Math.max(2, window.devicePixelRatio);
    const width = Math.round(stage.width * ratio);
    const height = Math.round(stage.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    function draw() {
      if (!context || !canvas) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, stage.width, stage.height);
      context.lineCap = "round";
      const colors = getComputedStyle(canvas);

      function cable(
        start: GridPoint,
        end: GridPoint,
        width: number,
        dashed = false,
      ) {
        if (!context) return;
        const bend = Math.min(105, Math.abs(start.x - end.x) * 0.46);
        const direction = Math.sign(end.x - start.x);
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.bezierCurveTo(
          start.x,
          start.y + 64,
          end.x - direction * bend,
          end.y,
          end.x,
          end.y,
        );
        context.setLineDash(dashed ? [5, 5] : []);
        context.strokeStyle = colors.getPropertyValue("--stage");
        context.lineWidth = width + 1.8;
        context.stroke();
        context.strokeStyle = colors.color;
        context.lineWidth = width;
        context.stroke();
      }

      for (const [name, fixture] of Object.entries(scenario.sensors)) {
        const point = layout[name] ?? partInfo[name].point;
        Object.keys(catalog.devices[name].pins).forEach((role, index) => {
          if (sameTerminal(pending, { device: name, role })) return;
          const bcm = fixture.pins[role];
          if (bcm == null) return;
          const pin = catalog.header.find((pin) => pin.bcm === bcm);
          if (pin)
            cable(
              terminalPosition(point, index),
              headerPosition(pin.physical),
              active === name ? 2.8 : 1.6,
            );
        });
      }
      if (pending && preview) {
        const point = layout[pending.device] ?? partInfo[pending.device].point;
        const index = Object.keys(catalog.devices[pending.device].pins).indexOf(
          pending.role,
        );
        cable(terminalPosition(point, index), preview, 2.8, true);
      }
    }

    draw();
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener("change", draw);
    return () => scheme?.removeEventListener("change", draw);
  }, [catalog, scenario, layout, active, pending, preview]);
  return <canvas ref={surface} className="wire-layer" aria-hidden="true" />;
}

type WorkbenchProps = {
  surface: RefObject<HTMLDivElement | null>;
  drag: DraggedPart | null;
  onStartDrag: StartPartDrag;
  isDragClick: (event: { detail: number }) => boolean;
  catalog: Catalog;
  scenario: Scenario;
  layout: Record<string, GridPoint>;
  active: string | null;
  pending: Terminal | null;
  preview: GridPoint | null;
  onSelect: (name: string) => void;
  onPlace: (name: string, point: GridPoint) => void;
  onTerminal: (terminal: Terminal) => void;
  onConnect: (bcm: number) => void;
  onPreview: (point: GridPoint) => void;
};

export function Workbench(props: WorkbenchProps) {
  const {
    surface,
    catalog,
    scenario,
    layout,
    active,
    pending,
    onConnect,
    drag: moving,
  } = props;
  const camera = useDiagramView();
  const { view } = camera;
  const wired = connections(scenario);

  function relative(event: { clientX: number; clientY: number }) {
    const bounds = surface.current!.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / view.scale,
      y: (event.clientY - bounds.top) / view.scale,
    };
  }

  function track(event: PointerEvent<HTMLDivElement>) {
    if (pending) props.onPreview(relative(event));
  }

  return (
    <div
      className={cn("diagram-viewport", camera.panning && "is-panning")}
      ref={camera.viewport}
      role="region"
      aria-label="配線キャンバス"
      aria-describedby="canvas-movement-hint"
      tabIndex={0}
      onPointerDown={(event) => {
        if (!pending) camera.start(event);
      }}
      onPointerMove={camera.move}
      onPointerUp={camera.end}
      onPointerCancel={camera.cancel}
      onLostPointerCapture={camera.end}
      onKeyDown={camera.keyDown}
    >
      <span className="sr-only" id="part-movement-hint">
        矢印キーでも部品を移動できます
      </span>
      <span className="sr-only" id="canvas-movement-hint">
        背景ドラッグまたは矢印キーで移動。ホイールまたはプラス・マイナスキーで拡大縮小。0
        キーで全体表示。
      </span>
      <div
        className="diagram"
        ref={surface}
        onPointerMove={track}
        style={{
          transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
        }}
        data-testid="diagram"
      >
        <div className="pcb" aria-hidden="true">
          <div className="pcb-mark">
            <CircuitBoard size={20} /> Raspberry Pi 4
          </div>
          <span className="pcb-chip">BCM2711</span>
          <span className="pcb-memory">RAM</span>
          <span className="pcb-ports">
            <i />
            <i />
            <i />
          </span>
          <span className="pcb-header" />
          <span className="pcb-port-label">GPIO HEADER</span>
        </div>
        <WireLayer
          catalog={catalog}
          scenario={scenario}
          layout={moving ? { ...layout, [moving.name]: moving.point } : layout}
          active={active}
          pending={pending}
          preview={props.preview}
        />
        {catalog.header.map((pin) => {
          const point = headerPosition(pin.physical);
          const links = wired.filter(({ bcm }) => bcm === pin.bcm);
          const blocked =
            pending !== null &&
            links.some((link) => !sameTerminal(pending, link));
          const description = links
            .map(
              ({ device, role }) =>
                `${partInfo[device].title} ${role.toUpperCase()}`,
            )
            .join("、");
          return (
            <Fragment key={pin.physical}>
              <span
                className={`header-name ${pin.physical % 2 ? "header-left" : "header-right"}`}
                style={{ left: point.x, top: point.y }}
                aria-hidden="true"
              >
                {pin.name}
              </span>
              <button
                type="button"
                disabled={pin.bcm === null}
                aria-label={`${pin.name} · 物理ピン${pin.physical}`}
                aria-disabled={blocked || undefined}
                aria-description={
                  description ? `${description} が接続済み` : undefined
                }
                title={
                  description
                    ? `${pin.name} · ${description} が接続済み`
                    : `${pin.name} · ピン${pin.physical}`
                }
                className={`header-pin ${links.length ? "is-wired" : ""}`}
                style={{ left: point.x, top: point.y }}
                onPointerUp={(event) => {
                  if (event.button === 0 && pending && pin.bcm !== null)
                    onConnect(pin.bcm);
                }}
                onClick={() => {
                  if (pending && pin.bcm !== null) onConnect(pin.bcm);
                }}
              >
                {pin.physical}
              </button>
            </Fragment>
          );
        })}
        {Object.entries(scenario.sensors).map(([name, device]) => {
          const part = partInfo[name];
          const point = layout[name] ?? part.point;
          const movingPoint = moving?.name === name ? moving.point : null;
          return (
            <div
              key={name}
              className={cn(
                "diagram-part",
                active === name && "is-active",
                movingPoint && "is-moving",
              )}
              style={{
                left: point.x,
                top: point.y,
                transform: movingPoint
                  ? `translate3d(${movingPoint.x - point.x}px, ${movingPoint.y - point.y}px, 0)`
                  : undefined,
              }}
              data-testid={`part-${name}`}
            >
              <button
                type="button"
                className="part-handle"
                aria-label={`${part.title} を選択または移動`}
                aria-describedby="part-movement-hint"
                onClick={(event) => {
                  if (!props.isDragClick(event)) props.onSelect(name);
                }}
                onPointerDown={(event) =>
                  props.onStartDrag(event, name, view.scale)
                }
                onKeyDown={(event) => {
                  const delta = arrowSteps[event.key];
                  if (!delta) return;
                  event.preventDefault();
                  // Cross the protected header when moving past its edge.
                  let x = point.x + delta.x;
                  if (delta.x > 0 && point.x === 286) x = 573;
                  if (delta.x < 0 && point.x === 573) x = 286;
                  props.onPlace(name, clampPart({ x, y: point.y + delta.y }));
                }}
              >
                <PartLabel name={name} />
              </button>
              {Object.keys(catalog.devices[name].pins).map((role, index) => {
                const selected =
                  pending?.device === name && pending.role === role;
                const terminal = { device: name, role };
                const bcm = device.pins[role];
                return (
                  <button
                    key={role}
                    type="button"
                    className={`terminal ${selected ? "is-pending" : ""}`}
                    style={{
                      left: terminalPosition({ x: 0, y: 0 }, index).x,
                    }}
                    aria-label={`${part.title} ${role.toUpperCase()} 端子`}
                    aria-description={
                      bcm == null ? "未接続" : `GPIO${bcm} に接続済み`
                    }
                    aria-pressed={selected}
                    onPointerDown={(event) => {
                      if (event.button === 0) {
                        // Direct-manipulation pointers capture implicitly. Leave the GPIO
                        // target able to receive pointerup for a wire drag.
                        if (
                          event.currentTarget.hasPointerCapture?.(
                            event.pointerId,
                          )
                        ) {
                          event.currentTarget.releasePointerCapture(
                            event.pointerId,
                          );
                        }
                        props.onTerminal(terminal);
                      }
                    }}
                    onClick={(event) => {
                      if (event.detail === 0) props.onTerminal(terminal);
                    }}
                  >
                    <span>{role.toUpperCase()}</span>
                    <i className={bcm != null ? "plugged" : ""} />
                    {bcm != null && <small aria-hidden="true">GPIO{bcm}</small>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="view-tools" role="group" aria-label="キャンバス表示">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="縮小"
          onClick={camera.zoomOut}
          disabled={!camera.canZoomOut}
        >
          <Minus aria-hidden="true" />
        </Button>
        <output aria-label="表示倍率">{Math.round(view.scale * 100)}%</output>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="拡大"
          onClick={camera.zoomIn}
          disabled={!camera.canZoomIn}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="全体を表示"
          onClick={camera.fit}
        >
          <Maximize aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
