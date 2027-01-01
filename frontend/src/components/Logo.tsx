/** The LocalDub mark: a waveform in a rounded tile (same drawing as the program icon). */
export function Logo({ size = 28 }: { size?: number }) {
  const heights = [20, 44, 68, 40, 56, 22];
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="flex-none">
      <rect width="100" height="100" rx="27" fill="#e04a20" />
      {heights.map((h, i) => (
        <rect key={i} x={17 + i * 12} y={50 - h / 2} width="7" height={h} rx="3.5" fill="#fff" />
      ))}
    </svg>
  );
}
