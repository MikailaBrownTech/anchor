'use client';
// Opening scene for the front page. It loops quietly while the presenter talks: people leave the jail, cross a bridge
// that Anchor built, and reach the programs, while a few plain points about the automation rotate in the gap.
// Close it with Continue, Enter or Escape. It is skipped for people who prefer reduced motion or open /?intro=0.
import { useCallback, useEffect, useState } from 'react';
import './intro.css';

const DAYS = 14;
const GAP_L = 420;
const GAP_R = 1180;
const PLANK = (GAP_R - GAP_L) / DAYS;
const GROUND = 600;

const POINTS = [
  { title: 'Texts that go out on their own', lines: ['Reminders and check-ins reach every', 'enrollee, with no calls to make by hand.'] },
  { title: 'Assigned by availability', lines: ['Each person is matched to the case', 'worker with the most room.'] },
  { title: 'AI suggests the provider', lines: ['It matches the services a person needs to', 'open slots. A person reviews every match.'] },
  { title: 'A resource board in every text', lines: ['Food, buses, free Wi-Fi and the crisis line,', 'kept current by the program.'] },
  { title: 'Staff see who needs a person first', lines: ['A priority list puts the “I need help now”', 'replies at the top.'] },
];

export function Intro() {
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState(0);

  const close = useCallback(() => setOpen(false), []);
  const replay = useCallback(() => { setPoint(0); setOpen(true); }, []);

  useEffect(() => {
    const skip = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      || new URLSearchParams(window.location.search).get('intro') === '0';
    if (skip) return;
    const t = setTimeout(() => setOpen(true), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setPoint((p) => (p + 1) % POINTS.length), 6500);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(timer); window.removeEventListener('keydown', onKey); };
  }, [open, close]);

  const p = POINTS[point];

  return (
    <>
      <button type="button" className="intro-replay" onClick={replay}>Replay intro</button>
      {open && (
        <div className="intro" role="dialog" aria-label="Anchor introduction">
          <button type="button" className="intro-skip" onClick={close}>Continue</button>
          <div className="intro-cap">
            <h2>Bridging the gap between jail release and local capacity</h2>
            <p>Automation does the follow-up, so case workers can do the care.</p>
          </div>
          <svg className="intro-scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" aria-hidden>
            <rect x={GAP_L} y={GROUND} width={GAP_R - GAP_L} height={300} className="gap" />
            <g className="waves">
              <path d="M420 870 q47 -14 95 0 t95 0 t95 0 t95 0 t95 0 t95 0 t95 0 t95 0" />
              <path d="M420 690 q47 -14 95 0 t95 0 t95 0 t95 0 t95 0 t95 0 t95 0 t95 0" />
            </g>
            <rect x={0} y={GROUND} width={GAP_L} height={300} className="ground" />
            <rect x={GAP_R} y={GROUND} width={420} height={300} className="ground right" />
            <text x={210} y={690} className="plabel">Released from jail</text>
            <text x={1390} y={690} className="plabel">Treatment and</text>
            <text x={1390} y={730} className="plabel">case workers</text>
            <text x={800} y={525} className="gaplabel">The first 14 days</text>
            {Array.from({ length: DAYS }, (_, i) => (
              <rect key={i} x={GAP_L + PLANK * i + 2} y={GROUND - 4} width={PLANK - 4} height={20} rx={4}
                className="plank" style={{ animationDelay: `${i * 0.28}s` }} />
            ))}
            {[0, 1, 2, 3, 4].map((n) => (
              <g key={n} className="walker" style={{ animationDelay: `${n * 3.2}s` }}>
                <circle r={34} className="halo" />
                <circle r={18} className="dot" />
              </g>
            ))}
            <g key={point} className="card">
              <rect x={400} y={180} width={800} height={250} rx={24} />
              <text x={800} y={262} className="ct">{p.title}</text>
              <text x={800} y={327} className="cb">{p.lines[0]}</text>
              <text x={800} y={372} className="cb">{p.lines[1]}</text>
            </g>
          </svg>
          <div className="intro-title">
            <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="32" cy="12" r="6" /><path d="M32 18v36M20 28h24M10 40c2 10 11 15 22 15s20-5 22-15M5 44l5-5 5 5M49 44l5-5 5 5" />
            </svg>
            <span>Anchor</span>
          </div>
        </div>
      )}
    </>
  );
}
