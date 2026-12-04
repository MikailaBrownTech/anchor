'use client';

import { Check, ChevronLeft, ChevronRight, CircleHelp, Pause, Play, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO, type DemoStep } from './demo-steps';
import { pageFor, type Step } from './tour-steps';

// A short guided tour for each staff page. It starts by itself the first time someone opens a page, remembers (in this
// browser only) that it has been seen, and can be replayed with the Tour button. Nothing is sent anywhere.
const OFF = 'anchor-tour-off';
const EVENT = 'anchor:tour';
const DEMO_EVENT = 'anchor:demo';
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
const POP_HEIGHT = 250; // used until the card has been measured
const GAP = 14;
const EDGE = 12;

/** Where the card goes: below, above, right or left of the target, whichever fits without covering it. When the target
 *  is too big for any of those, the card sits in the bottom-right corner, out of the middle of the screen. */
function place(box: Box, w: number, h: number, vw: number, vh: number): React.CSSProperties {
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), vw - w - EDGE);
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), vh - h - EDGE);
  const below = box.top + box.height + GAP;
  if (below + h <= vh - EDGE) return { top: below, left: clampX(box.left) };
  const above = box.top - GAP - h;
  if (above >= EDGE) return { top: above, left: clampX(box.left) };
  const right = box.left + box.width + GAP;
  if (right + w <= vw - EDGE) return { top: clampY(box.top), left: right };
  const left = box.left - GAP - w;
  if (left >= EDGE) return { top: clampY(box.top), left };
  return { bottom: EDGE + 8, right: EDGE + 8 };
}

/** Only the steps whose target is on the page now. A step with no target always stays. */
const available = (steps: Step[]) => steps.filter((s) => !s.target || document.querySelector(s.target));

export function TourButton() {
  return (
    <>
    <button type="button" className="small" onClick={() => window.dispatchEvent(new Event(DEMO_EVENT))} aria-label="Watch the demo">
      <Play aria-hidden size={16} /> Demo
    </button>
    <button type="button" className="alt small" onClick={() => window.dispatchEvent(new Event(EVENT))} aria-label="Take a tour of this page">
      <CircleHelp aria-hidden size={16} /> Tour
    </button>
    </>
  );
}

export function TourHost() {
  const pathname = usePathname();
  const router = useRouter();
  const [run, setRun] = useState<{ key: string; steps: Step[]; demo?: boolean } | null>(null);
  const [readyFor, setReadyFor] = useState(-1);
  const urls = useRef<string[]>([]);
  const demoOn = useRef(false);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [never, setNever] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(POP_HEIGHT);

  const start = useCallback((force: boolean) => {
    if (demoOn.current) return;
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

  // The Demo button: the story across pages.
  useEffect(() => {
    const begin = () => {
      demoOn.current = true;
      urls.current = [];
      setNever(false);
      setI(0);
      setReadyFor(-1);
      setRun({ key: 'demo', steps: DEMO, demo: true });
    };
    window.addEventListener(DEMO_EVENT, begin);
    return () => window.removeEventListener(DEMO_EVENT, begin);
  }, []);

  // The Tour button.
  useEffect(() => {
    const again = () => start(true);
    window.addEventListener(EVENT, again);
    return () => window.removeEventListener(EVENT, again);
  }, [start]);

  const step = run?.steps[i];
  const last = !!run && i === run.steps.length - 1;
  const ready = !run?.demo || readyFor === i;

  const finish = useCallback(() => {
    if (run && !run.demo) store.set(seenKey(run.key), '1');
    if (never && !run?.demo) store.set(OFF, '1');
    demoOn.current = false;
    setRun(null);
    setBox(null);
  }, [run, never]);

  // In the demo, a step may first move to another page, then wait for its target to appear.
  useEffect(() => {
    if (!run?.demo || !step) return;
    const go = (step as DemoStep).go;
    let href: string | null = null;
    if (go && 'path' in go) href = go.path;
    else if (go) href = document.querySelector<HTMLAnchorElement>(go.follow)?.getAttribute('href') ?? go.fallback;
    const here = () => window.location.pathname + window.location.search;
    urls.current[i] = href ?? here();
    if (href && href !== here()) router.push(href);
    let tries = 0;
    let after: ReturnType<typeof setTimeout> | undefined;
    const poll = setInterval(() => {
      tries += 1;
      const onPage = !href || window.location.pathname === href.split('?')[0];
      const found = !step.target || !!document.querySelector(step.target);
      if ((onPage && found) || tries > 33) {
        clearInterval(poll);
        after = setTimeout(() => setReadyFor(i), 250);
      }
    }, 150);
    return () => { clearInterval(poll); clearTimeout(after); };
  }, [run, i, step, router]);

  // Find the thing to point at, bring it into view, and keep the spotlight on it.
  useEffect(() => {
    if (!run || !step || !ready) return;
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
  }, [run, step, ready]);

  // Back in the demo returns to the page the earlier step was on.
  const back = () => {
    const before = urls.current[i - 1];
    if (run?.demo && before && before !== window.location.pathname + window.location.search) router.push(before);
    setI(i - 1);
  };

  // The card's real height, so placement never guesses (the demo card is taller than a page-tour card).
  useEffect(() => {
    const h = card.current?.offsetHeight;
    if (h && Math.abs(h - cardH) > 2) setCardH(h);
  }, [run, i, ready, never, cardH]);

  // Keyboard: arrows move, Escape closes. Focus goes to the main button on each step.
  useEffect(() => {
    if (!run) return;
    primary.current?.focus();
    if (run.demo) return; // the demo bar handles its own keys
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight' && i < run.steps.length - 1) setI(i + 1);
      else if (e.key === 'ArrowLeft' && i > 0) back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, i, finish]);

  if (!run || !step) return null;

  if (run.demo) {
    return (
      <DemoBar steps={run.steps as DemoStep[]} i={i} box={ready ? box : null} ready={ready}
        onNext={() => (last ? finish() : setI(i + 1))} onBack={back} onExit={finish} nextRef={primary} />
    );
  }

  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const width = Math.min(POP_WIDTH, vw - 24);
  let pop: React.CSSProperties = { top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width };
  if (box && ready) pop = { ...place(box, width, cardH, vw, vh), width };

  return (
    <>
      <div className="tour-shade" aria-hidden />
      {box && ready && <div className="tour-spot" aria-hidden style={{ top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 }} />}
      <div ref={card} className="tour-pop" role="dialog" aria-modal="true" aria-labelledby="tour-title" style={pop}>
        <p className="tour-count">Step {i + 1} of {run.steps.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        {!run.demo && (
          <label className="check tour-never">
            <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} /> Do not start tours by themselves
          </label>
        )}
        <div className="tour-actions">
          <button type="button" className="alt small" onClick={finish}>{last ? 'Close' : 'Skip tour'}</button>
          <span className="grow" />
          {i > 0 && <button type="button" className="alt small" onClick={back}>Back</button>}
          <button ref={primary} type="button" className="small" onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </>
  );
}

// ---- The demo: a presenter bar, not a tour ----------------------------------------------------------------------
// The page stays bright and usable. A soft ring marks what is being shown, the narration sits in a bar docked at the
// bottom, and it plays by itself like a presentation (pause any time, or step with the arrows).

/** Long enough to read the caption aloud: about 3 words a second, never under 7 seconds. */
const readTime = (s: DemoStep) => Math.max(7000, Math.round((s.title + ' ' + s.body).split(/\s+/).length * 330) + 2500);

function DemoBar({ steps, i, box, ready, onNext, onBack, onExit, nextRef }: {
  steps: DemoStep[]; i: number; box: Box | null; ready: boolean;
  onNext: () => void; onBack: () => void; onExit: () => void; nextRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const [playing, setPlaying] = useState(true);
  const step = steps[i];
  const last = i === steps.length - 1;
  const chapters = [...new Set(steps.map((s) => s.chapter))];
  const ms = readTime(step);

  // The latest handler, so re-renders (scrolling re-measures the ring) do not restart the timer.
  const next = useRef(onNext);
  useEffect(() => { next.current = onNext; });

  // Plays itself: moves on when the caption has had time to be read. Stops on the last step.
  useEffect(() => {
    if (!playing || !ready || last) return;
    const t = setTimeout(() => next.current(), ms);
    return () => clearTimeout(t);
  }, [playing, ready, last, ms, i]);

  // Room below the page, so the bar never hides the end of it.
  useEffect(() => {
    document.body.classList.add('demo-on');
    return () => document.body.classList.remove('demo-on');
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.key === 'Escape') onExit();
      else if (e.key === 'ArrowRight' && !last) { setPlaying(false); onNext(); }
      else if (e.key === 'ArrowLeft' && i > 0) { setPlaying(false); onBack(); }
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i, last, onBack, onExit, onNext]);

  return (
    <>
      {box && <div className="demo-ring" aria-hidden style={{ top: box.top - 8, left: box.left - 8, width: box.width + 16, height: box.height + 16 }} />}
      <section className="demo-bar" role="region" aria-label="Demo">
        <div className="demo-track" aria-hidden>
          {steps.map((s, n) => (
            <span key={n} className={n < i ? 'done' : n === i ? 'now' : ''}>
              {n === i && <i key={`${i}-${ready}`} style={{ animationDuration: `${ms}ms`, animationPlayState: playing && ready && !last ? 'running' : 'paused' }} />}
            </span>
          ))}
        </div>
        <div className="demo-main">
          <div className="demo-chapters" aria-label="Chapters">
            {chapters.map((c) => <span key={c} className={c === step.chapter ? 'on' : steps.findIndex((s) => s.chapter === c) < i ? 'past' : ''}>{c.replace(/^\d+\.\s*/, '')}</span>)}
          </div>
          <div className="demo-caption" aria-live="polite">
            <h2>{step.title}</h2>
            <p>{ready ? step.body : 'Opening the next page…'}</p>
          </div>
          <div className="demo-controls">
            <button type="button" className="demo-btn" onClick={() => { setPlaying(false); onBack(); }} disabled={i === 0} aria-label="Previous"><ChevronLeft aria-hidden size={20} /></button>
            <button type="button" className="demo-btn play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} disabled={last}>
              {playing && !last ? <Pause aria-hidden size={20} /> : <Play aria-hidden size={20} />}
            </button>
            <button ref={nextRef} type="button" className="demo-btn" onClick={() => { setPlaying(false); onNext(); }} aria-label={last ? 'Finish' : 'Next'}>
              {last ? <Check aria-hidden size={20} /> : <ChevronRight aria-hidden size={20} />}
            </button>
            <span className="demo-count">{i + 1} / {steps.length}</span>
            <button type="button" className="demo-btn exit" onClick={onExit} aria-label="End the demo"><X aria-hidden size={18} /></button>
          </div>
        </div>
      </section>
    </>
  );
}
