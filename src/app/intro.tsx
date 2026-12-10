'use client';
// A short opening animation for the front page: the first 14 days after release, first with no one checking in,
// then with Anchor. Skippable (button, Escape, click), replayable, and skipped for people who prefer reduced motion.
import { useCallback, useEffect, useState } from 'react';
import './intro.css';

const DAYS = 14;
const LABELS: Record<number, string> = {
  1: 'Resource board texted',
  2: 'Check-in: 1, 2 or 3',
  3: 'Visit reminder',
  5: 'Provider match',
  7: 'Check-in',
  10: 'Visit reminder',
  14: 'Check-in',
};

type Cell = 'in' | 'on' | 'tick' | '';

const wait = (ms: number, alive: () => boolean) =>
  new Promise<void>((resolve, reject) => setTimeout(() => (alive() ? resolve() : reject(new Error('stop'))), ms));

export function Intro() {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState(0);
  const [caption, setCaption] = useState({ big: '', small: '', show: false });
  const [cells, setCells] = useState<Cell[]>(Array(DAYS).fill(''));
  const [dot, setDot] = useState<number | null>(null);
  const [risk, setRisk] = useState(false);
  const [quote, setQuote] = useState(false);
  const [title, setTitle] = useState(false);

  const close = useCallback(() => setOpen(false), []);
  const replay = useCallback(() => { setRun((n) => n + 1); setOpen(true); }, []);

  // Play on arrival unless the person prefers reduced motion or the address says ?intro=0.
  useEffect(() => {
    const skip = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      || new URLSearchParams(window.location.search).get('intro') === '0';
    if (skip) return;
    const t = setTimeout(() => { setRun(1); setOpen(true); }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const alive = () => live;
    const say = async (big: string, small: string) => {
      setCaption((c) => ({ ...c, show: false }));
      await wait(450, alive);
      setCaption({ big, small, show: true });
    };
    const patch = (i: number, v: Cell) => setCells((c) => c.map((x, k) => (k === i ? v : x)));
    (async () => {
      setCells(Array(DAYS).fill('')); setDot(null); setRisk(false); setQuote(false); setTitle(false);
      setCaption({ big: 'Released from jail.', small: 'Day 1 of 14.', show: true });
      await wait(1800, alive);
      for (let i = 0; i < DAYS; i++) { patch(i, 'in'); await wait(90, alive); }
      await wait(300, alive);
      setDot(0); setRisk(true);
      await say('Then nothing.', 'No ride. No call. No one checking in.');
      for (let i = 1; i < 9; i++) { await wait(950, alive); setDot(i); }
      await wait(700, alive);
      setQuote(true);
      await wait(7200, alive);
      setQuote(false); setDot(null);
      await wait(1000, alive);
      await say('Same 14 days.', 'This time, someone shows up.');
      setCells(Array(DAYS).fill('in'));
      setDot(0);
      await wait(1800, alive);
      for (let i = 0; i < DAYS; i++) {
        setDot(i);
        patch(i, LABELS[i + 1] ? 'on' : 'tick');
        await wait(LABELS[i + 1] ? 1050 : 520, alive);
      }
      await wait(1200, alive);
      setTitle(true);
      await wait(3200, alive);
      close();
    })().catch(() => {});
    return () => { live = false; };
  }, [open, run, close]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  return (
    <>
      <button type="button" className="intro-replay" onClick={replay}>Replay intro</button>
      {open && (
        <div className="intro" role="dialog" aria-label="Anchor introduction">
          <button type="button" className="intro-skip" onClick={close}>Skip</button>
          <div className={`intro-cap ${caption.show ? 'show' : ''}`}>
            <h2>{caption.big}</h2>
            <p>{caption.small}</p>
          </div>
          <div className="intro-strip">
            {cells.map((c, i) => (
              <div key={i} className={`intro-cell ${c}`}>
                <span className="d">Day {i + 1}</span>
                <span className="t">{LABELS[i + 1] ?? ''}</span>
              </div>
            ))}
            {dot !== null && <span className="intro-dot" style={{ '--i': dot } as React.CSSProperties} />}
          </div>
          <div className={`intro-risk ${risk ? 'show' : ''}`}><i /></div>
          <p className={`intro-risklabel ${risk ? 'show' : ''}`}>Overdose risk after release is highest in this window.</p>
          <div className={`intro-quote ${quote ? 'show' : ''}`}>
            <h2>“We need something.”</h2>
            <h3>“They do nothing here. Nothing.”</h3>
            <p>Reamus Belcher, after release from the Cuyahoga County Jail. As reported by The Marshall Project, Dec 2023.</p>
          </div>
          <div className={`intro-title ${title ? 'show' : ''}`}>
            <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="32" cy="12" r="6" /><path d="M32 18v36M20 28h24M10 40c2 10 11 15 22 15s20-5 22-15M5 44l5-5 5 5M49 44l5-5 5 5" />
            </svg>
            <h1>Anchor</h1>
            <p>Help people reach their next step.</p>
          </div>
        </div>
      )}
    </>
  );
}
