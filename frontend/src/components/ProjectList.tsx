import type { Project } from "../api";
import { useI18n } from "../i18n";
import { formatPercent, formatTime, statusLabel } from "../lib/format";
import { shape } from "../lib/wave";

interface Props {
  projects: Project[];
  selected: number | "new" | "models";
  onSelect: (id: number) => void;
}

const BARS = 7;

/** A small waveform of every dub: coral when it is dubbed, blue where the original still waits. */
function Thumb({ project }: { project: Project }) {
  const job = project.latest_job;
  const done = job?.status === "done" ? BARS : job?.status === "running" ? job.progress * BARS : 0;
  const color = (i: number) => {
    if (job?.status === "failed") return "var(--bad)";
    if (i < done) return "var(--dub)";
    return job?.status === "running" ? "var(--orig)" : "var(--muted)";
  };
  return (
    <span className="thumb" aria-hidden="true">
      {shape(BARS * 3, project.id + 3)
        .filter((_, i) => i % 3 === 0)
        .map((h, i) => (
          <i key={i} className="w-[3px] rounded-[2px]" style={{ height: Math.round(7 + h * 16), background: color(i) }} />
        ))}
    </span>
  );
}

export function ProjectList({ projects, selected, onSelect }: Props) {
  const { t, lang } = useI18n();
  // The queue is first come, first served: waiting jobs are numbered by their job id.
  const waiting = projects
    .filter((p) => p.latest_job?.status === "queued")
    .sort((a, b) => (a.latest_job?.id ?? 0) - (b.latest_job?.id ?? 0))
    .map((p) => p.id);
  const state = (p: Project) => {
    const job = p.latest_job;
    if (job?.status === "queued") return t("Waiting in queue (#{n})", { n: waiting.indexOf(p.id) + 1 });
    const text = t(statusLabel(job));
    return job?.status === "running" ? `${formatPercent(job.progress, lang)} · ${text}` : p.duration > 0 ? `${text} · ${formatTime(p.duration)}` : text;
  };
  return (
    <nav aria-label={t("Projects")} className="flex flex-col gap-1">
      <p className="px-3 pt-4 pb-1 text-[13px] font-medium text-muted">
        {t("Projects")}
        {waiting.length > 0 && <span className="font-normal"> · {t("{n} waiting in the queue", { n: waiting.length })}</span>}
      </p>
      {projects.map((p) => (
        <button key={p.id} type="button" className="nav" onClick={() => onSelect(p.id)} aria-current={selected === p.id} title={p.name}>
          <Thumb project={p} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{p.name}</span>
            <span className="hint block truncate font-normal">{state(p)}</span>
          </span>
        </button>
      ))}
      {projects.length === 0 && <p className="hint px-3">{t("No dubs yet. Start one with the button above.")}</p>}
    </nav>
  );
}
