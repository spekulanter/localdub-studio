import { Check, Play, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Options, type SegmentRow, type SegmentsResponse } from "../api";
import { useI18n, useT } from "../i18n";
import { isCloud, rememberUse, useAccounts } from "../lib/accounts";
import { formatTime } from "../lib/format";
import { CloudModelOptions } from "./CloudModels";

const FIT: Record<string, { label: string; color: string; hint: string }> = {
  ok: { label: "fits", color: "text-ok", hint: "Fits its time slot." },
  stretched: { label: "sped up", color: "text-dub-ink", hint: "Spoken slightly faster to fit." },
  shifted: { label: "shifted", color: "text-warn", hint: "Starts a little late so lines do not overlap." },
  overflow: { label: "too long", color: "text-bad", hint: "Too long for the slot even at top speed; shorten the text or widen the timing." },
};

const SUGGEST = "localdub.suggest";

/** Who suggests wording: the model that translated this dub, else the one chosen here before, else nobody. */
function firstAdviser(llmModel: string): string {
  if (isCloud(llmModel)) return llmModel;
  try {
    return localStorage.getItem(SUGGEST) ?? "";
  } catch {
    return "";
  }
}

interface Props {
  projectId: number;
  data: SegmentsResponse | null;
  options: Options;
  /** The model this dub was translated with. */
  llmModel?: string;
  /** Editing is only possible when no job runs and translation exists. */
  editable: boolean;
  /** The line highlighted in the timeline (and the other way round). */
  selectedId?: number | null;
  onSelect?: (id: number) => void;
  /** Where the video plays right now; null while it stands still. */
  playingAt?: number | null;
  renderVersion: number;
  onChange: () => void;
  onRerender: () => void;
  busy: boolean;
}

/** Plays one clip at a time across all rows. */
function useSinglePlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const blob = useRef<string | null>(null); // object URL of the last "Try this text" clip
  useEffect(
    () => () => {
      audio.current?.pause(); // leaving the page must not leave a voice talking
      if (blob.current) URL.revokeObjectURL(blob.current);
    },
    [],
  );
  return (url: string) => {
    audio.current?.pause();
    if (blob.current && blob.current !== url) URL.revokeObjectURL(blob.current);
    blob.current = url.startsWith("blob:") ? url : null;
    audio.current = new Audio(url);
    void audio.current.play();
  };
}

export function DialogueEditor({ projectId, data, options, llmModel = "", editable, selectedId = null, onSelect, playingAt = null, renderVersion, onChange, onRerender, busy }: Props) {
  const t = useT();
  const play = useSinglePlayer();
  const speakers = useMemo(() => Array.from(new Set(data?.segments.map((s) => s.speaker_id) ?? [])), [data]);
  const [error, setError] = useState<string | null>(null);
  const offered = options.cloud_accounts === true;
  const [chosenAdviser, setAdviserState] = useState(() => firstAdviser(llmModel));
  const adviser = offered ? chosenAdviser : ""; // the switch in the settings may change while this is open
  const [choosing, setChoosing] = useState(false);
  const accounts = useAccounts(offered && editable && (adviser !== "" || choosing));
  const setAdviser = (model: string) => {
    setAdviserState(model);
    try {
      localStorage.setItem(SUGGEST, model);
    } catch {
      /* only until this page is closed then */
    }
  };

  const [firstId, setFirstId] = useState<number | null>(null); // the opened line when nobody else keeps the selection
  if (!data || data.segments.length === 0) {
    return <p className="hint p-2.5">{t("Dialogue appears here once speech has been recognised.")}</p>;
  }
  const tight = data.segments.filter((s) => s.fit_status === "overflow" || s.fit_status === "shifted").length;
  const edited = data.segments.filter((s) => s.edited).length;
  const openId = selectedId ?? firstId ?? data.segments[0]?.id;
  const signedIn = accounts?.accounts.some((a) => a.signed_in) ?? false;

  return (
    <>
      <div className="space-y-2 px-2.5 pt-1 pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="hint">
            {t("{n} lines", { n: data.segments.length })}
            {tight > 0 && ` · ${t("{n} where timing is tight", { n: tight })}`}
            {edited > 0 && ` · ${t("{n} edited by you", { n: edited })}`}
          </p>
          {editable && data.edits_pending && (
            <button type="button" onClick={onRerender} disabled={busy} className="btn-primary btn-sm">
              {t("Re-render changed lines")}
            </button>
          )}
        </div>
        {!editable && data.stage !== null && <p className="hint">{t("Editing unlocks when the translation has finished and no job is running.")}</p>}
        {(data.edits_set_aside?.length ?? 0) > 0 && (
          <p className="alert alert-warn" role="status">
            {t("The file with your changes was damaged and could not be read. It was kept as {files} in the folder of this dub, and the changes start again from the translation.", { files: (data.edits_set_aside ?? []).join(", ") })}
          </p>
        )}
        {error && (
          <p className="alert alert-bad" role="alert">
            {error}
          </p>
        )}
        {offered && editable && (
          <div className="text-[13px]">
            {adviser === "" && !choosing ? (
              <button
                type="button"
                className="link inline-flex items-center gap-1.5"
                onClick={() => {
                  setChoosing(true);
                  rememberUse();
                }}
              >
                <Sparkles className="size-4 text-dub" strokeWidth={1.75} aria-hidden /> {t("Let Claude or ChatGPT suggest wording…")}
              </button>
            ) : (
              <label className="flex flex-wrap items-center gap-2">
                <Sparkles className="size-4 text-dub" strokeWidth={1.75} aria-hidden />
                {t("Wording suggestions from")}
                <select className="field field-sm !w-auto" value={adviser} onChange={(e) => setAdviser(e.target.value)}>
                  <option value="">{accounts === null ? t("Checking…") : t("nobody")}</option>
                  <CloudModelOptions accounts={accounts} value={adviser} />
                </select>
              </label>
            )}
            {accounts !== null && (choosing || (adviser !== "" && (!signedIn || !isCloud(llmModel)))) && (
              <p className="hint mt-1.5">
                {signedIn
                  ? t("Each suggestion sends the line and the lines around it to Anthropic or OpenAI. Nothing is changed until you save.")
                  : t("Your Claude or ChatGPT subscription can translate too: sign in on the AI models page.")}
              </p>
            )}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {speakers.length > 1 && editable && (
          <fieldset className="mx-2.5 mb-2.5 rounded-xl border border-line px-3 pt-1 pb-3">
            <legend className="px-1 text-[13px] font-medium">{t("Voice per speaker")}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {speakers.map((sp) => (
                <label key={sp} className="flex items-center gap-2 text-[13px]">
                  {sp}
                  <select
                    className="field field-sm !w-auto"
                    value={data.speaker_voices[sp] ?? ""}
                    onChange={(e) => {
                      const next = { ...data.speaker_voices };
                      if (e.target.value) next[sp] = e.target.value;
                      else delete next[sp];
                      api.setSpeakerVoices(projectId, next).then(onChange).catch((err: unknown) => setError(String(err)));
                    }}
                  >
                    <option value="">
                      {t("auto")} ({data.speaker_defaults[sp] ?? t("project voice")})
                    </option>
                    {options.voices.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <ul className="space-y-0.5">
          {data.segments.map((s) => (
            <Row
              key={`${s.id}-${s.translated_text}-${s.voice_id}-${s.start}-${s.end}`}
              seg={s}
              projectId={projectId}
              options={options}
              adviser={adviser}
              editable={editable}
              renderVersion={renderVersion}
              play={play}
              onChange={onChange}
              onError={setError}
              multiSpeaker={speakers.length > 1}
              open={s.id === openId}
              selected={s.id === selectedId}
              playing={playingAt !== null && playingAt >= s.start && playingAt < s.end}
              onSelect={(id) => {
                setFirstId(id);
                onSelect?.(id);
              }}
            />
          ))}
        </ul>
      </div>
    </>
  );
}

interface RowProps {
  seg: SegmentRow;
  projectId: number;
  options: Options;
  /** The model that suggests wording; "" = nobody. */
  adviser: string;
  editable: boolean;
  renderVersion: number;
  play: (url: string) => void;
  onChange: () => void;
  onError: (msg: string | null) => void;
  multiSpeaker: boolean;
  /** Shown with its text field; the others are one quiet line each. */
  open: boolean;
  selected: boolean;
  /** The video speaks this line right now. */
  playing: boolean;
  onSelect: (id: number) => void;
}

/** One line of the dialogue. It keeps what was typed also while another line is open. */
function Row({ seg, projectId, options, adviser, editable, renderVersion, play, onChange, onError, multiSpeaker, open, selected, playing, onSelect }: RowProps) {
  const { t, lang } = useI18n();
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const list = item.current?.parentElement;
    // follow the video, but never pull the list away from under somebody who is typing in it
    if (selected || (playing && !list?.contains(document.activeElement))) item.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selected, playing]);
  const [text, setText] = useState(seg.translated_text);
  const [voice, setVoice] = useState(seg.voice_id ?? "");
  const [start, setStart] = useState(String(seg.start));
  const [end, setEnd] = useState(String(seg.end));
  const [hint, setHint] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [showTiming, setShowTiming] = useState(false);
  const [ideas, setIdeas] = useState<string[] | "asking" | null>(null);

  const dirty = text !== seg.translated_text || voice !== (seg.voice_id ?? "") || Number(start) !== seg.start || Number(end) !== seg.end;
  const fit = seg.fit_status ? FIT[seg.fit_status] : undefined;

  async function run(fn: () => Promise<void>) {
    setWorking(true);
    onError(null);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  }

  const save = () =>
    run(async () => {
      await api.patchSegment(projectId, seg.id, {
        translated_text: text,
        voice_id: voice || null,
        start: Number(start),
        end: Number(end),
      });
      onChange();
    });

  // not through run(): the line stays editable while the model thinks
  const suggest = (kind: "better" | "shorter") => {
    setIdeas("asking");
    onError(null);
    api
      .suggest(projectId, seg.id, { model: adviser, text, kind })
      .then((r) => setIdeas(r.options))
      .catch((e: unknown) => {
        setIdeas(null);
        onError(e instanceof Error ? e.message : String(e));
      });
  };

  const preview = () =>
    run(async () => {
      const p = await api.previewSegment(projectId, seg.id, { text, voice: voice || undefined });
      setHint(p.duration > p.window + 0.02 ? t("Too long: {a} s for a {b} s slot", { a: p.duration.toFixed(1), b: p.window.toFixed(1) }) : t("Fits: {a} s in {b} s", { a: p.duration.toFixed(1), b: p.window.toFixed(1) }));
      play(p.url);
    });

  const over = (seg.placed_start ?? seg.start) + (seg.audio_duration ?? 0) - seg.end;
  const fitText =
    seg.fit_status === "overflow" && over > 0.05
      ? t("{s} s longer than the original", { s: over.toLocaleString(lang, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) })
      : fit && t(fit.label);

  if (!open) {
    return (
      <li ref={item}>
        <button type="button" className="line" data-playing={playing} onClick={() => onSelect(seg.id)}>
          <span className="w-9 flex-none pt-0.5 font-mono text-[13px] text-muted tabular-nums">{formatTime(seg.start)}</span>
          <span className="min-w-0 flex-1">
            {text || <span className="text-orig-ink">{seg.source_text}</span>}
            {(multiSpeaker || dirty || seg.stale_edit) && (
              <span className="hint flex gap-2">
                {multiSpeaker && seg.speaker_id}
                {dirty && <span className="text-warn">{t("not saved yet")}</span>}
                {seg.stale_edit && <span className="text-warn">{t("your edit was ignored")}</span>}
              </span>
            )}
          </span>
          {seg.review_status === "approved" ? (
            <Check className="mt-1 size-4 flex-none text-ok" strokeWidth={2.5} aria-label={t("approved")} />
          ) : seg.fit_status === "ok" ? (
            <span className="mt-2 size-2 flex-none rounded-full bg-ok" title={t("Fits its time slot.")} />
          ) : (
            fit && (
              <span className={`flex-none pt-0.5 text-[13px] font-medium ${fit.color}`} title={t(fit.hint)}>
                {t(fit.label)}
              </span>
            )
          )}
        </button>
      </li>
    );
  }

  return (
    <li ref={item} className="line-open">
      <div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
        <span className="font-mono text-muted tabular-nums">
          {formatTime(seg.start)}–{formatTime(seg.end)}
        </span>
        {fit && (
          <span title={t(fit.hint)} className={`font-medium ${fit.color}`}>
            {fitText}
          </span>
        )}
        {multiSpeaker && <span className="text-muted">{seg.speaker_id}</span>}
        {seg.edited && <span className="chip chip-dub">{t("edited")}</span>}
        {seg.stale_edit && <span className="text-warn">{t("the recognised English changed; your edit was ignored")}</span>}
        {editable && (
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-muted">
            {t("approved")}
            <input
              type="checkbox"
              className="box"
              checked={seg.review_status === "approved"}
              onChange={(e) =>
                void run(async () => {
                  await api.patchSegment(projectId, seg.id, { review_status: e.target.checked ? "approved" : null });
                  onChange();
                })
              }
            />
          </label>
        )}
      </div>
      <p className="hint">{seg.source_text}</p>
      <textarea
        aria-label={t("Slovak text for line {n}", { n: seg.id })}
        className="field resize-none"
        rows={Math.max(2, Math.ceil(text.length / 48))}
        value={text}
        disabled={!editable || working}
        onChange={(e) => setText(e.target.value)}
      />
      {ideas === "asking" && (
        <p className="hint" role="status">
          {t("Thinking about other wording…")}
        </p>
      )}
      {Array.isArray(ideas) && (
        <div className="space-y-1.5">
          <ul aria-label={t("Suggestions for line {n}", { n: seg.id })} className="space-y-1.5">
            {ideas.map((idea) => (
              <li key={idea}>
                <button type="button" disabled={!editable || working} onClick={() => setText(idea)} aria-pressed={idea === text} className="choice !min-h-11 bg-panel text-[13px]">
                  <Sparkles className="size-4 flex-none text-dub" strokeWidth={1.75} aria-hidden />
                  <span>
                    {idea} <span className="text-muted">({t("{n} characters", { n: idea.length })})</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">
            {t("Click a version to put it in the line. It is kept only when you press Save.")}{" "}
            <button type="button" className="link" onClick={() => setIdeas(null)}>
              {t("Hide suggestions")}
            </button>
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void preview()} disabled={working || !text.trim()} className="mini">
          <Play className="size-3 fill-current" strokeWidth={0} aria-hidden /> {t("Try this text")}
        </button>
        {adviser !== "" && editable && (
          <>
            <button type="button" onClick={() => suggest("better")} disabled={working || ideas === "asking" || !text.trim()} className="mini" title={t("Ask for better wording")}>
              {t("Better")}
            </button>
            <button type="button" onClick={() => suggest("shorter")} disabled={working || ideas === "asking" || !text.trim()} className="mini" title={t("Ask for shorter wording")}>
              {t("Shorter")}
            </button>
          </>
        )}
        {seg.has_audio && !dirty && (
          <button type="button" onClick={() => play(api.segmentAudioUrl(projectId, seg.id, renderVersion))} className="mini">
            <Play className="size-3 fill-dub" strokeWidth={0} aria-hidden /> {t("As in the dub")}
          </button>
        )}
        <select aria-label={t("Voice for line {n}", { n: seg.id })} className="field field-sm !w-auto" value={voice} disabled={!editable || working} onChange={(e) => setVoice(e.target.value)}>
          <option value="">{seg.effective_voice ? t("default ({voice})", { voice: seg.effective_voice }) : t("default voice")}</option>
          {options.voices.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button type="button" onClick={() => setShowTiming((v) => !v)} className="mini" aria-expanded={showTiming}>
          {t("Timing")}
        </button>
      </div>
      {showTiming && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
          <label className="flex items-center gap-2">
            {t("Start (s)")} <input className="field field-sm !w-24" type="number" step="0.05" min="0" value={start} disabled={!editable} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            {t("End (s)")} <input className="field field-sm !w-24" type="number" step="0.05" min="0" value={end} disabled={!editable} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <span className="hint">{t("Moves when this line is spoken. Lines cannot overlap their neighbours.")}</span>
        </div>
      )}
      {hint && (
        <p className="hint" role="status">
          {hint}
        </p>
      )}
      {editable && (dirty || seg.edited) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {seg.edited && (
            <button
              type="button"
              disabled={working}
              onClick={() =>
                void run(async () => {
                  await api.revertSegment(projectId, seg.id);
                  onChange();
                })
              }
              className="mini"
            >
              {t("Revert")}
            </button>
          )}
          {dirty && (
            <button type="button" onClick={() => void save()} disabled={working} className="btn-primary btn-sm !min-h-9">
              {t("Save")}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
