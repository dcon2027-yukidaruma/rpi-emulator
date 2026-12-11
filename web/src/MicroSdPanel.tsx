import { useEffect, useState } from "react";
import { Download, HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  type Capture,
  type Recording,
  type SdFile,
  request,
} from "@/lib/workbench";

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "short",
  timeStyle: "medium",
});
const sizeFormat = new Intl.NumberFormat("ja-JP", {
  style: "unit",
  unit: "byte",
});

export function MicroSdPanel({ saved }: { saved: Capture | null }) {
  const [files, setFiles] = useState<SdFile[] | null>(null);
  const [selection, setSelection] = useState("");
  const [loaded, setLoaded] = useState<{ name: string; record: Recording }>();
  const [listError, setListError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const name = selection || saved?.file.name || files?.[0]?.name || "";
  const file = files?.find((entry) => entry.name === name) ?? saved?.file;
  const path = `/api/sd/${encodeURIComponent(name)}`;
  const record =
    name === saved?.file.name
      ? saved
      : loaded?.name === name
        ? loaded.record
        : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void request<{ files: SdFile[] }>("/api/sd", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setFiles(result.files);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setListError(error.message);
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!name || name === saved?.file.name) return;
    const controller = new AbortController();
    void request<Recording>(path, { signal: controller.signal })
      .then((record) => {
        if (!controller.signal.aborted) setLoaded({ name, record });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setPreviewError(error.message);
      });
    return () => controller.abort();
  }, [attempt, name, path, saved?.file.name]);

  const available = files ?? (saved ? [saved.file] : []);

  return (
    <section className="storage-panel" aria-labelledby="sd-title">
      <div className="storage-heading">
        <span aria-hidden="true">
          <HardDrive size={17} />
        </span>
        <div>
          <h2 id="sd-title">Pi 4 の microSD</h2>
          {saved && <p role="status">計測結果を保存しました</p>}
        </div>
      </div>
      {(listError || previewError) && (
        <div className="storage-error">
          <p role="alert">{listError || previewError}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setListError("");
              setPreviewError("");
              setAttempt((attempt) => attempt + 1);
            }}
          >
            再試行
          </Button>
        </div>
      )}
      {available.length > 0 ? (
        <>
          <label htmlFor="sd-file">保存した計測ファイル</label>
          <NativeSelect
            id="sd-file"
            value={name}
            onChange={(event) => {
              setPreviewError("");
              setSelection(event.currentTarget.value);
            }}
          >
            {available.map((entry, index) => (
              <NativeSelectOption key={entry.name} value={entry.name}>
                {dateFormat.format(new Date(entry.modified_at))} ·{" "}
                {available.length - index}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {file && (
            <p className="storage-size">{sizeFormat.format(file.size)}</p>
          )}
          {record ? (
            <>
              <p aria-label="計測したゲスト">
                {record.guest.model} · {record.guest.root_device}
              </p>
              <pre
                className="reading storage-record"
                tabIndex={0}
                aria-label="保存した計測データ"
              >
                {JSON.stringify(
                  {
                    recorded_at: record.recorded_at,
                    readings: record.readings,
                    guest: record.guest,
                  },
                  null,
                  2,
                )}
              </pre>
            </>
          ) : (
            !previewError && <p role="status">計測データを読み込み中…</p>
          )}
          <Button asChild variant="outline" size="sm">
            <a href={path} download={name}>
              <Download aria-hidden="true" /> 計測 JSON を保存
            </a>
          </Button>
        </>
      ) : files ? (
        <p>
          「Pi 4 で UART 計測・保存」で SEN0598 の結果をゲストの microSD
          に書き込みます。
        </p>
      ) : (
        !listError && <p role="status">保存ファイルを読み込み中…</p>
      )}
    </section>
  );
}
