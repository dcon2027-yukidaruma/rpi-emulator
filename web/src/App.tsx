import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Cable,
  Download,
  HardDrive,
  Play,
  Trash2,
  Unplug,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { usePartDrag } from "@/lib/part-drag";
import { cn } from "@/lib/utils";
import { MicroSdPanel } from "./MicroSdPanel";
import {
  capture,
  changeSample,
  isPinOccupied,
  partInfo,
  placeDevice,
  presetLabels,
  removeDevice,
  request,
  statusLabels,
  validate,
  wire,
  wireCount,
  type Capture,
  type Catalog,
  type GridPoint,
  type Report,
  type Scenario,
  type Terminal,
} from "@/lib/workbench";
import { Workbench } from "./Workbench";

export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [scenario, setScenario] = useState<Scenario>({ sensors: {} });
  const [preset, setPreset] = useState("normal");
  const [layout, setLayout] = useState<Record<string, GridPoint>>({});
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<Terminal | null>(null);
  const [preview, setPreview] = useState<GridPoint | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [savedCapture, setSavedCapture] = useState<Capture | null>(null);
  const [inspectorView, setInspectorView] = useState<"wiring" | "storage">(
    "wiring",
  );
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftError, setDraftError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const { surface, drag, startDrag, isDragClick } = usePartDrag(movePart);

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
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPending(null);
        setPreview(null);
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  useEffect(() => {
    if (inspector.current) inspector.current.scrollTop = 0;
  }, [inspectorView, savedCapture]);

  function select(name: string | null) {
    setInspectorView("wiring");
    setActive(name);
    setDraft(null);
    setDraftError("");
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

  function add(name: string) {
    if (!catalog) return;
    apply(placeDevice(scenario, catalog, name));
    select(name);
  }

  function movePart(name: string, point: GridPoint) {
    setLayout((previous) => ({ ...previous, [name]: point }));
    if (name !== active) select(name);
  }

  function start(terminal: Terminal) {
    select(terminal.device);
    setPending(terminal);
    setPreview(null);
  }

  function connect(bcm: number) {
    if (!pending) return;
    if (isPinOccupied(scenario, pending, bcm)) {
      setError(`GPIO${bcm} は使用中です。空いているピンを選んでください。`);
      return;
    }
    const next = wire(scenario, pending, bcm);
    if (next !== scenario) apply(next);
    else setError("");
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

  async function runRecording() {
    setRecording(true);
    setError("");
    const ticket = generation.current;
    try {
      const result = await capture(scenario);
      setSavedCapture(result);
      setInspectorView("storage");
      if (ticket === generation.current) setReport(result.readings);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "計測結果を保存できませんでした。",
      );
    } finally {
      setRecording(false);
    }
  }

  const unplaced = catalog
    ? Object.keys(catalog.devices).filter(
        (name) => !Object.hasOwn(scenario.sensors, name),
      )
    : [];
  const selected = active ? scenario.sensors[active] : undefined;
  const selectedReport = active ? report?.[active] : undefined;
  const numberOk = Object.values(report ?? {}).filter(
    (reading) => reading.status === "ok",
  ).length;

  return (
    <div className={cn("app", drag && "is-dragging")}>
      <a href="#workbench-main" className="skip-link">
        配線作業台へ移動
      </a>
      <header className="topbar">
        <h1>エミュレーター</h1>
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
        </div>
      </header>

      {!catalog ? (
        <main id="workbench-main" className="startup">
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
          <section
            id="workbench-main"
            className="board-panel"
            tabIndex={-1}
            aria-label="配線と検証"
          >
            <div className="board-controls">
              <div className="board-toolbar">
                <p className="board-count">
                  {Object.keys(scenario.sensors).length} 部品 ·{" "}
                  {wireCount(scenario)} 本の信号線
                </p>
                <div className="stage-actions">
                  {unplaced.length > 0 && (
                    <NativeSelect
                      aria-label="部品を追加"
                      value=""
                      disabled={busy}
                      onChange={(event) => add(event.currentTarget.value)}
                    >
                      <NativeSelectOption value="" disabled>
                        部品を追加
                      </NativeSelectOption>
                      {unplaced.map((name) => (
                        <NativeSelectOption key={name} value={name}>
                          {partInfo[name].title}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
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
                    variant="outline"
                    disabled={busy || recording}
                    onClick={() => {
                      void perform(
                        () => validate(scenario),
                        ({ readings }) => {
                          setReport(readings);
                          setInspectorView("wiring");
                        },
                      );
                    }}
                  >
                    配線を検証
                  </Button>
                  <Button
                    className="run-button"
                    disabled={busy || recording}
                    aria-busy={recording}
                    onClick={() => void runRecording()}
                  >
                    <Play size={16} aria-hidden="true" />{" "}
                    {recording
                      ? "Pi 4 起動・計測中…"
                      : "Pi 4 で UART 計測・保存"}
                  </Button>
                </div>
              </div>
              <div className="board-notices">
                {error && (
                  <p className="error-banner" role="alert">
                    {error}
                  </p>
                )}
                {pending && (
                  <p className="wire-prompt" role="status">
                    {partInfo[pending.device].title} の{" "}
                    {pending.role.toUpperCase()} を GPIO に接続 · Esc で解除
                  </p>
                )}
              </div>
            </div>
            <Workbench
              surface={surface}
              drag={drag}
              onStartDrag={startDrag}
              isDragClick={isDragClick}
              catalog={catalog}
              scenario={scenario}
              layout={layout}
              active={active}
              pending={pending}
              preview={preview}
              onSelect={select}
              onPlace={movePart}
              onTerminal={start}
              onConnect={connect}
              onPreview={setPreview}
            />
          </section>

          <aside
            ref={inspector}
            className="inspector"
            aria-label="配線とストレージの詳細"
          >
            <div
              className="inspector-switch"
              role="group"
              aria-label="詳細パネル"
            >
              <Button
                variant={inspectorView === "wiring" ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={inspectorView === "wiring"}
                onClick={() => setInspectorView("wiring")}
              >
                <Cable aria-hidden="true" /> 配線・結果
              </Button>
              <Button
                variant={inspectorView === "storage" ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={inspectorView === "storage"}
                onClick={() => setInspectorView("storage")}
              >
                <HardDrive aria-hidden="true" /> microSD
              </Button>
            </div>
            {inspectorView === "storage" ? (
              <MicroSdPanel
                saved={savedCapture}
                key={savedCapture?.file.name}
              />
            ) : (
              <>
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
                              <Badge variant="outline">
                                {bcm == null ? "未接続" : `GPIO${bcm}`}
                              </Badge>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={bcm == null}
                                aria-label={`${role.toUpperCase()} の配線を外す`}
                                onClick={() =>
                                  apply(
                                    wire(
                                      scenario,
                                      { device: active, role },
                                      null,
                                    ),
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
                      spellCheck={false}
                      value={draft ?? JSON.stringify(selected.sample)}
                      aria-invalid={Boolean(draftError)}
                      aria-describedby={draftError ? "sample-error" : undefined}
                      onChange={(event) => {
                        setDraftError("");
                        setDraft(event.currentTarget.value);
                      }}
                    />
                    {draftError && (
                      <p
                        role="alert"
                        className="sample-error"
                        id="sample-error"
                      >
                        {draftError}
                      </p>
                    )}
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
                          setDraftError(
                            "応答値を有効な JSON で入力してください。",
                          );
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
                      <pre
                        className="reading"
                        aria-label="選択中のセンサー結果"
                      >
                        {selectedReport.status === "ok"
                          ? JSON.stringify(selectedReport.values, null, 2)
                          : selectedReport.error}
                      </pre>
                    )}
                  </>
                ) : (
                  <p className="inspector-empty">
                    「配線を検証」で模擬応答とピン割り当てを確認できます。
                  </p>
                )}
              </>
            )}
          </aside>
        </main>
      )}
    </div>
  );
}
