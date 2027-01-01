/** Heights and colours of the drawn waveforms. */

/** A fixed, speech-like shape for places without real sound (0..1): the same seed gives the same bars. */
export function shape(n: number, seed = 1): number[] {
  let x = (seed * 2654435761) % 2147483647 || 1;
  const next = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const out: number[] = [];
  let left = 0;
  let loud = 0;
  for (let i = 0; i < n; i++) {
    if (left <= 0) {
      const pause = loud > 0 && next() < 0.34; // words, and short pauses between them
      left = 2 + Math.floor(next() * (pause ? 2 : 7));
      loud = pause ? 0 : 0.45 + next() * 0.55;
    }
    left--;
    out.push(loud === 0 ? 0.03 : Math.max(0.1, loud * (0.35 + next() * 0.65)));
  }
  return out;
}

/** `n` bars out of the peaks of a real recording (0..255), scaled so that the loudest one is full. */
export function bars(peaks: Uint8Array, n: number): number[] {
  const out: number[] = [];
  let top = 1;
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * peaks.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / n));
    let sum = 0;
    for (let k = a; k < b; k++) sum += peaks[k] ?? 0;
    const mean = sum / (b - a); // the mean keeps the shape of a long video; its peaks are all full
    out.push(mean);
    top = Math.max(top, mean);
  }
  return out.map((v) => Math.max(0.03, v / top));
}

/** The colour at `x` (0..1) of a waveform that turns from the original into the dub. */
export function blend(x: number): string {
  const part = Math.round(Math.min(Math.max((x - 0.3) / 0.35, 0), 1) * 100);
  return part === 0 ? "var(--orig)" : part === 100 ? "var(--dub)" : `color-mix(in srgb, var(--dub) ${part}%, var(--orig))`;
}
