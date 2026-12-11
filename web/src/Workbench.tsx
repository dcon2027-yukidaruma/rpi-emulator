import {
  Fragment,
  useEffect,
  useRef,
  type DragEvent,
  type PointerEvent,
} from "react";
import { CircuitBoard, Grip, MousePointer2 } from "lucide-react";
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

export function beginDrag(
  event: DragEvent,
  name: string,
  kind: "new" | "move",
  offset?: GridPoint,
) {
  event.dataTransfer.setData(
    "application/x-rpi-part",
    JSON.stringify({ name, kind, offset }),
  );
  event.dataTransfer.effectAllowed = kind === "new" ? "copy" : "move";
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
  useEffect(() => {
    const canvas = surface.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = stage.width * ratio;
    canvas.height = stage.height * ratio;
    context.scale(ratio, ratio);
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
  const surface = useRef<HTMLDivElement>(null);
  const { catalog, scenario, layout, active, pending, onConnect } = props;
  const connected = Object.values(scenario.sensors).flatMap(({ pins }) =>
    Object.values(pins),
  );

  function relative(event: { clientX: number; clientY: number }) {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const payload = event.dataTransfer.getData("application/x-rpi-part");
    if (!payload) return;
    const data = JSON.parse(payload) as {
      name: string;
      kind: "new" | "move";
      offset?: GridPoint;
    };
    if (!Object.hasOwn(catalog.devices, data.name)) return;
    const point = relative(event);
    const offset = data.offset ?? { x: 85, y: 35 };
    props.onPlace(
      data.name,
      clampPart({ x: point.x - offset.x, y: point.y - offset.y }),
      data.kind,
    );
  }

  function track(event: PointerEvent<HTMLDivElement>) {
    if (pending) props.onPreview(relative(event));
  }

  return (
    <div className="diagram-scroll">
      <div
        className="diagram"
        ref={surface}
        onPointerMove={track}
        onDrop={drop}
        onDragOver={(event) => event.preventDefault()}
        aria-label="配線作業台"
        data-testid="diagram"
      >
        <div className="diagram-guide">
          <MousePointer2 size={13} /> 部品を配置し、端子を GPIO へドラッグ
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
          layout={layout}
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
          return (
            <div
              key={name}
              className={`diagram-part ${active === name ? "is-active" : ""}`}
              style={{
                left: point.x,
                top: point.y,
                borderColor: active === name ? part.color : undefined,
              }}
              data-testid={`part-${name}`}
            >
              <button
                type="button"
                className="part-handle"
                draggable
                aria-label={`${part.title} を選択または移動`}
                onClick={() => props.onSelect(name)}
                onDragStart={(event) => {
                  const source = relative(event);
                  beginDrag(event, name, "move", {
                    x: source.x - point.x,
                    y: source.y - point.y,
                  });
                }}
              >
                <i style={{ background: part.color }} />
                <span>
                  <b>{part.title}</b>
                  <small>{part.detail}</small>
                </span>
                <Grip size={14} />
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
