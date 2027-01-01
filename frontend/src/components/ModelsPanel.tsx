import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { ModelInfo, ModelRole, ModelsResponse } from "../api";
import { api } from "../api";
import { useT } from "../i18n";
import { cloudName, isCloud, useAccounts } from "../lib/accounts";
import { formatBytes, percent } from "../lib/bytes";
import { blend, shape } from "../lib/wave";
import { AccountsSection } from "./AccountsSection";
import { Wave } from "./Wave";

/** The way from the video to the dub. Roles the list does not name belong to the last step. */
const STEPS: { title: string; main: string; roles: string[] }[] = [
  { title: "Recognises speech", main: "asr", roles: ["asr", "diarization"] },
  { title: "Translates", main: "translation", roles: ["translation", "ollama"] },
  { title: "Speaks", main: "tts", roles: ["tts"] },
  { title: "Mixes the sound", main: "separation", roles: ["separation", "cloning", "ffmpeg", "tools"] },
];
const SOUND = shape(88, 5);
const stepOf = (role: string) => {
  const i = STEPS.findIndex((s) => s.roles.includes(role));
  return i < 0 ? STEPS.length - 1 : i;
};

interface Props {
  data: ModelsResponse | null;
  onChanged: () => void;
  error?: string | null;
  /** Offer translation through the user's own Claude or ChatGPT account. */
  cloudAccounts?: boolean;
  /** The model that translates new dubs; "@claude/…" and "@gpt/…" are the user's accounts. */
  translator?: string;
  /** The step to open with; null: the first one that still needs something. */
  firstStep?: number | null;
}

const STATUS_LABEL: Record<ModelInfo["status"], string> = {
  recommended: "Recommended",
  available: "Available",
  experimental: "Advanced",
  not_recommended: "Not recommended",
  custom: "Added by you",
};

const FIT_CLASS: Record<string, string> = {
  ok: "chip chip-ok",
  cpu: "chip",
  partial: "chip chip-warn",
  too_big: "chip chip-warn",
  no_gpu: "chip chip-warn",
  needs_nvidia: "chip chip-warn",
};

/** On an Apple Silicon Mac the GPU has no card of its own: say "Mac" and "memory". */
const FIT_LABEL_MAC: Record<string, string> = {
  ok: "Fits your Mac",
  partial: "Only partly fits your Mac",
  too_big: "Too big for your Mac",
  no_gpu: "No Apple Silicon chip found",
};

const FIT_LABEL: Record<string, string> = {
  ok: "Fits your graphics card",
  cpu: "Runs on the processor",
  partial: "Only partly fits your card",
  too_big: "Too big for your card",
  no_gpu: "No NVIDIA card found",
  needs_nvidia: "Needs an NVIDIA card",
};

function Progress({ m }: { m: ModelInfo }) {
  const t = useT();
  const d = m.download;
  if (d?.status === "cancelled") return <p className="hint basis-full">{t("Download cancelled. Nothing was kept.")}</p>;
  if (!d || (d.status !== "queued" && d.status !== "running" && d.status !== "error")) return null;
  const pct = percent(d.done, d.total);
  return (
    <div className="basis-full">
      <div
        role="progressbar"
        aria-label={t("Download of {name}", { name: m.title })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="meter"
      >
        <span
          data-state={d.status === "error" ? "failed" : undefined}
          style={{ width: `${d.status === "error" ? 100 : pct}%` }}
        />
      </div>
      {d.status === "error" ? (
        <p className="mt-1 text-sm text-bad" role="alert">
          {d.error}
        </p>
      ) : (
        <p className="hint mt-1">
          {d.status === "queued"
            ? t("Waiting for the previous download…")
            : d.show_bytes === false
              ? `${pct}%`
              : `${pct}% · ${t("{a} of {b}", { a: formatBytes(d.done), b: formatBytes(d.total) })}`}
          {d.message && d.status === "running" ? ` · ${t(d.message)}` : ""}
        </p>
      )}
    </div>
  );
}

function Details({ m, mac }: { m: ModelInfo; mac: boolean }) {
  const t = useT();
  const r = m.requirements;
  return (
    <>
      {m.choose_if.length > 0 && (
        <div>
          <p className="font-medium">{t("Choose it if")}</p>
          <ul className="list-disc pl-5 text-muted">
            {m.choose_if.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {m.avoid_if.length > 0 && (
        <div>
          <p className="font-medium">{t("Skip it if")}</p>
          <ul className="list-disc pl-5 text-muted">
            {m.avoid_if.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-muted">
        <span className="font-medium text-ink">{t("Needs:")}</span>{" "}
        {t("about {size} download, {disk} GB on disk", { size: formatBytes(m.size_bytes), disk: r.disk_gb })}
        {r.vram_gb !== null
          ? `, ${t(mac ? "about {gb} GB of the Mac's memory" : "about {gb} GB of graphics memory", { gb: r.vram_gb })}`
          : `, ${t(mac ? "no extra memory" : "no graphics memory")}`}.
        {r.note ? ` ${r.note}` : ""}
        {r.needs_packages ? ` ${t("Needs the optional packages.")}` : ""}
      </p>
      <p className="text-muted">
        <span className="font-medium text-ink">{t("This computer:")}</span> {m.fits.text}
      </p>
      {m.languages && (
        <p className="text-muted">
          <span className="font-medium text-ink">{t("Languages:")}</span> {m.languages}
        </p>
      )}
      <p className="text-muted">
        <span className="font-medium text-ink">{t("Measured here:")}</span>{" "}
        {m.measured ?? t("Not measured yet. Treat the description as the maker's claim, not our result.")}
      </p>
      <p className="text-muted">
        <span className="font-medium text-ink">{t("Licence:")}</span>{" "}
        <a href={m.license.url} target="_blank" rel="noreferrer noopener" className="underline">
          {m.license.name}
        </a>
        {m.pinned ? ` · ${m.pinned}` : ""}
      </p>
      {m.installed && (m.locations.length > 0 || m.store_note) && (
        <p className="font-mono text-xs break-all text-muted">
          {m.locations.length > 0 ? m.locations.join("\n") : m.store_note}
          {m.size_on_disk !== null ? ` · ${t("{size} on disk", { size: formatBytes(m.size_on_disk) })}` : ""}
        </p>
      )}
    </>
  );
}

function Card({
  m,
  role,
  data,
  onAction,
}: {
  m: ModelInfo;
  role: ModelRole | undefined;
  data: ModelsResponse;
  onAction: (fn: () => Promise<unknown>) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const d = m.download;
  const active = d?.status === "queued" || d?.status === "running";
  const shared = m.store_note !== null;
  const mac = data.hardware?.gpu?.unified === true;
  const lastOfRequired =
    m.required && data.models.filter((x) => x.role === m.role && x.installed).length === 1;
  const fits = t((mac ? FIT_LABEL_MAC[m.fits.level] : undefined) ?? FIT_LABEL[m.fits.level] ?? m.fits.level);
  const inUse = m.installed && m.selected && role?.selectable;
  return (
    <li className="row" data-testid={`model-${m.id}`}>
      <div className="min-w-0 flex-[1_1_300px]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          {m.title}
          {m.update.available && <span className="chip chip-warn">{t("Update available")}</span>}
          {(m.status === "experimental" || m.status === "not_recommended" || m.status === "custom") && (
            <span className={`chip ${m.status === "not_recommended" ? "chip-warn" : ""}`}>{t(STATUS_LABEL[m.status])}</span>
          )}
          {m.status === "recommended" && !m.installed && <span className="chip chip-ok">{t(STATUS_LABEL[m.status])}</span>}
          <span className={FIT_CLASS[m.fits.level] ?? "chip"} title={m.fits.text}>
            {fits}
          </span>
        </p>
        <p className="hint">{m.summary}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono text-[13px] text-muted tabular-nums">{m.installed ? (m.size_on_disk !== null ? formatBytes(m.size_on_disk) : "") : formatBytes(m.size_bytes)}</span>
        {inUse ? (
          <span className="pill bg-dub-soft text-dub-ink">{t("In use for new dubs")}</span>
        ) : (
          m.installed && <span className="pill bg-ok-soft text-ok">{t("✓ installed")}</span>
        )}
        {!m.installed && !m.available && !active && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => onAction(() => api.downloadModels(["packages", m.id]))}>
            {t("Download with the optional packages")}
          </button>
        )}
        {active && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={d?.cancelling || d?.cancellable === false}
            title={d?.cancellable === false ? t("This step can no longer be cancelled") : undefined}
            onClick={() => onAction(() => api.cancelModel(m.id))}
          >
            {d?.cancelling ? t("Cancelling…") : t("Cancel")}
          </button>
        )}
        {!m.installed && m.available && !active && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => onAction(() => api.downloadModels([m.id]))}>
            {d?.status === "error" ? t("Try again") : t("Download")}
          </button>
        )}
        {m.installed && role?.selectable && !m.selected && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => onAction(() => api.selectModel(m.id))}>
            {t("Use for new dubs")}
          </button>
        )}
        {m.installed && m.update.available && (
          <button type="button" disabled={active} className="btn-primary btn-sm" onClick={() => onAction(() => api.modelAction(m.id, "update"))}>
            {t("Update")}
          </button>
        )}
        <button type="button" className="tool" aria-expanded={open} aria-label={t("Details of {name}", { name: m.title })} title={t("Details")} onClick={() => setOpen((v) => !v)}>
          <ChevronDown className={`size-[18px] transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <Progress m={m} />
      {open && (
        <div className="basis-full space-y-2.5 text-sm">
          <Details m={m} mac={mac} />
          {m.installed && !confirming && (
            <div className="flex flex-wrap gap-2 pt-1">
              {m.can_open_folder && (
                <button type="button" className="mini" onClick={() => onAction(() => api.openModelsFolder(m.id))}>
                  {t("Open folder")}
                </button>
              )}
              <button type="button" disabled={active} className="mini" onClick={() => onAction(() => api.modelAction(m.id, "repair"))}>
                {t("Re-download")}
              </button>
              {m.can_delete && (
                <button type="button" disabled={active} className="mini text-bad" onClick={() => setConfirming(true)}>
                  {t("Delete")}
                </button>
              )}
            </div>
          )}
          {confirming && (
            <div className="alert space-y-2.5" role="alertdialog" aria-label={t("Delete {name}", { name: m.title })}>
              <p>
                {t("Delete")} <strong>{m.title}</strong> {t("from this computer? You can download it again later.")}
              </p>
              {shared && <p>{t("Ollama keeps its models for every program on this PC; other programs lose this model too.")}</p>}
              {lastOfRequired && <p>{t("It is the only one installed for this step, so dubbing will not work until you download one again.")}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-danger btn-sm"
                  onClick={() => {
                    setConfirming(false);
                    onAction(() => api.deleteModel(m.id));
                  }}
                >
                  {t("Yes, delete")}
                </button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirming(false)}>
                  {t("Cancel")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function ModelsPanel({ data, onChanged, error, cloudAccounts = false, translator = "", firstStep = null }: Props) {
  const t = useT();
  const accounts = useAccounts(false); // only what the section below has already asked for
  const [chosen, setChosen] = useState<number | null>(firstStep);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [sizes, setSizes] = useState<ModelsResponse | null>(null);
  // measured automatically, again whenever the set of installed models or a download changes
  const installedKey = data ? data.models.filter((m) => m.installed).map((m) => m.id).join(",") + (data.busy ? "!" : "") : "";
  useEffect(() => {
    if (!data || data.busy) return;
    let alive = true;
    api.models(true).then((r) => alive && Array.isArray(r?.models) && setSizes(r)).catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installedKey]);
  if (!data) return <p className="text-muted">{t("Loading…")}</p>;
  const view = sizes ? { ...data, models: data.models.map((m) => ({ ...m, size_on_disk: sizes.models.find((x) => x.id === m.id)?.size_on_disk ?? m.size_on_disk })) } : data;
  const missing = data.models.filter((m) => m.required && data.required_missing.includes(m.id));
  const total = missing.reduce((a, m) => a + m.size_bytes, 0);
  const hw = data.hardware;

  const run = (fn: () => Promise<unknown>, after?: (r: unknown) => void) => {
    setProblem(null);
    setMessage(null);
    fn()
      .then((r) => {
        after?.(r);
        onChanged();
      })
      .catch((e: unknown) => {
        setProblem(e instanceof Error ? e.message : String(e));
        onChanged();
      });
  };

  const checkUpdates = () =>
    run(api.checkModelUpdates, (r) => {
      const res = r as { checked: number; updates: string[]; errors: Record<string, string> };
      const failed = Object.keys(res.errors).length;
      setMessage(
        `${t(res.checked === 1 ? "{n} installed model checked:" : "{n} installed models checked:", { n: res.checked })} ` +
          (res.updates.length > 0 ? t("{n} can be updated.", { n: res.updates.length }) : t("all up to date.")) +
          (failed > 0 ? ` ${t("{n} could not be checked (offline?).", { n: failed })}` : ""),
      );
    });

  const roles: ModelRole[] = data.roles?.length
    ? data.roles
    : Array.from(new Set(data.models.map((m) => m.role))).map((id) => ({
        id, title: id, description: "", required: true, selectable: false, selected_id: null,
      }));
  // opened where something is needed, otherwise at the beginning
  const needed = missing.map((m) => stepOf(m.role));
  const step = chosen ?? (needed.length > 0 ? Math.min(...needed) : 0);
  const inStep = (i: number) => data.models.filter((m) => stepOf(m.role) === i);
  /** Who does the step, or what is wrong with it. */
  const worker = (i: number): { text: string; warn?: boolean } => {
    const models = inStep(i);
    if (i === 1 && isCloud(translator)) return { text: cloudName(translator, accounts) };
    if (models.some((m) => m.download?.status === "running" || m.download?.status === "queued")) return { text: t("downloading…"), warn: true };
    if (needed.includes(i)) return { text: t("download needed"), warn: true };
    const mine = models.filter((m) => m.role === STEPS[i]?.main && m.installed);
    const used = mine.find((m) => m.selected) ?? mine[0];
    return { text: used?.title ?? (i === STEPS.length - 1 ? t("FFmpeg, without extras") : "–") };
  };
  const gpu = hw?.gpu ? (hw.gpu.name.replace(/^NVIDIA GeForce /, "")) : null;
  const order = (r: ModelRole) => (STEPS[stepOf(r.id)]?.roles.indexOf(r.id) ?? -1);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="title">{t("AI models")}</h1>
          <p className="mt-1.5 text-muted">{t("Four steps from the video to the dub. Click a step to choose who does it.")}</p>
        </div>
        {hw && (
          <p className="hint">
            {gpu && `${gpu} · `}
            {t("{size} free", { size: formatBytes(hw.disk_free_bytes) })}
          </p>
        )}
      </div>

      {(error || problem) && (
        <p className="alert alert-bad" role="alert">
          {error ?? problem}
        </p>
      )}
      {message && (
        <p className="alert" role="status">
          {message}
        </p>
      )}
      {data.ollama_running === false && data.models.some((m) => m.role === "ollama" && m.installed) && (
        <div className="alert alert-warn flex flex-wrap items-center justify-between gap-3" role="status">
          <span>{t("Ollama is not running, so the translation models it keeps cannot be shown as downloaded yet.")}</span>
          <button type="button" className="btn-secondary btn-sm" onClick={() => run(() => api.startOllama())}>
            {t("Start Ollama")}
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <button type="button" onClick={() => run(() => api.downloadModels())} disabled={data.busy} className="btn-primary self-start">
          {data.busy ? t("Downloading…") : t("Download the required models ({size})", { size: formatBytes(total) })}
        </button>
      )}

      <div className="chain" role="group" aria-label={t("Steps")}>
        {STEPS.map((s, i) => {
          const who = worker(i);
          return (
            <button
              key={s.title}
              type="button"
              className="choice min-h-[148px] flex-col !items-start justify-between !gap-3.5 !rounded-[18px] bg-panel !p-4"
              aria-pressed={i === step}
              onClick={() => setChosen(i)}
            >
              <Wave bars={SOUND.slice(i * 22, (i + 1) * 22)} color={(x) => blend((i + x) / STEPS.length)} className="h-[34px] w-full" />
              <span className="w-full">
                <span className="hint block">
                  {i + 1}. {t(s.title)}
                </span>
                <span className={`block text-base leading-[1.3] font-semibold ${who.warn ? "text-warn" : ""}`}>{who.text}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="panel space-y-3 !p-2">
        {step === 1 && cloudAccounts && <AccountsSection onChanged={onChanged} />}
        {roles
          .filter((role) => stepOf(role.id) === step)
          .sort((a, b) => order(a) - order(b))
          .map((role) => {
            const rows = view.models.filter((m) => m.role === role.id);
            if (rows.length === 0) return null;
            return (
              <section key={role.id} aria-label={role.title}>
                <div className="group-head">
                  <h2 className="head">{role.title}</h2>
                  <p className="hint">{role.description}</p>
                </div>
                <ul>
                  {rows.map((m) => (
                    <Card key={m.id} m={m} role={role} data={view} onAction={run} />
                  ))}
                </ul>
                {role.id === "translation" && (
                  <form
                    className="row text-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const added = tag.trim();
                      if (!added) return;
                      run(() => api.addOllamaModel(added), () => {
                        setTag("");
                        setMessage(t("Added {tag}. Download it from the list above.", { tag: added }));
                      });
                    }}
                  >
                    <label className="flex flex-wrap items-center gap-2.5">
                      {t("Add an Ollama model by name")}
                      <input className="field field-sm !min-h-10 !w-56" placeholder={t("for example gemma3:12b")} value={tag} onChange={(e) => setTag(e.target.value)} />
                    </label>
                    <button type="submit" className="btn-secondary btn-sm" disabled={!tag.trim()}>
                      {t("Add")}
                    </button>
                    <span className="hint">{t("Found on ollama.com. LocalDub has not tested it for Slovak.")}</span>
                  </form>
                )}
              </section>
            );
          })}
      </div>

      {hw && (
        <section className="flex flex-col gap-2.5 px-1" aria-label={t("This computer")}>
          <p className="text-sm">
            <span className="font-medium">{t(hw.gpu?.unified ? "Chip:" : "Graphics card:")}</span>{" "}
            {hw.gpu
              ? hw.gpu.unified
                ? t("{name}, {gb} GB usable by the GPU", { name: hw.gpu.name, gb: hw.gpu.vram_gb })
                : `${hw.gpu.name}, ${hw.gpu.vram_gb} GB`
              : t("no NVIDIA card found (models run on the processor, slowly)")}
            {hw.gpu?.vendor === "amd" &&
              ` (${t("translation in Ollama can use it; speech recognition, separation and voice cloning need NVIDIA and run on the processor")})`}
            {(hw.gpu?.vendor === "intel" || hw.gpu?.vendor === "other") && ` (${t("not used: the models run on the processor, slowly")})`}
            {" · "}
            <span className="font-medium">{t("Memory:")}</span> {hw.ram_gb ?? "?"} GB
          </p>
          {data.paths && (
            <p className="font-mono text-xs break-all text-muted">
              {t("Models folder:")} {data.paths.models}
            </p>
          )}
          {sizes && (
            <p className="hint">
              {t("All installed models together: {size}.", {
                size: formatBytes(view.models.reduce((a, m) => a + (m.installed ? (m.size_on_disk ?? 0) : 0), 0)),
              })}
              {typeof sizes.models_bytes === "number" &&
                ` ${t("Models folder in total: {size} (Ollama's own store is separate).", { size: formatBytes(sizes.models_bytes) })}`}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="mini" onClick={checkUpdates}>
              {t("Check the models for updates")}
            </button>
            <button type="button" className="mini" onClick={() => run(() => api.openModelsFolder())}>
              {t("Open models folder")}
            </button>
            <button type="button" className="mini" onClick={() => run(() => api.models(true), (r) => setSizes(r as ModelsResponse))}>
              {t("Measure disk usage again")}
            </button>
          </div>
        </section>
      )}

      {data.catalog_version && (
        <p className="hint px-1">
          {t("Model list version {v}. New models arrive with program updates; nothing is checked online until you press “Check the models for updates”.", { v: data.catalog_version })}
        </p>
      )}
    </div>
  );
}
