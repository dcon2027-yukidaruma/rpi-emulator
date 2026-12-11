import {
  Fragment,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type RefObject,
} from "react";
import { CircuitBoard, Grip, MousePointer2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DraggedPart, StartPartDrag } from "@/lib/part-drag";
import {
  clampPart,
  headerPosition,
  partInfo,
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
      <i style={{ background: part.color }} />
      <span>
        <b>{part.title}</b>
        <small>{part.detail}</small>
      </span>
      <Grip size={14} aria-hidden="true" />
    </>
  );
}

export function PartDragPreview({
  drag,
  catalog,
}: {
  drag: DraggedPart;
  catalog: Catalog;
}) {
  return (
    <div
      className="diagram-part part-drag-preview"
      data-testid="drag-preview"
      aria-hidden="true"
      style={{
        transform: `translate3d(${drag.point.x}px, ${drag.point.y}px, 0)`,
        borderColor: partInfo[drag.name].color,
      }}
    >
      <div className="part-handle">
        <PartLabel name={drag.name} />
      </div>
      {Object.keys(catalog.devices[drag.name].pins).map((role, index) => (
        <span
          key={role}
          className="terminal"
          style={{
            left: terminalPosition({ x: 0, y: 0 }, index).x,
            color: partInfo[drag.name].color,
          }}
        >
          <span>{role.toUpperCase()}</span>
          <i />
        </span>
      ))}
    </div>
  );
}

function WireLayer({
  catalog,
  scenario,
  layout,
  pending,
  preview,
}: {
  catalog: Catalog;
  scenario: Scenario;
  layout: Record<string, GridPoint>;
  pending: Terminal | null;
  preview: GridPoint | null;
}) {
  const surface = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = surface.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(stage.width * ratio);
    const height = Math.round(stage.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, stage.width, stage.height);
    context.lineCap = "round";

    function cable(
      start: GridPoint,
      end: GridPoint,
      color: string,
      dashed = false,
    ) {
      if (!context) return;
      const bend = Math.min(105, Math.abs(start.x - end.x) * 0.46);
      const direction = Math.sign(end.x - start.x);
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.bezierCurveTo(
        start.x + direction * bend,
        start.y,
        end.x + direction * -bend,
        end.y,
        end.x,
        end.y,
      );
      context.setLineDash(dashed ? [5, 5] : []);
      context.strokeStyle = color;
      context.lineWidth = 2;
      context.stroke();
    }
    for (const [name, fixture] of Object.entries(scenario.sensors)) {
      const part = partInfo[name];
      Object.keys(catalog.devices[name].pins).forEach((role, index) => {
        const bcm = fixture.pins[role];
        const pin = catalog.header.find(
          (pin) => pin.bcm !== null && pin.bcm === bcm,
        );
        if (pin)
          cable(
            terminalPosition(layout[name] ?? part.point, index),
            headerPosition(pin.physical),
            part.color,
          );
      });
    }
    if (pending && preview) {
      const part = partInfo[pending.device];
      const index = Object.keys(catalog.devices[pending.device].pins).indexOf(
        pending.role,
      );
      cable(
        terminalPosition(layout[pending.device] ?? part.point, index),
        preview,
        part.color,
        true,
      );
    }
  }, [catalog, scenario, layout, pending, preview]);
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
  onPlace: (name: string, point: GridPoint, kind: "new" | "move") => void;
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
    drag,
  } = props;
  const moving = drag?.kind === "move" ? drag : null;
  const connected = Object.values(scenario.sensors).flatMap(({ pins }) =>
    Object.values(pins),
  );

  function relative(event: { clientX: number; clientY: number }) {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function track(event: PointerEvent<HTMLDivElement>) {
    if (pending) props.onPreview(relative(event));
  }

  return (
    <div className="diagram-scroll">
      <span className="sr-only" id="part-movement-hint">
        矢印キーでも部品を移動できます
      </span>
      <div
        className="diagram"
        ref={surface}
        onPointerMove={track}
        aria-label="配線作業台"
        data-testid="diagram"
      >
        <div className="diagram-guide">
          <MousePointer2 size={13} aria-hidden="true" /> 端子を GPIO
          ピンへドラッグして接続
        </div>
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
          pending={pending}
          preview={props.preview}
        />
        {catalog.header.map((pin) => {
          const point = headerPosition(pin.physical);
          const isUsed = pin.bcm !== null && connected.includes(pin.bcm);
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
                title={`${pin.name} · ピン${pin.physical}`}
                className={`header-pin ${isUsed ? "is-wired" : ""}`}
                style={{ left: point.x, top: point.y }}
                onPointerUp={() => {
                  if (pending && pin.bcm !== null) onConnect(pin.bcm);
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
                borderColor: active === name ? part.color : undefined,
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
                  props.onStartDrag(event, name, "move")
                }
                onKeyDown={(event) => {
                  const delta = arrowSteps[event.key];
                  if (!delta) return;
                  event.preventDefault();
                  // Cross the protected header when moving past its edge.
                  let x = point.x + delta.x;
                  if (delta.x > 0 && point.x === 286) x = 573;
                  if (delta.x < 0 && point.x === 573) x = 286;
                  props.onPlace(
                    name,
                    clampPart({ x, y: point.y + delta.y }),
                    "move",
                  );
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
                      color: part.color,
                    }}
                    aria-label={`${part.title} ${role.toUpperCase()} 端子`}
                    aria-pressed={selected}
                    onPointerDown={(event) => {
                      if (event.button === 0) props.onTerminal(terminal);
                    }}
                    onClick={(event) => {
                      if (event.detail === 0) props.onTerminal(terminal);
                    }}
                  >
                    <span>{role.toUpperCase()}</span>
                    <i className={bcm != null ? "plugged" : ""} />
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
