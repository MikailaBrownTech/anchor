// A small bar chart, one measure over twelve weeks. Drawn on the server, readable without script: each bar
// has a hover title, and the same numbers are in a table underneath.
import { fmtDate } from '@/lib/time';

type Week = { start: Date; value: number };

const W = 480;
const H = 150;
const TOP = 18; // room for the value above the tallest bar
const BASE = H - 22; // the baseline; week labels sit under it

export function WeekBars({ title, unit, weeks }: { title: string; unit: string; weeks: Week[] }) {
  const max = Math.max(1, ...weeks.map((w) => w.value));
  const slot = W / weeks.length;
  const bar = slot * 0.62;
  const total = weeks.reduce((n, w) => n + w.value, 0);
  const label = (d: Date) => fmtDate(d).replace(/^\w+, /, '');

  return (
    <figure className="weekbars">
      <figcaption><b>{title}</b> <span className="muted">{total} in 12 weeks</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, each of the last 12 weeks. ${total} in total.`}>
        <line x1="0" x2={W} y1={BASE} y2={BASE} stroke="#c5d6e2" />
        {weeks.map((w, i) => {
          const h = (w.value / max) * (BASE - TOP);
          const x = i * slot + (slot - bar) / 2;
          return (
            <g key={i}>
              <title>{`Week of ${label(w.start)}: ${w.value} ${unit}`}</title>
              {w.value > 0 && <rect x={x} y={BASE - h} width={bar} height={h} rx="4" fill="var(--teal)" />}
              {w.value > 0 && <text x={x + bar / 2} y={BASE - h - 4} textAnchor="middle" fontSize="11" fill="currentColor">{w.value}</text>}
              {(i === 0 || i === weeks.length - 1 || i === Math.floor(weeks.length / 2)) && (
                <text x={x + bar / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="#5b6b79">{label(w.start)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <details>
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>Week of</th><th>{unit}</th></tr></thead>
          <tbody>{weeks.map((w, i) => <tr key={i}><th scope="row">{label(w.start)}</th><td className="num">{w.value}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
