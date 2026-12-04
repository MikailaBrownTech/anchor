'use client';

import { CircleHelp } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pageFor, type Step } from './tour-steps';

// A short guided tour for each staff page. It starts by itself the first time someone opens a page, remembers (in this
// browser only) that it has been seen, and can be replayed with the Tour button. Nothing is sent anywhere.
const OFF = 'anchor-tour-off';
const EVENT = 'anchor:tour';
const seenKey = (page: string) => `anchor-tour:${page}`;

const store = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string) {
    try { window.localStorage.setItem(key, value); } catch { /* private browsing: the tour just shows again */ }
  },
};

type Box = { top: number; left: number; width: number; height: number };
const POP_WIDTH = 360;
const POP_HEIGHT = 250; // a safe estimate for placing the card; it only has to fit on screen

/** Only the steps whose target is on the page now. A step with no target always stays. */
const available = (steps: Step[]) => steps.filter((s) => !s.target || document.querySelector(s.target));

export function TourButton() {
  return (
    <button type="button" className="alt small" onClick={() => window.dispatchEvent(new Event(EVENT))} aria-label="Take a tour of this page">
      <CircleHelp aria-hidden size={16} /> Tour
    </button>
  );
}

export function TourHost() {
  const pathname = usePathname();
  const [run, setRun] = useState<{ key: string; steps: Step[] } | null>(null);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [never, setNever] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);

  const start = useCallback((force: boolean) => {
    const page = pageFor(window.location.pathname);
    if (!page) return;
    if (!force && (store.get(OFF) === '1' || store.get(seenKey(page.key)))) return;
    const steps = available(page.steps);
    if (!steps.length) return;
    setNever(false);
    setI(0);
    setRun({ key: page.key, steps });
  }, []);

  // The first time a page is opened, after it has had a moment to draw.
  useEffect(() => {
    const timer = setTimeout(() => start(false), 800);
    return () => clearTimeout(timer);
  }, [pathname, start]);

  // The Tour button.
  useEffect(() => {
    const again = () => start(true);
    window.addEventListener(EVENT, again);
    return () => window.removeEventListener(EVENT, again);
  }, [start]);

  const step = run?.steps[i];
  const last = !!run && i === run.steps.length - 1;

  const finish = useCallback(() => {
    if (run) store.set(seenKey(run.key), '1');
    if (never) store.set(OFF, '1');
    setRun(null);
    setBox(null);
  }, [run, never]);

  // Find the thing to point at, bring it into view, and keep the spotlight on it.
  useEffect(() => {
    if (!run || !step) return;
    const el = step.target ? document.querySelector<HTMLElement>(step.target) : null;
    const measure = () => {
      const r = el?.getBoundingClientRect();
      setBox(r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null);
    };
    if (el) el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const timer = setTimeout(measure, el ? 350 : 0);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [run, step]);

  // Keyboard: arrows move, Escape closes. Focus goes to the main button on each step.
  useEffect(() => {
    if (!run) return;
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight' && i < run.steps.length - 1) setI(i + 1);
      else if (e.key === 'ArrowLeft' && i > 0) setI(i - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, i, finish]);

  if (!run || !step) return null;

  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const width = Math.min(POP_WIDTH, vw - 24);
  let pop: React.CSSProperties = { top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width };
  if (box) {
    const below = box.top + box.height + 14;
    const top = below + POP_HEIGHT < vh ? below : Math.max(12, box.top - POP_HEIGHT - 14);
    pop = { top: Math.min(top, vh - POP_HEIGHT - 12 > 12 ? vh - POP_HEIGHT - 12 : 12), left: Math.min(Math.max(12, box.left), vw - width - 12), width };
  }

  return (
    <>
      <div className="tour-shade" aria-hidden />
      {box && <div className="tour-spot" aria-hidden style={{ top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 }} />}
      <div className="tour-pop" role="dialog" aria-modal="true" aria-labelledby="tour-title" style={pop}>
        <p className="tour-count">Step {i + 1} of {run.steps.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        <label className="check tour-never">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} /> Do not start tours by themselves
        </label>
        <div className="tour-actions">
          <button type="button" className="alt small" onClick={finish}>{last ? 'Close' : 'Skip tour'}</button>
          <span className="grow" />
          {i > 0 && <button type="button" className="alt small" onClick={() => setI(i - 1)}>Back</button>}
          <button ref={primary} type="button" className="small" onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </>
  );
}
