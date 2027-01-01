import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type YoutubeChoice, type YoutubeInfo, type YoutubeStatus } from "../api";
import { useT } from "../i18n";
import { formatTime } from "../lib/format";
import { InstallNotice } from "./InstallNotice";

const QUALITY_LABELS: Record<string, string> = {
  auto: "Automatic (up to 1080p)",
  "720": "720p",
  "1080": "1080p",
  "1440": "1440p",
  "2160": "2160p (4K)",
};
const BROWSER_LABELS: Record<string, string> = {
  none: "Do not use cookies",
  edge: "Microsoft Edge",
  chrome: "Google Chrome",
  firefox: "Mozilla Firefox",
};
interface Props {
  /** The checked links and their options (only the ones that work); empty while there is nothing to download. */
  onChoice: (choices: YoutubeChoice[]) => void;
  disabled?: boolean;
  /** What stands next to the empty field: the other way to choose a video. */
  children?: ReactNode;
}

const MAX_LINKS = 50;
const linksIn = (text: string) => Array.from(new Set(text.split(/\s+/).filter(Boolean))).slice(0, MAX_LINKS);

interface Item {
  url: string;
  info?: YoutubeInfo;
  error?: string;
}

export function YoutubeSource({ onChoice, disabled, children }: Props) {
  const t = useT();
  const toolsIntro = (size: string) =>
    t("Importing from YouTube needs two small programs, yt-dlp and Deno (about {size}). They are downloaded from their official GitHub pages and checked against the publishers' SHA-256.", { size });
  const [status, setStatus] = useState<YoutubeStatus | null>(null);
  const [text, setText] = useState("");
  const [quality, setQuality] = useState("auto");
  const [cookies, setCookies] = useState("none");
  const [items, setItems] = useState<Item[]>([]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);

  // Asking starts yt-dlp, so nobody is asked before the field is used.
  const [wanted, setWanted] = useState(false);
  const loadStatus = () => {
    api.youtubeStatus().then(setStatus).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    if (wanted) loadStatus();
  }, [wanted]);

  // Every check gets a number; an answer that arrives after the links changed is ignored.
  const latest = useRef(0);

  const links = linksIn(text);
  // A pasted link is checked at once; if yt-dlp has not answered yet, as soon as it does.
  const [pasted, setPasted] = useState<string[] | null>(null);
  useEffect(() => {
    if (pasted === null || !status?.installed) return;
    setPasted(null);
    void check(pasted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasted, status]);

  const choices = (list: Item[], q = quality, c = cookies): YoutubeChoice[] =>
    list.flatMap((i) => (i.info ? [{ url: i.url, quality: q, cookies_browser: c, info: i.info }] : []));

  const reset = () => {
    latest.current++;
    setChecking(false);
    setItems([]);
    setError(null);
    onChoice([]);
  };

  async function check(wantedLinks = links) {
    if (wantedLinks.length === 0) return;
    const mine = ++latest.current;
    setChecking(true);
    setError(null);
    setItems([]);
    onChoice([]);
    const found: Item[] = [];
    try {
      for (const link of wantedLinks) {
        let item: Item;
        try {
          const info = await api.youtubeInfo(link, cookies);
          item = info.is_live ? { url: link, error: t("Live streams cannot be dubbed. Use a finished video.") } : { url: link, info };
        } catch (e) {
          item = { url: link, error: e instanceof Error ? e.message : String(e) };
        }
        if (mine !== latest.current) return; // the links were edited while YouTube was answering
        found.push(item);
        setItems([...found]);
      }
      onChoice(choices(found));
    } finally {
      if (mine === latest.current) setChecking(false);
    }
  }

  async function update() {
    setUpdating(true);
    setUpdateMessage(null);
    try {
      const r = await api.updateYtdlp();
      setUpdateMessage(r.message.split("\n").filter((l) => l.trim()).pop() ?? t("Updated."));
      loadStatus();
    } catch (e) {
      setUpdateMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setUpdating(false);
    }
  }

  const given = links.length > 0;
  const ready = status?.installed === true;
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-start gap-2.5">
        <textarea
          rows={Math.min(5, Math.max(1, text.split("\n").length))}
          placeholder={t("Paste a YouTube link")}
          value={text}
          onFocus={() => setWanted(true)}
          onChange={(e) => {
            const next = e.target.value;
            setWanted(true);
            setText(next);
            if (items.length > 0 || error || checking) reset();
            if ((e.nativeEvent as InputEvent).inputType === "insertFromPaste") setPasted(linksIn(next));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && ready) {
              e.preventDefault(); // Shift + Enter starts another line
              void check();
            }
          }}
          className="field min-w-0 flex-[1_1_280px] resize-none"
          aria-label={t("YouTube links (one per line)")}
        />
        {!given ? (
          children
        ) : (
          <button type="button" onClick={() => void check()} disabled={checking || !ready} className="btn-secondary">
            {checking ? t("Checking…") : links.length > 1 ? t("Check links") : t("Check link")}
          </button>
        )}
      </div>

      {given && !status && !error && <p className="hint">{t("Checking the YouTube tools…")}</p>}
      {given && status && !status.installed && (
        <div className="rounded-xl border border-line p-3.5">
          <h3 className="mb-1 font-medium">{t("One-time setup for YouTube links")}</h3>
          <InstallNotice ids={["youtube"]} intro={toolsIntro} onInstalled={loadStatus} />
        </div>
      )}
      {error && (
        <p className="alert alert-bad" role="alert">
          {error}
        </p>
      )}

      {items.length > 0 && (
        <ul className="grid gap-2.5 @min-[700px]/page:grid-cols-2">
          {items.map((it) =>
            it.info ? (
              <li key={it.url} className="flex min-w-0 gap-3 rounded-xl bg-raise p-2.5" data-testid="youtube-card">
                {it.info.thumbnail && (
                  <img src={it.info.thumbnail} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-16 w-28 flex-none rounded-lg object-cover" />
                )}
                <div className="min-w-0 self-center">
                  <p className="line-clamp-2 leading-snug font-medium">{it.info.title}</p>
                  <p className="hint truncate">{[it.info.uploader, it.info.duration ? formatTime(it.info.duration) : null].filter(Boolean).join(" · ")}</p>
                </div>
              </li>
            ) : (
              <li key={it.url} className="alert alert-bad min-w-0" role="alert">
                <span className="font-mono text-xs break-all">{it.url}</span>
                <br />
                {it.error}
              </li>
            ),
          )}
        </ul>
      )}

      {given && ready && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2.5 text-[13px] font-medium">
              {t("Video quality")}
              <select
                className="field field-sm !w-auto font-normal"
                value={quality}
                onChange={(e) => {
                  setQuality(e.target.value);
                  if (items.some((i) => i.info)) onChoice(choices(items, e.target.value));
                }}
              >
                {status.qualities.map((q) => (
                  <option key={q} value={q}>
                    {t(QUALITY_LABELS[q] ?? q)}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint min-w-0 flex-1">
              {links.length > 1 ? t("{n} links; they are dubbed one after another.", { n: links.length }) : t("Put several links on separate lines to dub them all in turn.")}{" "}
              {t("Only use videos you have the right to download and dub. Downloading can be against YouTube's terms of service.")}
            </p>
          </div>
          <details>
            <summary className="cursor-pointer text-[13px] font-medium text-muted hover:text-ink">{t("The link does not work?")}</summary>
            <div className="mt-2.5 space-y-2.5">
              <label className="flex flex-wrap items-center gap-2.5 text-[13px] font-medium">
                {t("Age-restricted or members-only video: use the sign-in from")}
                <select
                  className="field field-sm !w-auto font-normal"
                  aria-label={t("Use cookies from")}
                  value={cookies}
                  onChange={(e) => {
                    setCookies(e.target.value);
                    reset();
                  }}
                >
                  {status.browsers.map((b) => (
                    <option key={b} value={b}>
                      {t(BROWSER_LABELS[b] ?? b)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">{t("yt-dlp reads your own browser's sign-in on this computer. The cookies are not stored or sent anywhere else.")}</p>
              <p className="hint flex flex-wrap items-center gap-x-2">
                <span>yt-dlp {status.yt_dlp.version ?? "?"}</span>
                <button type="button" onClick={() => void update()} disabled={updating} className="link">
                  {updating ? t("Updating…") : t("Update yt-dlp")}
                </button>
                {updateMessage && <span role="status">{updateMessage}</span>}
                <span>{t("(if downloads suddenly stop working, updating usually fixes it)")}</span>
              </p>
            </div>
          </details>
        </>
      )}
    </fieldset>
  );
}
