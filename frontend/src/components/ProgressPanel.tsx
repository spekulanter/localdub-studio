import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type Job, type SegmentRow, type Stage } from "../api";
import { useI18n, useT } from "../i18n";
import { formatPercent, statusLabel } from "../lib/format";
import { useWaveform } from "../lib/useWaveform";
import { bars, shape } from "../lib/wave";
import { Wave } from "./Wave";

const ORDER: Stage[] = ["download", "probe", "extract", "asr", "diarize", "translate", "tts", "separate", "convert", "assemble", "export"];

/** The stages as the steps somebody waiting for a dub thinks in. */
const STEPS: { name: string; stages: Stage[] }[] = [
  { name: "Video", stages: ["download", "probe", "extract"] },
  { name: "Speech", stages: ["asr"] },
  { name: "Speakers", stages: ["diarize"] },
  { name: "Translation", stages: ["translate"] },
  { name: "Slovak voice", stages: ["tts"] },
  { name: "Sound", stages: ["separate", "convert", "assemble"] },
  { name: "MP4 and subtitles", stages: ["export"] },
];
const BARS = 110;

interface Props {
  job: Job;
  /** The video comes from a link, so downloading is the first step. */
  hasDownload?: boolean;
  /** Stages this dub does not need. */
  skip?: Stage[];
  onCancel: () => void;
  onRetry: () => void;
  busy: boolean;
}

type T = ReturnType<typeof useT>;

/** "[download] What to do: the program's own words": what to do has a translation. */
export const readableError = (error: string, t: T) => error.replace(/^(\[\w+\] )?([^:]+)(?=: )/, (_, stage: string | undefined, advice: string) => (stage ?? "") + t(advice));

/** "about 25 min left": rounded, because it is a guess (to the minute below 20 min, then 5 min). */
export function remainingText(seconds: number, t: T): string {
  if (seconds <= 0) return t("taking a little longer than estimated");
  if (seconds < 60) return t("less than a minute left");
  const minutes = seconds < 20 * 60 ? Math.ceil(seconds / 60) : Math.round(seconds / 300) * 5;
  if (minutes < 60) return t("about {m} min left", { m: minutes });
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? t("about {h} h {m} min left", { h, m }) : t("about {h} h left", { h });
}

/** Seconds until `end` (Unix time), recounted every second so it moves between updates. */
function useSecondsUntil(end: number | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (end == null) return;
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  return end == null ? null : end - now;
}

/** The line that gets its voice right now. */
export function SpokenNow({ job, segments }: { job: Job; segments: SegmentRow[] }) {
  const t = useT();
  const at = job.status === "running" && job.stage === "tts" ? /^(\d+)\/(\d+)/.exec(job.message) : null;
  const line = at ? segments[Number(at[1]) - 1] : undefined;
  if (!at || !line) return null;
  return (
    <section className="panel flex flex-col gap-2 !px-[26px] !py-[22px]">
      <p className="hint">{t("Making the voice of line {n} of {all}", { n: at[1] ?? "", all: at[2] ?? "" })}</p>
      <p className="text-orig-ink">{line.source_text}</p>
      <p className="text-xl leading-[1.35] font-medium tracking-[-0.01em]">{line.translated_text}</p>
    </section>
  );
}

export function ProgressPanel({ job, onCancel, onRetry, busy, hasDownload = false, skip = [] }: Props) {
  const { t, lang } = useI18n();
  const left = useSecondsUntil(job.status === "running" ? job.eta_end : null);
  const order = hasDownload ? ORDER : ORDER.filter((s) => s !== "download");
  const active = job.status === "queued" || job.status === "running";
  const pct = job.status === "done" ? 100 : Math.round(job.progress * 100);
  const current = job.stage === "" ? -1 : order.indexOf(job.stage);
  const [log, setLog] = useState<string[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(t("Copied"));
    } catch {
      setCopied(t("Could not copy: use Download log"));
    }
    window.setTimeout(() => setCopied(null), 3000);
  }
  const copyFullLog = async () => copy(`${job.error ?? ""}\n\n${await api.jobLogFull(job.id)}`);

  useEffect(() => {
    if (job.status !== "failed") {
      setLog(null);
      return;
    }
    api.jobLog(job.id, 25).then((r) => setLog(r.lines)).catch(() => setLog(null));
  }, [job.id, job.status]);

  // the real sound as soon as it was extracted, until then a drawn one
  const sound = useWaveform(job.project_id, current > order.indexOf("extract") || !active ? "sound" : "none").peaks;
  const heights = useMemo(() => (sound ? bars(sound.data, BARS) : shape(BARS, job.project_id + 8)), [sound, job.project_id]);
  const reached = (pct / 100) * BARS;
  const rest = job.status === "running" ? "var(--orig)" : "var(--line-strong)";
  const steps = STEPS.map((s) => ({ ...s, stages: s.stages.filter((x) => order.includes(x) && !skip.includes(x)) })).filter((s) => s.stages.length > 0);
  const message = t(job.message)
    .replace(/^(\d+)\/(\d+)$/, (_, a: string, b: string) => t("{a} of {b}", { a, b }))
    .replace(/^YouTube refused for the moment\. Trying again \((\d+)\/(\d+)\)$/, (_, i: string, n: string) => t("YouTube refused for the moment. Trying again ({i} of {n})…", { i, n }));

  return (
    <section className="panel flex flex-col gap-6 !p-[30px] !pb-[26px]" aria-label={t("Job progress")}>
      <div className="flex flex-wrap items-center gap-x-[18px] gap-y-3">
        {(job.status === "running" || pct > 0) && (
          <span className="text-[72px] leading-none font-semibold tracking-[-0.045em] tabular-nums">{formatPercent(pct / 100, lang)}</span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug font-medium">{t(statusLabel(job))}</h2>
          {left !== null && (
            <p className="text-muted" title={t("A guess from this computer's speed; it gets better after each finished dub.")}>
              {remainingText(left, t)}
            </p>
          )}
          {job.attempts > 1 && active && <p className="hint">{t("resumed (attempt {n})", { n: job.attempts })}</p>}
        </div>
        {active ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="btn-secondary"
            title={t("Stops the dub. Resume continues after the last finished step; the step that was running starts again.")}
          >
            <Pause className="size-4 fill-current" strokeWidth={0} aria-hidden /> {t("Pause")}
          </button>
        ) : (
          (job.status === "failed" || job.status === "cancelled") && (
            <button type="button" onClick={onRetry} disabled={busy} className="btn-primary">
              <Play className="size-4 fill-current" strokeWidth={0} aria-hidden /> {job.status === "failed" ? t("Retry (keeps finished steps)") : t("Resume")}
            </button>
          )
        )}
      </div>

      <div role="progressbar" aria-label={t("Job progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <Wave bars={heights} color={(_, i) => (i < reached ? "var(--dub)" : rest)} working={job.status === "running" ? Math.floor(reached) : undefined} className="h-[150px]" />
      </div>

      <ol className="grid grid-cols-[repeat(auto-fit,minmax(118px,1fr))] gap-3">
        {steps.map((s) => {
          const at = s.stages.map((x) => order.indexOf(x));
          const done = job.status === "done" || Math.max(...at) < current;
          const now = job.status === "running" && !done && Math.min(...at) <= current;
          return (
            <li key={s.name} className="border-t-[3px] pt-2.5" style={{ borderColor: done || now ? "var(--dub)" : "var(--line-strong)" }} aria-current={now ? "step" : undefined}>
              <p className={`text-[13px] font-medium ${now ? "text-dub-ink" : done ? "" : "text-muted"}`}>{t(s.name)}</p>
              <p className="hint break-words">{now ? message || t("working…") : done ? t("done") : t("waiting")}</p>
            </li>
          );
        })}
      </ol>

      {job.status === "failed" && (
        <div className="space-y-3" role="alert">
          <p className="alert alert-bad">{job.error ? readableError(job.error, t) : t("The job failed.")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void copy(job.error ?? "")} className="mini">
              {t("Copy error")}
            </button>
            <button type="button" onClick={() => void copyFullLog()} className="mini">
              {t("Copy full log")}
            </button>
            <a href={api.jobLogUrl(job.id)} download={`localdub-job-${job.id}.log`} className="mini">
              {t("Download log")}
            </a>
            {copied && (
              <span className="hint !text-ok" role="status">
                {copied}
              </span>
            )}
          </div>
          {log && log.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[13px] text-muted">{t("Show the last log lines")}</summary>
              <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-raise p-3 text-xs">{log.join("\n")}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
