import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Cable,
  CheckCircle2,
  CircuitBoard,
  Download,
  Gauge,
  Moon,
  Move,
  Play,
  Plus,
  Sun,
  Thermometer,
  Trash2,
  Unplug,
  Upload,
  Waves,
  Weight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  changeSample,
  partInfo,
  placeDevice,
  presetLabels,
  removeDevice,
  request,
  statusLabels,
  validate,
  wire,
  wireCount,
  type Catalog,
  type GridPoint,
  type Report,
  type Scenario,
  type Terminal,
} from "@/lib/workbench";
import { beginDrag, Workbench } from "./Workbench";

const deviceIcons = {
  ads1115: CircuitBoard,
  ds18b20: Thermometer,
  hx711_10kg: Weight,
  hx711_5kg: Weight,
  uart: Waves,
  hc_sr04: Waves,
  am2302: Gauge,
} as const;

export function App() {
  const [dark, setDark] = useState(
    () => localStorage.getItem("rpi-emulator-theme") !== "light",
  );
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [scenario, setScenario] = useState<Scenario>({ sensors: {} });
  const [preset, setPreset] = useState("normal");
  const [layout, setLayout] = useState<Record<string, GridPoint>>({});
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<Terminal | null>(null);
  const [preview, setPreview] = useState<GridPoint | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("rpi-emulator-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    const controller = new AbortController();
    void request<Catalog>("/api/catalog", { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setCatalog(data);
          setScenario(data.defaults);
          setActive("ads1115");
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPending(null);
        setPreview(null);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);

  function select(name: string | null) {
    setActive(name);
    setDraft(null);
  }

  function apply(next: Scenario) {
    generation.current += 1;
    setScenario(next);
    setPreset("custom");
    setReport(null);
    setError("");
    setBusy(false);
  }

  async function perform<T>(
    operation: () => Promise<T>,
    done: (value: T) => void,
  ) {
    const ticket = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const result = await operation();
      if (ticket === generation.current) done(result);
    } catch (failure) {
      if (ticket === generation.current) {
        setError(
          failure instanceof Error ? failure.message : "処理に失敗しました",
        );
      }
    } finally {
      if (ticket === generation.current) setBusy(false);
    }
  }

  function replace(next: Scenario, name: string) {
    setScenario(next);
    setPreset(name);
    setLayout({});
    setPending(null);
    setPreview(null);
    setReport(null);
    select(Object.keys(next.sensors)[0] ?? null);
  }

  function add(name: string, point?: GridPoint, kind: "new" | "move" = "new") {
    if (!catalog) return;
    if (kind === "new") {
      const next = placeDevice(scenario, catalog, name);
      if (next !== scenario) apply(next);
    }
    if (point) setLayout((previous) => ({ ...previous, [name]: point }));
    select(name);
  }

  function start(terminal: Terminal) {
    select(terminal.device);
    setPending(terminal);
    setPreview(null);
  }

  function connect(bcm: number) {
    if (!pending) return;
    apply(wire(scenario, pending, bcm));
    setPending(null);
    setPreview(null);
  }

  function exportScenario() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(scenario, null, 2)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "wiring.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function importScenario(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    void perform(
      async () => {
        if (file.size > 128 * 1024)
          throw new Error("配線 JSON は 128 KB 以下にしてください。");
        const next = JSON.parse(await file.text()) as Scenario;
        await validate(next);
        return next;
      },
      (next) => replace(next, "custom"),
    );
  }

  const selected = active ? scenario.sensors[active] : undefined;
  const selectedReport = active ? report?.[active] : undefined;
  const numberOk = Object.values(report ?? {}).filter(
    (reading) => reading.status === "ok",
  ).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="identity">
          <span className="brand-mark">
            <CircuitBoard size={21} />
          </span>
          <div>
            <h1>GPIO エミュレーター</h1>
            <p>Raspberry Pi 4 ワークベンチ</p>
          </div>
        </div>
        <div className="top-actions">
          <input
            hidden
            type="file"
            accept=".json,application/json"
            ref={input}
            onChange={importScenario}
            aria-label="配線 JSON ファイル"
          />
          <Button
            variant="outline"
            size="sm"
            aria-label="配線 JSON を読み込む"
            disabled={!catalog || busy}
            onClick={() => input.current?.click()}
          >
            <Upload /> <span>読み込む</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label="配線 JSON を保存"
            disabled={!catalog}
            onClick={exportScenario}
          >
            <Download /> <span>JSON 保存</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={dark ? "ライトテーマにする" : "ダークテーマにする"}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
      </header>

      {!catalog ? (
        <main className="startup">
          <Card className="startup-card">
            {error ? (
              <>
                <p role="alert">作業台を読み込めませんでした。{error}</p>
                <Button
                  onClick={() => {
                    setError("");
                    setRetry((attempt) => attempt + 1);
                  }}
                >
                  再試行
                </Button>
              </>
            ) : (
              <p role="status">作業台を読み込み中…</p>
            )}
          </Card>
        </main>
      ) : (
        <main className="workspace">
          <aside className="palette" aria-label="センサー部品">
            <div className="rail-heading">
              <h2>部品</h2>
              <Badge variant="secondary">7 種類</Badge>
            </div>
            <div className="palette-list">
              {Object.entries(partInfo).map(([name, part]) => {
                const placed = Object.hasOwn(scenario.sensors, name);
                const Icon = deviceIcons[name as keyof typeof deviceIcons];
                return (
                  <button
                    type="button"
                    key={name}
                    draggable={!placed}
                    onDragStart={(event) => beginDrag(event, name, "new")}
                    className={`palette-card ${active === name ? "is-active" : ""}`}
                    aria-label={`${part.title} ${placed ? "を選択" : "を配置"}`}
                    onClick={() => add(name)}
                  >
                    <span
                      className="palette-icon"
                      style={{ color: part.color }}
                    >
                      <Icon size={18} />
                    </span>
                    <span>
                      <strong>{part.title}</strong>
                      <small>{part.detail}</small>
                    </span>
                    {placed ? (
                      <CheckCircle2 size={14} className="palette-check" />
                    ) : (
                      <Plus size={15} />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="rail-foot">
              <Move size={14} /> クリックでも部品を配置できます
            </div>
          </aside>

          <section className="board-panel" aria-label="配線と検証">
            <div className="board-toolbar">
              <div className="stage-caption">
                <span className="stage-icon">
                  <Cable size={16} />
                </span>
                <div>
                  <h2>配線作業台</h2>
                  <p>
                    {Object.keys(scenario.sensors).length} 部品 ·{" "}
                    {wireCount(scenario)} 本の信号線
                  </p>
                </div>
              </div>
              <div className="stage-actions">
                <NativeSelect
                  aria-label="配線プリセット"
                  value={preset}
                  disabled={busy}
                  onChange={(event) => {
                    const name = event.currentTarget.value;
                    void perform(
                      () => request<Scenario>(`/api/preset/${name}`),
                      (next) => replace(next, name),
                    );
                  }}
                >
                  <NativeSelectOption value="custom" disabled>
                    編集中の配線
                  </NativeSelectOption>
                  {catalog.presets.map((name) => (
                    <NativeSelectOption key={name} value={name}>
                      {presetLabels[name]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button
                  className="run-button"
                  disabled={busy}
                  onClick={() => {
                    void perform(
                      () => validate(scenario),
                      ({ readings }) => setReport(readings),
                    );
                  }}
                >
                  <Play size={16} /> 検証する
                </Button>
              </div>
            </div>
            {error && (
              <p className="error-banner" role="alert">
                {error}
              </p>
            )}
            {pending && (
              <p className="wire-prompt" role="status">
                {partInfo[pending.device].title} の {pending.role.toUpperCase()}{" "}
                を GPIO に接続 · Esc で解除
              </p>
            )}
            <Workbench
              catalog={catalog}
              scenario={scenario}
              layout={layout}
              active={active}
              pending={pending}
              preview={preview}
              onSelect={select}
              onPlace={add}
              onTerminal={start}
              onConnect={connect}
              onPreview={setPreview}
            />
          </section>

          <aside className="inspector" aria-label="部品情報と検証結果">
            <div className="rail-heading">
              <h2>配線の詳細</h2>
            </div>
            {!active || !selected ? (
              <p className="inspector-empty">部品を選択してください。</p>
            ) : (
              <Card className="detail-card">
                <div className="detail-title">
                  <div>
                    <Badge variant="secondary">
                      {catalog.devices[active].bus}
                    </Badge>
                    <h3>{partInfo[active].title}</h3>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="選択中の部品を外す"
                    onClick={() => {
                      apply(removeDevice(scenario, active));
                      select(null);
                      setPending(null);
                      setPreview(null);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="detail-pins">
                  {Object.entries(catalog.devices[active].pins).map(
                    ([role, expected]) => {
                      const bcm = selected.pins[role];
                      return (
                        <div className="detail-pin" key={role}>
                          <div>
                            <strong>{role.toUpperCase()}</strong>
                            <small>指定 GPIO{expected.bcm}</small>
                          </div>
                          <Badge
                            variant={
                              bcm === expected.bcm ? "default" : "outline"
                            }
                          >
                            {bcm == null ? "未接続" : `GPIO${bcm}`}
                          </Badge>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={bcm == null}
                            aria-label={`${role.toUpperCase()} の配線を外す`}
                            onClick={() =>
                              apply(
                                wire(scenario, { device: active, role }, null),
                              )
                            }
                          >
                            <Unplug />
                          </Button>
                        </div>
                      );
                    },
                  )}
                </div>
                <label htmlFor="sample">仮想センサーの応答（JSON）</label>
                <Textarea
                  id="sample"
                  value={draft ?? JSON.stringify(selected.sample)}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={draft === null}
                  onClick={() => {
                    if (draft === null) return;
                    try {
                      apply(changeSample(scenario, active, draft));
                      setDraft(null);
                    } catch {
                      setError("応答値を有効な JSON で入力してください。");
                    }
                  }}
                >
                  応答を反映
                </Button>
              </Card>
            )}

            <div className="rail-heading result-heading">
              <h2>検証結果</h2>
              {report && (
                <Badge variant="secondary">
                  {numberOk} / {Object.keys(report).length} 正常
                </Badge>
              )}
            </div>
            {report ? (
              <>
                <ul className="results" aria-label="センサーごとの検証結果">
                  {Object.entries(report).map(([name, reading]) => (
                    <li key={name}>
                      <span>{partInfo[name].title}</span>
                      <Badge variant="outline" data-status={reading.status}>
                        {statusLabels[reading.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
                {selectedReport && (
                  <pre className="reading" aria-label="選択中のセンサー結果">
                    {selectedReport.status === "ok"
                      ? JSON.stringify(selectedReport.values, null, 2)
                      : selectedReport.error}
                  </pre>
                )}
              </>
            ) : (
              <p className="inspector-empty">
                「検証する」でセンサーの応答を確認できます。
              </p>
            )}
          </aside>
        </main>
      )}
    </div>
  );
}
