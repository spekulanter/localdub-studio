import { Captions, Maximize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SegmentRow } from "../api";
import { useT } from "../i18n";
import { formatTime } from "../lib/format";
import { Dot } from "./Wave";

export type Version = "dub" | "original";
const CAPTIONS = "localdub.captions";

interface Props {
  /** The address of the shown version; another address is another video. */
  src: string;
  version: Version;
  /** Both versions exist, so they can be compared. */
  onVersion?: (v: Version) => void;
  video: HTMLVideoElement | null;
  setVideo: (v: HTMLVideoElement | null) => void;
  clock: { time: number; playing: boolean };
  duration: number;
  segments: SegmentRow[];
}

/** What is being said at `time`, in the language of the shown version. */
export function captionAt(segments: SegmentRow[], time: number, version: Version): string {
  const line = segments.find((s) => {
    const start = version === "dub" ? (s.placed_start ?? s.start) : s.start;
    const end = version === "dub" ? Math.max(s.end, start + (s.audio_duration ?? 0)) : s.end;
    return time >= start && time < end;
  });
  return (version === "dub" ? line?.translated_text : line?.source_text) ?? "";
}

export function Player({ src, version, onVersion, video, setVideo, clock, duration, segments }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [captions, setCaptions] = useState(() => {
    try {
      return localStorage.getItem(CAPTIONS) !== "off";
    } catch {
      return true;
    }
  });
  const resume = useRef<{ time: number; playing: boolean } | null>(null);
  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === box.current && box.current !== null);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);

  const toggle = () => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };
  const choose = (v: Version) => {
    if (v === version) return;
    resume.current = { time: video?.currentTime ?? 0, playing: video ? !video.paused && !video.ended : false };
    onVersion?.(v);
  };
  const text = captions ? captionAt(segments, clock.time, version) : "";
  const color = version === "dub" ? "var(--dub)" : "var(--orig)";
  const name = { dub: t("Dub"), original: t("Original") };
  const done = duration > 0 ? (Math.min(clock.time, duration) / duration) * 100 : 0;

  return (
    <div className="flex flex-col gap-1.5">
      <div ref={box} className="relative overflow-hidden rounded-[18px] bg-black">
        {/* key: another version is another element, so the old sound cannot go on behind it */}
        <video
          ref={setVideo}
          key={src}
          src={src}
          preload="metadata"
          controls={full}
          muted={muted}
          aria-label={t("Video")}
          className={full ? "h-full w-full" : "mx-auto aspect-video max-h-[56vh] w-full object-contain"}
          onClick={full ? undefined : toggle}
          onLoadedMetadata={(e) => {
            const back = resume.current;
            resume.current = null;
            if (!back) return;
            e.currentTarget.currentTime = back.time; // the same place in the other version
            if (back.playing) void e.currentTarget.play().catch(() => undefined);
          }}
        />
        {onVersion && !full && (
          <span className="pill pointer-events-none absolute top-3.5 left-3.5 bg-[#0a0e13c7] text-white">
            <Dot color={color} />
            {name[version]}
          </span>
        )}
        {text && (
          <p className={`pointer-events-none absolute inset-x-[8%] text-center ${full ? "bottom-[12%] text-2xl" : "bottom-5"}`}>
            <span className="rounded-lg bg-[#0a0e13d1] box-decoration-clone px-[11px] py-[5px] leading-[1.9] text-white">{text}</span>
          </p>
        )}
      </div>
      <input
        type="range"
        className="seek"
        aria-label={t("Position in the video")}
        aria-valuetext={`${formatTime(clock.time)} / ${formatTime(duration)}`}
        min={0}
        max={duration || 0}
        step={0.05}
        value={Math.min(clock.time, duration || 0)}
        style={{ "--seek": `${done}%`, "--seek-color": color } as React.CSSProperties}
        onChange={(e) => {
          if (video) video.currentTime = Number(e.target.value);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary !size-11 !min-h-0 !rounded-full !p-0" aria-label={clock.playing ? t("Pause the video") : t("Play the video")} onClick={toggle}>
          {clock.playing ? <Pause className="size-4 fill-current" strokeWidth={0} aria-hidden /> : <Play className="ml-0.5 size-4 fill-current" strokeWidth={0} aria-hidden />}
        </button>
        <span className="font-mono text-[13px] tabular-nums">
          {formatTime(clock.time)}
          <span className="text-muted"> / {formatTime(duration)}</span>
        </span>
        <span className="flex-1" />
        <div className="flex">
          <button
            type="button"
            className="tool"
            aria-label={t("Subtitles in the picture")}
            title={t("Subtitles in the picture")}
            aria-pressed={captions}
            onClick={() => {
              setCaptions(!captions);
              try {
                localStorage.setItem(CAPTIONS, captions ? "off" : "on");
              } catch {
                /* only until this page is closed then */
              }
            }}
          >
            <Captions className="size-[18px]" strokeWidth={1.75} aria-hidden />
          </button>
          <button type="button" className="tool" aria-label={muted ? t("Sound on") : t("Sound off")} title={muted ? t("Sound on") : t("Sound off")} onClick={() => setMuted(!muted)}>
            {muted ? <VolumeX className="size-[18px]" strokeWidth={1.75} aria-hidden /> : <Volume2 className="size-[18px]" strokeWidth={1.75} aria-hidden />}
          </button>
          <button type="button" className="tool" aria-label={t("Full screen")} title={t("Full screen")} onClick={() => void box.current?.requestFullscreen?.().catch(() => undefined)}>
            <Maximize className="size-[17px]" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        {onVersion && (
          <div className="seg" role="group" aria-label={t("Which version plays")}>
            {(["original", "dub"] as const).map((v) => (
              <button key={v} type="button" onClick={() => choose(v)} aria-pressed={version === v}>
                <Dot color={v === "dub" ? "var(--dub)" : "var(--orig)"} />
                {name[v]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
