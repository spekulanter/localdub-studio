import { Magnet, Maximize2, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SegmentRow } from "../api";
import { useT } from "../i18n";
import {
  boundsFor,
  clampZoom,
  fitZoom,
  formatSpan,
  formatTick,
  moveSpan,
  peakAt,
  resizeSpan,
  round2,
  snapTime,
  tickStep,
} from "../lib/timeline";
import { useWaveform } from "../lib/useWaveform";

const H_RULER = 24;
const H_WAVE = 52;
const GAP = 6;
const H_DUB = 38;
const H_ALL = H_RULER + H_WAVE + GAP + H_DUB;
const BAR = 4; // px from one bar of the waveform to the next
const HANDLE = 8;
const SNAP_PX = 8;

interface Props {
  projectId: number;
  segments: SegmentRow[];
  duration: number;
  /** Editing is only possible when no job runs and the translation exists. */
  editable: boolean;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  currentTime: number;
  playing: boolean;
  onSeek: (t: number) => void;
  /** Persist new timing; rejects with the server's message when it is refused. */
  onTimingChange: (id: number, start: number, end: number) => Promise<void>;
  /** Changes whenever the audio was rendered again, so the waveform is fetched again. */
  renderVersion?: number;
}

interface Drag {
  id: number;
  mode: "move" | "start" | "end";
  originX: number;
  start: number;
  end: number;
  moved: boolean;
}

export function Timeline({
  projectId,
  segments,
  duration,
  editable,
  selectedId,
  onSelect,
  currentTime,
  playing,
  onSeek,
  onTimingChange,
  renderVersion = 0,
}: Props) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewWidth, setViewWidth] = useState(800);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [pps, setPps] = useState(0); // 0 = not decided yet: fit once the width is known
  const [snap, setSnap] = useState(true);
  const { peaks, state: waveState } = useWaveform(projectId, renderVersion);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Readable by default (at least 32 px per second, the view scrolls); "Fit" shows the whole video.
  const zoom = pps || Math.max(fitZoom(duration, viewWidth), 32);
  const width = Math.max(duration * zoom, viewWidth);

  // ---- measure the visible area -----------------------------------------------------------
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setViewWidth(el.clientWidth || 800);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- waveform ----------------------------------------------------------------------------
  const drawWave = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.floor(viewWidth * dpr);
    c.height = Math.floor(H_WAVE * dpr);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, viewWidth, H_WAVE);
    const mid = H_WAVE / 2;
    const style = getComputedStyle(c);
    ctx.fillStyle = style.color || "#64748b";
    if (!peaks) {
      ctx.fillRect(0, mid - 0.5, viewWidth, 1);
      return;
    }
    // the bars stand on fixed places of the recording, so they travel with it instead of flickering
    for (let i = Math.floor(scrollLeft / BAR); i * BAR < scrollLeft + viewWidth; i++) {
      const p = peakAt(peaks.data, peaks.bps, (i * BAR) / zoom, ((i + 1) * BAR) / zoom) / 255;
      const h = Math.max(2, p * (H_WAVE - 8));
      ctx.beginPath();
      ctx.roundRect(i * BAR - scrollLeft + 0.75, mid - h / 2, BAR - 1.5, h, 1.25);
      ctx.fill();
    }
  }, [peaks, scrollLeft, viewWidth, zoom]);

  useEffect(() => {
    let id = requestAnimationFrame(drawWave);
    // a canvas does not follow the theme by itself
    const theme = new MutationObserver(() => {
      cancelAnimationFrame(id);
      id = requestAnimationFrame(drawWave);
    });
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => {
      theme.disconnect();
      cancelAnimationFrame(id);
    };
  }, [drawWave]);

  // ---- keep the playhead and the selection visible ----------------------------------------
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = currentTime * zoom;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2);
  }, [currentTime, playing, zoom]);

  useEffect(() => {
    const el = scroller.current;
    const seg = segments.find((s) => s.id === selectedId);
    if (!el || !seg) return;
    const x0 = seg.start * zoom;
    const x1 = seg.end * zoom;
    if (x1 < el.scrollLeft || x0 > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x0 - el.clientWidth * 0.3);
    // only when the selection changes, not on every zoom or scroll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // ---- dragging ----------------------------------------------------------------------------
  const spans = useMemo(() => segments.map((s) => ({ id: s.id, start: s.start, end: s.end })), [segments]);

  const snapTargets = useCallback(
    (excludeId: number) => [
      0,
      duration,
      currentTime,
      ...segments.filter((s) => s.id !== excludeId).flatMap((s) => [s.start, s.end]),
    ],
    [segments, duration, currentTime],
  );

  const compute = useCallback(
    (d: Drag, clientX: number): { start: number; end: number } => {
      const seg = spans.find((s) => s.id === d.id);
      if (!seg) return { start: d.start, end: d.end };
      const b = boundsFor(spans, d.id, duration);
      const delta = (clientX - d.originX) / zoom;
      const tol = SNAP_PX / zoom;
      const targets = snap ? snapTargets(d.id) : [];
      if (d.mode === "move") {
        let m = moveSpan(seg, delta, b);
        // snap whichever edge is closer to a target
        const ds = snapTime(m.start, targets, tol) - m.start;
        const de = snapTime(m.end, targets, tol) - m.end;
        const shift = Math.abs(ds) <= Math.abs(de) && ds !== 0 ? ds : de;
        if (shift !== 0) m = moveSpan(seg, delta + shift, b);
        return m;
      }
      const raw = (d.mode === "start" ? seg.start : seg.end) + delta;
      return resizeSpan(seg, d.mode, snapTime(raw, targets, tol), b);
    },
    [spans, duration, zoom, snap, snapTargets],
  );

  const onPointerDown = (e: React.PointerEvent, seg: SegmentRow, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    onSelect(seg.id);
    if (!editable || busy) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setError(null);
    setDrag({ id: seg.id, mode, originX: e.clientX, start: seg.start, end: seg.end, moved: false });
    e.stopPropagation();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const next = compute(drag, e.clientX);
    const moved = drag.moved || Math.abs(e.clientX - drag.originX) > 3;
    setDrag({ ...drag, ...next, moved });
  };

  const commit = useCallback(
    async (id: number, start: number, end: number) => {
      setBusy(true);
      try {
        await onTimingChange(id, round2(start), round2(end));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [onTimingChange],
  );

  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const d = drag;
    setDrag(null);
    const seg = segments.find((s) => s.id === d.id);
    if (!d.moved) {
      if (seg) onSeek(seg.start);
      return;
    }
    if (seg && (seg.start !== d.start || seg.end !== d.end)) void commit(d.id, d.start, d.end);
  };

  const onKeyDown = (e: React.KeyboardEvent, seg: SegmentRow) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(seg.id);
      onSeek(seg.start);
      return;
    }
    if (!editable || busy || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const step = (e.shiftKey ? 0.5 : 0.05) * (e.key === "ArrowLeft" ? -1 : 1);
    const m = moveSpan(seg, step, boundsFor(spans, seg.id, duration));
    if (m.start !== seg.start) void commit(seg.id, m.start, m.end);
  };

  // ---- zoom --------------------------------------------------------------------------------
  const zoomTo = useCallback(
    (next: number, anchorPx?: number) => {
      const el = scroller.current;
      const target = clampZoom(next);
      if (el) {
        const anchor = anchorPx ?? el.clientWidth / 2;
        const timeAtAnchor = (el.scrollLeft + anchor) / zoom;
        requestAnimationFrame(() => {
          el.scrollLeft = Math.max(0, timeAtAnchor * target - anchor);
        });
      }
      setPps(target);
    },
    [zoom],
  );

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const rect = scroller.current?.getBoundingClientRect();
    zoomTo(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), rect ? e.clientX - rect.left : undefined);
  };

  const seekFromClick = (e: React.MouseEvent) => {
    const el = scroller.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    onSeek(Math.min(Math.max((e.clientX - rect.left + el.scrollLeft) / zoom, 0), duration));
  };

  // ---- ticks -------------------------------------------------------------------------------
  const step = tickStep(zoom);
  const ticks: number[] = [];
  const first = Math.floor(scrollLeft / zoom / step) * step;
  for (let t = Math.max(0, first); t <= Math.min(duration, (scrollLeft + viewWidth) / zoom + step); t += step) ticks.push(round2(t));

  const active = (s: SegmentRow) => (drag && drag.id === s.id ? { ...s, start: drag.start, end: drag.end } : s);
  const dragging = drag?.moved ? segments.find((s) => s.id === drag.id) : undefined;

  const help = editable ? t("Drag a block to move it, drag its edges to resize. Ctrl + wheel zooms.") : t("Editing unlocks when no job is running.");
  const tools = [
    { label: t("Snap to neighbours and playhead"), icon: Magnet, pressed: snap, run: () => setSnap((v) => !v) },
    { label: t("Show the whole video"), icon: Maximize2, run: () => zoomTo(fitZoom(duration, viewWidth)) },
    { label: t("Zoom out"), icon: Minus, run: () => zoomTo(zoom / 1.5) },
    { label: t("Zoom in"), icon: Plus, run: () => zoomTo(zoom * 1.5) },
  ];

  return (
    <div className="space-y-2" data-testid="timeline">
      <div className="flex items-center gap-1">
        <h2 className="head mr-3">{t("Timeline")}</h2>
        <p className="hint min-w-0 flex-1 truncate" title={help}>
          {help}
        </p>
        {tools.map((b) => (
          <button key={b.label} type="button" className="tool" aria-label={b.label} title={b.label} aria-pressed={b.pressed} onClick={b.run}>
            <b.icon className="size-[17px]" strokeWidth={1.75} aria-hidden />
          </button>
        ))}
      </div>

      {error && (
        <p className="alert alert-bad" role="alert">
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <div className="flex-none text-[13px] font-medium" style={{ paddingTop: H_RULER }} aria-hidden="true">
          <p className="text-orig-ink" style={{ lineHeight: `${H_WAVE}px` }}>
            {t("Original")}
          </p>
          <p className="text-dub-ink" style={{ lineHeight: `${H_DUB}px`, marginTop: GAP }}>
            {t("Dub")}
          </p>
        </div>

        <div
          ref={scroller}
          tabIndex={0}
          role="region"
          aria-label={t("Timeline: scroll with the arrow keys, Tab moves between lines")}
          className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-1"
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          onWheel={onWheel}
        >
          <div className="relative" style={{ width, height: H_ALL }}>
            {/* ruler */}
            <div className="absolute inset-x-0 top-0 cursor-pointer" style={{ height: H_RULER }} onClick={seekFromClick}>
              {ticks.map((t) => (
                <div key={t} className="absolute top-0 font-mono text-xs leading-5 text-muted tabular-nums" style={{ left: t * zoom }}>
                  {formatTick(t, step)}
                </div>
              ))}
            </div>

            {/* waveform: one viewport-wide canvas that follows the scroll position */}
            <div className="absolute inset-x-0 cursor-pointer" style={{ top: H_RULER, height: H_WAVE }} onClick={seekFromClick}>
              <canvas
                ref={canvas}
                aria-label={t("Waveform of the original audio")}
                className="sticky left-0 text-orig"
                style={{ width: viewWidth, height: H_WAVE }}
              />
              {waveState === "missing" && (
                <span className="hint pointer-events-none absolute top-0 left-0">{t("The waveform appears once the audio was extracted.")}</span>
              )}
            </div>

            {/* the time of every line, over its sound: moved and resized here */}
            <div className="absolute inset-x-0" style={{ top: H_RULER, height: 0 }}>
              {segments.map((raw) => {
                const s = active(raw);
                const selected = s.id === selectedId;
                const left = s.start * zoom;
                const w = Math.max((s.end - s.start) * zoom, 6);
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${t("English line {n}", { n: s.id })}: ${s.source_text}. ${formatSpan(s.start, s.end)}`}
                    aria-current={selected ? "true" : undefined}
                    onKeyDown={(e) => onKeyDown(e, raw)}
                    onPointerDown={(e) => onPointerDown(e, raw, "move")}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={() => setDrag(null)}
                    title={`${s.source_text}\n${formatSpan(s.start, s.end)}`}
                    className={`absolute top-0 rounded-lg border select-none ${
                      selected ? "z-[1] border-ink bg-orig/25" : "border-orig/30 bg-orig/10 hover:border-orig"
                    } ${editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
                    style={{ left, width: w, height: H_WAVE, touchAction: "none" }}
                  >
                    {editable && (
                      <>
                        <span
                          data-handle="start"
                          className="absolute inset-y-0 left-0 cursor-col-resize rounded-l-lg hover:bg-orig/45"
                          style={{ width: HANDLE }}
                          onPointerDown={(e) => onPointerDown(e, raw, "start")}
                          onPointerMove={onPointerMove}
                          onPointerUp={onPointerUp}
                          onPointerCancel={() => setDrag(null)}
                        />
                        <span
                          data-handle="end"
                          className="absolute inset-y-0 right-0 cursor-col-resize rounded-r-lg hover:bg-orig/45"
                          style={{ width: HANDLE }}
                          onPointerDown={(e) => onPointerDown(e, raw, "end")}
                          onPointerMove={onPointerMove}
                          onPointerUp={onPointerUp}
                          onPointerCancel={() => setDrag(null)}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Slovak dub: where the generated speech really sits */}
            <div className="absolute inset-x-0" style={{ top: H_RULER + H_WAVE + GAP, height: H_DUB }}>
              {segments.map((s) => {
                if (s.audio_duration == null) return null;
                const start = s.placed_start ?? s.start;
                const late = start + s.audio_duration > s.end + 0.02;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      onSelect(s.id);
                      onSeek(start);
                    }}
                    title={`${s.translated_text}\n${formatSpan(start, start + s.audio_duration)}${late ? `\n${t("Runs past its window")}` : ""}`}
                    data-late={late}
                    className={`absolute inset-y-0 truncate rounded-lg px-2 text-left text-[13px] ${
                      late ? "bg-bad-soft text-bad" : "bg-dub-soft text-dub-ink"
                    } ${s.id === selectedId ? "outline-2 -outline-offset-2 outline-ink" : ""}`}
                    style={{ left: start * zoom, width: Math.max(s.audio_duration * zoom, 6) }}
                  >
                    {s.translated_text}
                  </button>
                );
              })}
            </div>

            {/* time label while dragging */}
            {dragging && drag && (
              <div
                className="pointer-events-none absolute top-0 z-20 rounded-md bg-ink px-2 py-0.5 font-mono text-[11px] whitespace-nowrap text-bg"
                style={{ left: Math.max(drag.start * zoom, 0) }}
              >
                {formatSpan(drag.start, drag.end)}
              </div>
            )}

            {/* playhead */}
            <div
              className="pointer-events-none absolute z-10 w-0.5 rounded-full bg-ink"
              data-testid="playhead"
              style={{ left: currentTime * zoom, top: H_RULER - 3, height: H_ALL - H_RULER + 3 }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
