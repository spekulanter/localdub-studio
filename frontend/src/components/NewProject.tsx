import { FolderOpen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type Health, type Options, type Project, type YoutubeChoice } from "../api";
import { useT } from "../i18n";
import { isCloud, useAccounts } from "../lib/accounts";
import { blend, shape } from "../lib/wave";
import { CloudNote } from "./CloudModels";
import { knows, LanguagePair, OptionFields, type Settings } from "./OptionFields";
import { Wave } from "./Wave";
import { YoutubeSource } from "./YoutubeSource";

interface Props {
  options: Options;
  health: Health | null;
  onCreated: (p: Project) => void;
  /** Required AI models are not downloaded yet. */
  modelsMissing?: boolean;
  /** The same when Claude or ChatGPT translates: then Ollama and its model are not needed. */
  modelsMissingForCloud?: boolean;
  /** Optional packages were installed: reload what the server can do. */
  onOptionsChanged?: () => void;
  /** Ollama was started: ask the server again. */
  onHealthChanged?: () => void;
  /** Videos dropped somewhere in the window. */
  dropped?: File[] | null;
}

/** Translation needs Ollama, and it is installed but does not run. */
function StartOllama({ onStarted }: { onStarted?: () => void }) {
  const t = useT();
  const [starting, setStarting] = useState(false);
  return (
    <div className="alert alert-warn flex flex-wrap items-center justify-between gap-3" role="status">
      <span>{t("Ollama is not running. Translation will fail until you start it.")}</span>
      <button
        type="button"
        className="btn-secondary btn-sm"
        disabled={starting}
        onClick={() => {
          setStarting(true);
          api.startOllama().catch(() => undefined).finally(() => {
            setStarting(false);
            onStarted?.();
          });
        }}
      >
        {starting ? t("starting…") : t("Start Ollama")}
      </button>
    </div>
  );
}

function UploadLimit({ options, onChanged }: { options: Options; onChanged?: () => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [gb, setGb] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const show = (mb: number) => `${Math.round((mb / 1024) * 10) / 10} GB`;
  const save = (mb: number | null) => {
    setProblem(null);
    api
      .setUploadLimit(mb)
      .then(() => {
        setEditing(false);
        onChanged?.();
      })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };
  return (
    <>
      {t("Largest file: {size}.", { size: show(options.max_upload_mb) })}{" "}
      {!editing && (
        <button type="button" className="link" onClick={() => { setGb(String(Math.round((options.max_upload_mb / 1024) * 10) / 10)); setEditing(true); }}>
          {t("Change")}
        </button>
      )}
      {editing && (
        <span className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            {t("Limit in GB")}
            <input className="field field-sm !w-24" type="number" min={0.1} step={0.5} value={gb} onChange={(e) => setGb(e.target.value)} />
          </label>
          <button type="button" className="mini" disabled={!(Number(gb) > 0)} onClick={() => save(Math.round(Number(gb) * 1024))}>
            {t("Save")}
          </button>
          <button type="button" className="mini" onClick={() => save(null)}>
            {t("Back to default")} ({show(options.default_max_upload_mb)})
          </button>
          <button type="button" className="mini" onClick={() => setEditing(false)}>
            {t("Cancel")}
          </button>
          <span className="basis-full">{t("The video is copied into the app's data folder first; free space there: {size}.", { size: show(options.free_disk_mb) })}</span>
        </span>
      )}
      {problem && <span className="block text-bad">{problem}</span>}
    </>
  );
}

const HERO = shape(96, 11);
const ACCEPT = ".mp4,.m4v,.mov,.mkv,video/mp4";
const SAVED = "localdub.newdub";
/** What is remembered between visits. The statement about the right to imitate voices is ticked from the start and stays as the user left it. */
type Remembered = Pick<Settings, "source_lang" | "voice" | "llm_model" | "asr_id" | "original_audio" | "keep_original_track" | "diarize" | "clone_voice" | "clone_consent" | "num_speakers"> & {
  /** Written since the language is detected by default. Before, the form stored English for everybody who opened it. */
  detects?: boolean;
};

function loadRemembered(): Partial<Remembered> {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED) ?? "{}") as unknown;
    return raw !== null && typeof raw === "object" ? (raw as Partial<Remembered>) : {};
  } catch {
    return {};
  }
}

/** Defaults for a first-time user (a male voice; speech removal when its packages are there), then what the user chose last time. */
export function initialSettings(options: Options, saved: Partial<Remembered> = loadRemembered()): Settings {
  const voice = saved.voice && options.voices.includes(saved.voice) ? saved.voice : options.voices.includes("M1") ? "M1" : options.default_voice;
  const asrKnown = (options.asr_choices ?? []).find((c) => c.id === saved.asr_id);
  const asr = asrKnown ?? (options.asr_choices ?? []).find((c) => c.id === options.default_asr);
  const chosen = saved.source_lang === "en" && saved.detects !== true ? undefined : saved.source_lang;
  // Detected by default, unless the recognition model in use must be told the language.
  const usual = "auto" in options.source_languages && (!asr || knows(asr, "auto")) ? "auto" : "en";
  const lang = chosen && chosen in options.source_languages ? chosen : usual;
  const asr_id = asrKnown && knows(asrKnown, lang) ? asrKnown.id : options.default_asr;
  const audio = saved.original_audio;
  return {
    source_lang: lang,
    voice,
    llm_model: typeof saved.llm_model === "string" && saved.llm_model && (options.cloud_accounts || !isCloud(saved.llm_model)) ? saved.llm_model : options.default_llm,
    asr_id,
    original_audio: audio === "background" || audio === "duck" || audio === "mute" ? audio : options.separation_available ? "background" : "duck",
    keep_original_track: saved.keep_original_track === true, // off unless the user switched it on
    diarize: saved.diarize !== false, // on unless the user switched it off
    // on when it can work (its packages are there)
    clone_voice: options.separation_available && saved.clone_voice !== false,
    // ticked from the start (the product owner's choice); stays off if the user unticked it
    clone_consent: options.separation_available && saved.clone_voice !== false && saved.clone_consent !== false,
    num_speakers: typeof saved.num_speakers === "number" ? saved.num_speakers : null,
  };
}

export function NewProject({ options, health, onCreated, modelsMissing = false, modelsMissingForCloud = modelsMissing, onOptionsChanged, onHealthChanged, dropped = null }: Props) {
  const t = useT();
  const [youtube, setYoutube] = useState<YoutubeChoice[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(() => initialSettings(options));
  useEffect(() => {
    const { source_lang, voice, llm_model, asr_id, original_audio, keep_original_track, diarize, clone_voice, clone_consent, num_speakers } = settings;
    try {
      localStorage.setItem(SAVED, JSON.stringify({ detects: true, source_lang, voice, llm_model, asr_id, original_audio, keep_original_track, diarize, clone_voice, clone_consent, num_speakers }));
    } catch {
      /* private window or blocked storage: the form still works, it just forgets */
    }
  }, [settings]);
  // A model chosen on the AI models page "for new dubs" is meant for this form too, whatever it remembered.
  const lastDefault = useRef(options.default_llm);
  useEffect(() => {
    if (lastDefault.current === options.default_llm) return;
    lastDefault.current = options.default_llm;
    setSettings((s) => ({ ...s, llm_model: options.default_llm }));
  }, [options.default_llm]);
  // Switched off in the settings while this form was open: back to the model new dubs start with.
  useEffect(() => {
    if (!options.cloud_accounts) setSettings((s) => (isCloud(s.llm_model) ? { ...s, llm_model: options.default_llm } : s));
  }, [options.cloud_accounts, options.default_llm]);
  const cloud = isCloud(settings.llm_model);
  const accounts = useAccounts(options.cloud_accounts === true && cloud);
  const blocked = cloud ? modelsMissingForCloud : modelsMissing;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (dropped !== null && !busy) setFiles(dropped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped]);
  // Chosen files win: the field for a link is put aside until they are taken away again.
  const source = files.length > 0 ? "file" : "youtube";

  const limit = options.max_upload_mb * 1024 * 1024;
  const tooBig = files.filter((f) => f.size > limit);

  async function submitYoutube() {
    if (youtube.length === 0) return;
    setBusy(true);
    setError(null);
    const failures: string[] = [];
    let first: Project | null = null;
    for (const [i, choice] of youtube.entries()) {
      setProgress(youtube.length > 1 ? t("Adding {i} of {n}: {name}", { i: i + 1, n: youtube.length, name: choice.info.title }) : null);
      try {
        const created = await api.createFromYoutube({
          url: choice.url,
          quality: choice.quality,
          cookies_browser: choice.cookies_browser,
          source_lang: settings.source_lang,
          voice: settings.voice,
          llm_model: settings.llm_model,
          asr_id: settings.asr_id,
          original_audio: settings.original_audio,
          keep_original_track: settings.keep_original_track,
          diarize: settings.diarize,
          num_speakers: settings.diarize ? settings.num_speakers : null,
          clone_voice: settings.clone_voice,
          clone_consent: settings.clone_consent,
        });
        first ??= created;
      } catch (err) {
        failures.push(`${choice.info.title}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setProgress(null);
    if (first) {
      if (failures.length > 0) window.alert(`${t("Some links were not added:")}\n${failures.join("\n")}`);
      onCreated(first);
    } else {
      setError(failures.join("\n"));
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (source === "youtube") return submitYoutube();
    if (files.length === 0 || tooBig.length > 0) return;
    setBusy(true);
    setError(null);
    const failures: string[] = [];
    let first: Project | null = null;
    for (const [i, file] of files.entries()) {
      setProgress(files.length > 1 ? t("Uploading {i} of {n}: {name}", { i: i + 1, n: files.length, name: file.name }) : null);
      const form = new FormData();
      form.set("file", file);
      form.set("source_lang", settings.source_lang);
      form.set("voice", settings.voice);
      form.set("llm_model", settings.llm_model);
      form.set("asr_id", settings.asr_id);
      form.set("original_audio", settings.original_audio);
      form.set("keep_original_track", String(settings.keep_original_track));
      form.set("diarize", String(settings.diarize));
      form.set("clone_voice", String(settings.clone_voice));
      form.set("clone_consent", String(settings.clone_consent));
      if (settings.diarize && settings.num_speakers) form.set("num_speakers", String(settings.num_speakers));
      try {
        const created = await api.createProject(form);
        first ??= created;
      } catch (err) {
        failures.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setProgress(null);
    if (first) {
      if (failures.length > 0) window.alert(`${t("Some files were not added:")}\n${failures.join("\n")}`);
      onCreated(first);
    } else {
      setError(failures.join("\n"));
      setBusy(false);
    }
  }

  const count = source === "file" ? files.length : youtube.length;
  const wrong = [
    blocked && t("Download the AI models first (see the notice above)."),
    settings.clone_voice && !settings.clone_consent && t("Confirm that you may imitate the original voice, or switch that option off."),
    settings.original_audio === "background" && !options.separation_available && t("Install the extra packages for speech removal above, or choose another option."),
  ].filter((x) => x !== false);
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="title">{t("New dub")}</h1>
        <LanguagePair options={options} value={settings} onChange={setSettings} disabled={busy} />
      </div>

      {!cloud && !blocked && health !== null && !health.ollama.reachable && health.ollama.installed !== false && <StartOllama onStarted={onHealthChanged} />}

      <section className="panel flex flex-col gap-5 !p-[26px] !pb-[22px]" aria-label={t("The video")}>
        <Wave bars={HERO} color={blend} className="h-28" />
        {files.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex min-h-11 min-w-0 flex-[1_1_280px] items-center rounded-xl bg-raise py-1 pr-1 pl-3.5">
              <div className="min-w-0 flex-1">
                {files.length === 1 ? (
                  <p className="flex gap-2">
                    <span className="truncate font-medium">{files[0]?.name}</span>
                    <span className="flex-none text-muted">{((files[0]?.size ?? 0) / 1e6).toFixed(1)} MB</span>
                  </p>
                ) : (
                  <>
                    <p className="font-medium">{t("{n} videos, dubbed one after another", { n: files.length })}</p>
                    <ul className="hint max-h-28 overflow-auto">
                      {files.map((f) => (
                        <li key={f.name + f.size} className="truncate">
                          {f.name}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
              <button
                type="button"
                className="tool"
                disabled={busy}
                aria-label={t("Take the files away")}
                title={t("Take the files away")}
                onClick={() => {
                  setFiles([]);
                  if (input.current) input.current.value = "";
                }}
              >
                <X className="size-[18px]" strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
              {t("Choose other files")}
            </button>
          </div>
        )}
        <div hidden={files.length > 0}>
          <YoutubeSource onChoice={setYoutube} disabled={busy}>
            <span className="hint self-center">{t("or")}</span>
            <button type="button" className="btn-secondary" onClick={() => input.current?.click()}>
              <FolderOpen className="size-[18px]" strokeWidth={1.75} aria-hidden /> {t("Choose a video")}
            </button>
          </YoutubeSource>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (list.length > 0) setFiles(list); // closing the dialog without a choice keeps the last one
          }}
          aria-label={t("Video file")}
        />
        {tooBig.length > 0 && (
          <p className="text-sm text-bad" role="alert">
            {t("{names} is larger than {mb} MB.", { names: tooBig.map((f) => f.name).join(", "), mb: options.max_upload_mb })}
          </p>
        )}
        <div className="hint -mt-2">
          {t("You can also drop videos anywhere in the window, several at once.")} <UploadLimit options={options} onChanged={onOptionsChanged} />
        </div>
      </section>

      <OptionFields options={options} health={health} value={settings} onChange={setSettings} disabled={busy} onPackagesInstalled={onOptionsChanged} />

      {error && (
        <p className="alert alert-bad" role="alert">
          {error}
        </p>
      )}
      {/* always in sight: the page is longer than a small window */}
      <div className="foot">
        <div className="max-w-[68ch] min-w-0 flex-[1_1_320px] space-y-1">
          {wrong.map((text) => (
            <p key={text} className="text-[13px] font-medium text-warn">
              {text}
            </p>
          ))}
          {cloud ? <CloudNote model={settings.llm_model} accounts={accounts} /> : <p className="hint">{t("Speech recognition, translation and the Slovak voice all run on this computer.")}</p>}
        </div>
        <button type="submit" disabled={wrong.length > 0 || count === 0 || tooBig.length > 0 || busy} className="btn-primary min-h-[50px] px-[26px] text-base">
          {busy ? (progress ?? (source === "file" ? t("Uploading…") : t("Starting…"))) : count > 1 ? t("Dub {n} videos", { n: count }) : t("Start dubbing")}
        </button>
      </div>
    </form>
  );
}
