interface Props {
  /** 0..1 each */
  bars: number[];
  color: string | ((x: number, i: number) => string);
  className?: string;
  /** the bar that is being made right now */
  working?: number;
}

/** A waveform. It is decoration unless the element around it says what it means. */
export function Wave({ bars, color, className = "", working }: Props) {
  return (
    <div className={`wave ${className}`} aria-hidden="true">
      {bars.map((h, i) => (
        <i
          key={i}
          className={i === working ? "working" : undefined}
          style={{ height: `${Math.round(h * 1000) / 10}%`, background: typeof color === "string" ? color : color((i + 0.5) / bars.length, i) }}
        />
      ))}
    </div>
  );
}

/** A dot in the colour of a voice. */
export function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" className="size-2 flex-none rounded-full" style={{ background: color }} />;
}
