import { Download, Ellipsis, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, watchJob, type Health, type Job, type Options, type Project, type SegmentsResponse, type Stage } from "../api";
import { useT } from "../i18n";
import { cloudName, isCloud, useAccounts } from "../lib/accounts";
import { formatTime, isActive, restartStage, STAGE_LABELS, statusLabel } from "../lib/format";
import { usePopover } from "../lib/ui";
import { useVideoClock } from "../lib/useVideoClock";
import { CloudNote } from "./CloudModels";
import { DialogueEditor } from "./DialogueEditor";
import { OptionFields, type Settings } from "./OptionFields";
import { Player, type Version } from "./Player";
import { ProgressPanel, SpokenNow } from "./ProgressPanel";
import { Timeline } from "./Timeline";

interface Props {
  projectId: number;
  options: Options;
  health: Health | null;
  onChanged: () => void;
  onDeleted: () => void;
  onOptionsChanged?: () => void;
}

const toSettings = (p: Project): Settings => ({
  source_lang: p.source_lang,
  voice: p.voice,
  llm_model: p.llm_model,
  asr_id: p.asr_id,
  original_audio: p.original_audio,
  keep_original_track: p.keep_original_track,
  diarize: p.diarize,
  clone_voice: p.clone_voice,
  clone_consent: p.clone_voice,
  num_speakers: p.num_speakers,
});

/** Stages that do nothing with these settings: the progress does not list them. */
function unused(p: Project): Stage[] {
  const out: Stage[] = [];
  if (!p.diarize) out.push("diarize");
  if (p.original_audio !== "background") out.push("separate");
  if (!p.clone_voice) out.push("convert");
  return out;
}

/** Everything that is done with the whole dub, next to its name. */
function ProjectMenu({ busy, active, onSettings, onDelete }: { busy: boolean; active: boolean; onSettings: () => void; onDelete: () => void }) {
  const t = useT();
  const menu = usePopover<HTMLDivElement>();
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!menu.open) setSure(false);
  }, [menu.open]);
  return (
    <div ref={menu.ref} className="relative">
      <button type="button" className="btn-secondary !w-11 !p-0" aria-label={t("More options")} title={t("More options")} aria-expanded={menu.open} onClick={menu.toggle}>
        <Ellipsis className="size-5" aria-hidden />
      </button>
      {menu.open && (
        <div className="pop top-[50px] right-0 w-[300px]">
          {sure ? (
            <div className="space-y-3 p-2" role="alertdialog" aria-label={t("Delete the dub")}>
              <p className="text-sm">{t("Delete this project and all of its files?")}</p>
              <div className="flex gap-2">
                <button type="button" className="btn-danger btn-sm" disabled={busy} onClick={onDelete}>
                  {t("Yes, delete")}
                </button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => setSure(false)}>
                  {t("Cancel")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="nav disabled:opacity-50"
                disabled={active}
                title={active ? t("Possible when the dub is paused or finished") : undefined}
                onClick={() => {
                  menu.close();
                  onSettings();
                }}
              >
                {t("Change the voice, sound or translator")}
              </button>
              <button type="button" className="nav text-bad" disabled={busy} onClick={() => setSure(true)}>
                {t("Delete the dub")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SubtitlesMenu({ projectId }: { projectId: number }) {
  const t = useT();
  const menu = usePopover<HTMLDivElement>();
  return (
    <div ref={menu.ref} className="relative">
      <button type="button" className="btn-secondary" aria-expanded={menu.open} onClick={menu.toggle}>
        {t("Subtitles")}
      </button>
      {menu.open && (
        <div className="pop top-[50px] right-0 w-[240px]">
          <a className="nav" href={api.fileUrl(projectId, "srt")} onClick={menu.close}>
            {t("Slovak subtitles (.srt)")}
          </a>
          <a className="nav" href={api.fileUrl(projectId, "srt_en")} onClick={menu.close}>
            {t("English subtitles (.srt)")}
          </a>
        </div>
      )}
    </div>
  );
}

export function ProjectView({ projectId, options, health, onChanged, onDeleted, onOptionsChanged }: Props) {
  const t = useT();
  const [project, setProject] = useState<Project | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [segments, setSegments] = useState<SegmentsResponse | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [view, setView] = useState<Version>("dub");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastStage = useRef<string>("");
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const clock = useVideoClock(video);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const accounts = useAccounts(false); // only what is already known: a name does not need the programs

  const load = useCallback(async () => {
    try {
      const p = await api.project(projectId);
      setProject(p);
      setJob(p.latest_job);
      setDraft(toSettings(p));
      setSegments(await api.segments(projectId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Follow the active job; reload everything when it ends.
  const activeId = isActive(job) ? job?.id : undefined;
  useEffect(() => {
    if (activeId === undefined) return;
    return watchJob(
      activeId,
      (j) => {
        setJob(j);
        if (j.stage !== lastStage.current) {
          lastStage.current = j.stage;
          api.segments(projectId).then(setSegments).catch(() => undefined);
        }
        if (j.status !== "queued" && j.status !== "running") {
          void load();
          onChanged();
        }
      },
      () => setError(t("Lost the connection to the server. Reload the page.")),
    );
  }, [activeId, projectId, load, onChanged]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!project || !draft) {
    return error ? <p className="text-bad" role="alert">{error}</p> : <p className="text-muted">{t("Loading…")}</p>;
  }

  const active = isActive(job);
  const stage = restartStage(toSettings(project), draft);
  const done = project.has_output;
  const editable = !active && !busy && segments !== null && segments.stage !== null && segments.stage !== "asr";

  const lines = segments?.segments ?? [];
  const version: Version = done ? view : "original";
  const stamp = job?.finished_at ?? 0;
  const translator = isCloud(project.llm_model)
    ? cloudName(project.llm_model, accounts)
    : ((options.translation_choices ?? []).find((c) => c.tag === project.llm_model)?.title ?? project.llm_model);
  const seek = (sec: number) => {
    if (video) video.currentTime = sec;
  };
  const firstRun = active && !done; // nothing to watch or to change yet
  const settings = settingsOpen || (job === null && !active);
  const consentMissing = draft.clone_voice && !draft.clone_consent;
  const dialogue = (readOnly: boolean) => (
    <DialogueEditor
      projectId={projectId}
      data={segments}
      options={options}
      llmModel={project.llm_model}
      editable={editable && !readOnly}
      selectedId={selectedId}
      playingAt={readOnly || !clock.playing ? null : clock.time}
      onSelect={(id) => {
        setSelectedId(id);
        const line = lines.find((l) => l.id === id);
        if (line) seek(version === "dub" ? (line.placed_start ?? line.start) : line.start);
      }}
      renderVersion={stamp}
      onChange={() => void api.segments(projectId).then(setSegments)}
      onRerender={() => void act(() => api.startJob(projectId, "tts"))}
      busy={busy}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_300px]">
          <h1 className="title-sm truncate pb-0.5" title={project.name}>
            {project.name}
          </h1>
          <p className="hint truncate">
            {done && !active && `${t(statusLabel(job))} · `}
            {project.source_url ? (
              <a href={project.source_url} target="_blank" rel="noreferrer noopener" className="link">
                YouTube
              </a>
            ) : (
              !done && project.original_name
            )}
            {(project.source_url || !done) && " · "}
            {project.duration > 0 && `${formatTime(project.duration)} · `}
            {t("voice {voice}", { voice: project.voice })} · {t("translated by {model}", { model: translator })}
          </p>
        </div>
        <ProjectMenu
          busy={busy}
          active={active}
          onSettings={() => setSettingsOpen(true)}
          onDelete={() =>
            void act(async () => {
              await api.deleteProject(projectId);
              onDeleted();
            })
          }
        />
        {done && (
          <>
            <SubtitlesMenu projectId={projectId} />
            <a className="btn-primary" href={api.fileUrl(projectId, "video")}>
              <Download className="size-[18px]" strokeWidth={2} aria-hidden /> {t("Download MP4")}
            </a>
          </>
        )}
      </header>

      {error && (
        <p className="alert alert-bad" role="alert">
          {error}
        </p>
      )}

      {job && job.status !== "done" && (
        <ProgressPanel
          job={job}
          hasDownload={project.source_url !== null}
          skip={unused(project)}
          busy={busy}
          onCancel={() => void act(() => api.cancelJob(job.id))}
          onRetry={() => void act(() => api.startJob(projectId))}
        />
      )}
      {job && active && <SpokenNow job={job} segments={lines} />}
      {firstRun && <p className="hint">{t("You can close the window. The dub is paused and goes on the next time.")}</p>}

      {settings && !active && (
        <section className="flex flex-col gap-4" aria-label={t("Settings of this dub")}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="head">{t("Settings of this dub")}</h2>
            {job !== null && (
              <button
                type="button"
                className="tool"
                aria-label={t("Close the settings")}
                title={t("Close the settings")}
                onClick={() => {
                  setSettingsOpen(false);
                  setDraft(toSettings(project));
                }}
              >
                <X className="size-[18px]" strokeWidth={1.75} aria-hidden />
              </button>
            )}
          </div>
          <OptionFields options={options} health={health} value={draft} onChange={setDraft} disabled={busy} onPackagesInstalled={onOptionsChanged} />
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="max-w-[68ch] min-w-0 flex-[1_1_320px] space-y-1">
              {consentMissing && <p className="text-[13px] font-medium text-warn">{t("Confirm that you may imitate the original voice, or switch that option off.")}</p>}
              <CloudNote model={draft.llm_model} accounts={accounts} />
              {stage && job !== null && <p className="hint">{t("Re-runs from “{stage}” — earlier steps are reused.", { stage: t(STAGE_LABELS[stage]) })}</p>}
            </div>
            {job === null && !stage ? (
              <button type="button" onClick={() => void act(() => api.startJob(projectId))} disabled={busy} className="btn-primary">
                {t("Start dubbing")}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || !stage || consentMissing}
                onClick={() =>
                  void act(async () => {
                    await api.patchProject(projectId, {
                      voice: draft.voice,
                      llm_model: draft.llm_model,
                      asr_id: draft.asr_id,
                      original_audio: draft.original_audio,
                      keep_original_track: draft.keep_original_track,
                      diarize: draft.diarize,
                      clone_voice: draft.clone_voice,
                      clone_consent: draft.clone_consent,
                      num_speakers: draft.num_speakers,
                    });
                    await api.startJob(projectId, stage ?? undefined);
                    setSettingsOpen(false);
                  })
                }
                className="btn-primary"
              >
                {job === null ? t("Start dubbing") : t("Apply and re-render")}
              </button>
            )}
          </div>
        </section>
      )}

      {firstRun && lines.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[13px] font-medium text-muted hover:text-ink">{t("Lines so far ({n})", { n: lines.length })}</summary>
          <div className="panel mt-3 flex max-h-[60vh] flex-col !p-2.5">{dialogue(true)}</div>
        </details>
      )}

      {!firstRun && (
        <div className={lines.length > 0 ? "duo-edit" : undefined}>
          <div className="flex min-w-0 flex-col gap-3">
            {project.has_input || done ? (
              <Player
                src={version === "dub" ? `${api.fileUrl(projectId, "video", true)}&t=${stamp}` : api.sourceUrl(projectId)}
                version={version}
                onVersion={done ? setView : undefined}
                video={video}
                setVideo={setVideo}
                clock={clock}
                duration={project.duration}
                segments={lines}
              />
            ) : (
              <div className="grid h-40 place-items-center rounded-[18px] bg-raise px-6 text-center text-sm text-muted" role="status">
                {t("The video was not downloaded. Use Retry above to try again.")}
              </div>
            )}
            {lines.length > 0 && (
              <section className="panel flex flex-1 flex-col justify-center !px-3.5 !pt-3 !pb-3.5">
                <Timeline
                  projectId={projectId}
                  segments={lines}
                  duration={project.duration}
                  editable={editable}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  currentTime={clock.time}
                  playing={clock.playing}
                  onSeek={seek}
                  onTimingChange={async (id, start, end) => {
                    await api.patchSegment(projectId, id, { start, end });
                    setSegments(await api.segments(projectId));
                  }}
                  renderVersion={stamp}
                />
              </section>
            )}
          </div>
          {lines.length > 0 && (
            <section className="lines min-w-0" aria-label={t("Dialogue")}>
              <div className="panel flex max-h-[75vh] flex-col !p-2.5 @min-[860px]/page:max-h-none">{dialogue(false)}</div>
            </section>
          )}
        </div>
      )}
      {done && !active && (
        <p className="hint">
          {t("The dub is the first audio track.")} {project.keep_original_track ? t("The original is the second track (switch tracks in a desktop player such as VLC).") : t("The original audio track was not kept.")}
        </p>
      )}
    </div>
  );
}
