import type { Classification } from '../engine/types';

const COLORS: Record<Classification, string> = {
  within: '#1d7a45',
  crosses: '#b26b00',
  outside: '#b42318',
};

/** Corrected interval plotted against the specification band (original result as a grey tick). */
export default function IntervalBar({
  low,
  high,
  lower,
  upper,
  value,
  original,
  classification,
  width = 190,
}: {
  low: number | null;
  high: number | null;
  lower: number;
  upper: number;
  value: number;
  original: number;
  classification: Classification;
  width?: number;
}) {
  const height = 28;
  const points = [low, high, lower, upper, value, original].filter((v): v is number => v !== null && Number.isFinite(v));
  const min = Math.min(...points);
  const max = Math.max(...points);
  const pad = (max - min) * 0.12 || Math.abs(max) * 0.01 || 1;
  const d0 = min - pad;
  const d1 = max + pad;
  const x = (v: number) => ((v - d0) / (d1 - d0)) * width;
  const color = COLORS[classification];
  const bandFrom = x(low ?? d0);
  const bandTo = x(high ?? d1);
  return (
    <svg className="interval-bar" width={width} height={height} role="img" aria-label={`Corrected interval ${lower.toFixed(2)} to ${upper.toFixed(2)}`}>
      <rect x={bandFrom} y={6} width={Math.max(1, bandTo - bandFrom)} height={16} fill="#ebf7ef" stroke="#c2e5cf" />
      {low !== null && <line x1={x(low)} x2={x(low)} y1={3} y2={25} stroke="#1d7a45" strokeWidth={1.5} />}
      {high !== null && <line x1={x(high)} x2={x(high)} y1={3} y2={25} stroke="#1d7a45" strokeWidth={1.5} />}
      <line x1={x(original)} x2={x(original)} y1={8} y2={20} stroke="#8a95a6" strokeWidth={2} />
      <line x1={x(lower)} x2={x(upper)} y1={14} y2={14} stroke={color} strokeWidth={3} />
      <line x1={x(lower)} x2={x(lower)} y1={9} y2={19} stroke={color} strokeWidth={2} />
      <line x1={x(upper)} x2={x(upper)} y1={9} y2={19} stroke={color} strokeWidth={2} />
      <circle cx={x(value)} cy={14} r={3.5} fill="#fff" stroke={color} strokeWidth={2} />
    </svg>
  );
}
