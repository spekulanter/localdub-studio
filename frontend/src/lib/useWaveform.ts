import { useEffect, useState } from "react";
import { decodePeaks } from "./timeline";

export interface Waveform {
  state: "loading" | "ready" | "missing";
  peaks: { data: Uint8Array; bps: number } | null;
}

/** The loudness of the original sound. Fetched again whenever `version` changes; missing until it was extracted. */
export function useWaveform(projectId: number, version: number | string): Waveform {
  const [value, setValue] = useState<Waveform>({ state: "loading", peaks: null });
  useEffect(() => {
    let cancelled = false;
    setValue((v) => ({ ...v, state: "loading" }));
    fetch(`/api/projects/${projectId}/waveform?kind=original&v=${version}`)
      .then((r) => r.json() as Promise<{ available: boolean; peaks?: string; bins_per_second?: number }>)
      .then((w) => {
        if (cancelled) return;
        if (w.available && w.peaks && w.bins_per_second) setValue({ state: "ready", peaks: { data: decodePeaks(w.peaks), bps: w.bins_per_second } });
        else setValue({ state: "missing", peaks: null });
      })
      .catch(() => {
        if (!cancelled) setValue({ state: "missing", peaks: null });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, version]);
  return value;
}
