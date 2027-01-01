import { ArrowRight, Play, Square } from "lucide-react";
import { useRef, useState } from "react";
import type { Health, Options, OriginalAudio } from "../api";
import { api } from "../api";
import { useT } from "../i18n";
import { isCloud, useAccounts, usedBefore } from "../lib/accounts";
import { ORIGINAL_AUDIO_LABELS } from "../lib/format";
import { shape } from "../lib/wave";
import { CloudModelOptions, EffortSelect } from "./CloudModels";
import { InstallNotice } from "./InstallNotice";
import { Dot } from "./Wave";

/** Plays a short Slovak sample of the chosen voice, so the voice can be picked by ear. */
function useVoiceSample(voice: string) {
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [error, setError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  async function play() {
    if (state === "playing") {
      audio.current?.pause();
      setState("idle");
      return;
    }
    setError(null);
    setState("loading");
    try {
      const res = await fetch(api.voiceSampleUrl(voice));
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(body.detail ?? res.statusText);
      }
      const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: "audio/wav" }));
      const el = new Audio(url);
      audio.current = el;
      el.onended = () => {
        setState("idle");
        URL.revokeObjectURL(url);
      };
      await el.play();
      setState("playing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("idle");
    }
  }
  return { state, error, play };
}

export interface Settings {
  source_lang: string;
  voice: string;
  llm_model: string;
  asr_id: string;
  original_audio: OriginalAudio;
  keep_original_track: boolean;
  diarize: boolean;
  clone_voice: boolean;
  clone_consent: boolean;
  num_speakers: number | null;
}

export const knows = (c: { source_langs: string[] | null }, lang: string) =>
  c.source_langs === null || (lang !== "auto" && c.source_langs.includes(lang));

/** From which language into Slovak. Only for a new dub: the language of an existing one is fixed. */
export function LanguagePair({ options, value, onChange, disabled }: { options: Options; value: Settings; onChange: (next: Settings) => void; disabled?: boolean }) {
  const t = useT();
  const choose = (lang: string) => {
    const current = (options.asr_choices ?? []).find((c) => c.id === value.asr_id);
    // a recognition model that does not know the new language is swapped for the default one
    const asr = current && !knows(current, lang) ? options.default_asr : value.asr_id;
    onChange({ ...value, source_lang: lang, asr_id: asr });
  };
  return (
    <div className="flex items-center gap-2.5">
      <label className="pill h-9 bg-orig-soft font-semibold text-orig-ink">
        <Dot color="var(--orig)" />
        <select
          aria-label={t("Spoken language in the video")}
          className="cursor-pointer bg-transparent outline-offset-6"
          value={value.source_lang}
          disabled={disabled}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(options.source_languages).map(([code, name]) => (
            <option key={code} value={code}>
              {t(name)}
            </option>
          ))}
        </select>
      </label>
      <ArrowRight className="size-[18px] text-muted" strokeWidth={1.75} aria-hidden />
      <span className="pill h-9 bg-dub-soft font-semibold text-dub-ink">
        <Dot color="var(--dub)" />
        {t("Slovak")}
      </span>
    </div>
  );
}

interface Props {
  options: Options;
  health: Health | null;
  value: Settings;
  onChange: (next: Settings) => void;
  disabled?: boolean;
  /** Called after the optional packages were installed from inside the app. */
  onPackagesInstalled?: () => void;
}

/** What is heard: the original speech, the music, the dub (heights in px). */
const LEVELS: Record<OriginalAudio, [number, number, number]> = { background: [3, 22, 28], duck: [10, 10, 28], mute: [3, 3, 28] };

export function OptionFields({ options, health, value, onChange, disabled, onPackagesInstalled }: Props) {
  const t = useT();
  const sample = useVoiceSample(value.voice);
  const cloud = isCloud(value.llm_model);
  // asked only when somebody has already wanted them: asking starts the two programs
  const accounts = useAccounts(options.cloud_accounts === true && (cloud || usedBefore()));
  const translatorAccount = cloud ? accounts?.accounts.find((a) => a.signed_in && value.llm_model.startsWith(`@${a.key}/`)) : undefined;
  const [effortProblem, setEffortProblem] = useState<string | null>(null);
  const signedIn = accounts?.accounts.some((a) => a.signed_in) ?? false;
  const packagesInstalled = onPackagesInstalled ?? (() => undefined);
  const pytorchIntro = (size: string) => t("This needs an extra download of about {size} (PyTorch).", { size });
  const set = <K extends keyof Settings>(key: K, v: Settings[K]) => onChange({ ...value, [key]: v });
  const asrChoices = options.asr_choices ?? [];
  const asrShown = asrChoices.some((c) => c.id === value.asr_id)
    ? asrChoices
    : [...asrChoices, { id: value.asr_id, title: value.asr_id, status: "available" as const, summary: "", tag: null, source_langs: null, installed: false }];
  const known = new Map((options.translation_choices ?? []).map((c) => [c.tag ?? c.id, c]));
  const installedInOllama = new Set(health?.ollama.models ?? []);
  const llmChoices = Array.from(new Set([...(cloud ? [] : [value.llm_model]), ...known.keys(), ...installedInOllama]));
  const llmLabel = (m: string) => {
    const c = known.get(m);
    // either answer is enough: the model list (options) and Ollama's own list (health) are loaded separately
    const ready = c?.installed === true || installedInOllama.has(m) || installedInOllama.has(`${m}:latest`);
    const status = c && c.status !== "available" && c.status !== "custom" ? ` [${t(c.status.replace("_", " "))}]` : "";
    return `${c ? c.title : m}${status}${health && !ready ? ` (${t("not downloaded")})` : ""}`;
  };
  return (
    <fieldset disabled={disabled} className="duo min-w-0">
      <section className="panel flex flex-col gap-3.5">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2.5">
          <h2 className="head">{t("Slovak voice")}</h2>
          <button type="button" onClick={() => void sample.play()} disabled={sample.state === "loading"} className="mini">
            {sample.state === "playing" ? <Square className="size-3 fill-dub text-dub" aria-hidden /> : <Play className="size-3 fill-dub text-dub" aria-hidden />}
            {sample.state === "loading" ? t("Preparing…") : sample.state === "playing" ? t("Stop") : t("Listen to {voice}", { voice: value.voice })}
          </button>
        </div>
        {sample.error && (
          <p className="hint !text-bad" role="alert">
            {sample.error}
          </p>
        )}
        <div role="radiogroup" aria-label={t("Slovak voice")} className="grid grid-cols-5 gap-2">
          {options.voices.map((v, i) => (
            <label key={v} className="choice voice">
              <input type="radio" name="voice" value={v} className="peer" checked={value.voice === v} onChange={() => set("voice", v)} />
              <span className="flex h-[22px] items-center gap-0.5" aria-hidden="true">
                {shape(21, i * 7 + 5)
                  .filter((_, k) => k % 3 === 0)
                  .map((h, k) => (
                    <i key={k} className="w-[3px] rounded-[2px] bg-current opacity-85" style={{ height: Math.round(5 + h * 17) }} />
                  ))}
              </span>
              <span className="text-center leading-tight">
                {v}
                <span className="block text-[11px] font-normal text-muted">{v.startsWith("F") ? t("female") : t("male")}</span>
              </span>
            </label>
          ))}
        </div>

        <div>
          <label className="switch">
            <span className="flex-1">
              {t("Sound like the original speaker")}
              <span className="hint block font-normal">{t("Only if you may imitate that voice")}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="sw"
              checked={value.clone_voice}
              disabled={!options.separation_available && !value.clone_voice}
              onChange={(e) => onChange({ ...value, clone_voice: e.target.checked, clone_consent: e.target.checked })}
            />
          </label>
          {value.clone_voice && (
            <div className="space-y-1.5 pb-1">
              <label className="flex items-start gap-2.5 text-[13px] leading-[1.45]">
                <input type="checkbox" className="box" checked={value.clone_consent} onChange={(e) => set("clone_consent", e.target.checked)} />
                <span>{t("I have the right to imitate the voices in this video (they are my own, or I have the speakers' permission).")}</span>
              </label>
              <p className="hint">
                {t("Runs locally on your GPU. It shifts the timbre of the generated voice towards the speaker; it is not a perfect copy. The finished file is marked as AI-generated.")}
              </p>
            </div>
          )}
          {!options.separation_available && <InstallNotice ids={["packages", "cloning"]} intro={pytorchIntro} onInstalled={packagesInstalled} />}
        </div>

        <div>
          <label className="switch">
            <span className="flex-1">
              {t("Tell the speakers apart")}
              <span className="hint block font-normal">{t("Everyone gets a voice of their own")}</span>
            </span>
            <input type="checkbox" role="switch" className="sw" checked={value.diarize} onChange={(e) => set("diarize", e.target.checked)} />
          </label>
          {value.diarize && (
            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-3 text-[13px]">
                {t("Number of speakers (leave empty to detect)")}
                <input
                  type="number"
                  min={1}
                  max={10}
                  className="field field-sm !w-20"
                  value={value.num_speakers ?? ""}
                  onChange={(e) => set("num_speakers", e.target.value === "" ? null : Number(e.target.value))}
                />
              </label>
              <p className="hint">{t("The exact number works much better than a guess. The first use downloads about 46 MB.")}</p>
            </div>
          )}
        </div>
      </section>

      <section className="panel flex flex-col gap-2.5">
        <h2 className="head flex min-h-9 items-center">{t("Original sound")}</h2>
        <div role="radiogroup" aria-label={t("Original sound")} className="flex flex-col gap-2.5">
          {(Object.keys(ORIGINAL_AUDIO_LABELS) as OriginalAudio[]).map((k) => (
            <label key={k} className="choice">
              <input
                type="radio"
                name="original_audio"
                checked={value.original_audio === k}
                disabled={k === "background" && !options.separation_available && value.original_audio !== k}
                onChange={() => set("original_audio", k)}
              />
              <span className="flex h-7 flex-none items-end gap-1" aria-hidden="true">
                {["var(--orig)", "var(--muted)", "var(--dub)"].map((c, i) => (
                  <i key={c} className="w-1.5 rounded-[3px]" style={{ height: LEVELS[k][i], background: c }} />
                ))}
              </span>
              <span className="min-w-0">
                <span className="block font-medium">{t(ORIGINAL_AUDIO_LABELS[k].name)}</span>
                <span className="hint block">{t(ORIGINAL_AUDIO_LABELS[k].hint)}</span>
              </span>
            </label>
          ))}
        </div>
        {!options.separation_available && <InstallNotice ids={["packages", "separation"]} intro={pytorchIntro} onInstalled={packagesInstalled} />}
        {value.original_audio === "background" && options.separation_available && (
          <p className="hint">
            {t("Uses the GPU for about half the video length and downloads an 80 MB model on first use. Singing and speech mixed into music may not separate cleanly.")}
          </p>
        )}

        <label className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 font-medium">
          {t("Translated by")}
          <select className="field !w-auto min-w-0 flex-[0_1_290px] font-normal" value={value.llm_model} onChange={(e) => set("llm_model", e.target.value)}>
            <optgroup label={t("On this computer (Ollama)")}>
              {llmChoices.map((m) => (
                <option key={m} value={m}>
                  {llmLabel(m)}
                </option>
              ))}
            </optgroup>
            <CloudModelOptions accounts={accounts} value={value.llm_model} />
          </select>
        </label>
        {translatorAccount && (
          <label className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 font-medium">
            {t("Thinking")}
            <EffortSelect account={translatorAccount} model={value.llm_model} labelled className="field !w-auto min-w-0 flex-[0_1_290px] font-normal" onProblem={setEffortProblem} />
            {translatorAccount.effort !== "medium" && translatorAccount.effort !== "low" && (
              <span className="hint basis-full font-normal">{t("Higher levels take longer and use more of your plan. Medium is enough for most videos.")}</span>
            )}
          </label>
        )}
        {effortProblem && (
          <p className="hint !text-bad" role="alert">
            {effortProblem}
          </p>
        )}
        {options.cloud_accounts && !cloud && !signedIn && (accounts !== null || !usedBefore()) && (
          <p className="hint">{t("Your Claude or ChatGPT subscription can translate too: sign in on the AI models page.")}</p>
        )}

        <details className="mt-1" open={value.asr_id !== options.default_asr || undefined}>
          <summary className="cursor-pointer text-[13px] font-medium text-muted hover:text-ink">{t("More options")}</summary>
          <div className="mt-3 space-y-3">
            <label className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 font-medium">
              {t("Speech recognised by")}
              <select className="field !w-auto min-w-0 flex-[0_1_290px] font-normal" value={value.asr_id} onChange={(e) => set("asr_id", e.target.value)}>
                {asrShown.map((c) => (
                  <option key={c.id} value={c.id} disabled={!knows(c, value.source_lang)}>
                    {c.title}
                    {c.status === "experimental" ? ` [${t("advanced")}]` : ""}
                    {knows(c, value.source_lang) ? (c.installed ? "" : ` (${t("not downloaded")})`) : ` (${t("does not know this language")})`}
                  </option>
                ))}
              </select>
            </label>
            <label className="switch">
              <span className="flex-1">
                {t("Keep the original as a second track")}
                <span className="hint block font-normal">{t("Can be switched on in a player such as VLC")}</span>
              </span>
              <input type="checkbox" role="switch" className="sw" checked={value.keep_original_track} onChange={(e) => set("keep_original_track", e.target.checked)} />
            </label>
          </div>
        </details>
      </section>
    </fieldset>
  );
}
