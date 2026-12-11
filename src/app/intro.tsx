'use client';
// Opening scene for the front page. A looping drawing: people leave the jail, cross a bridge Anchor built (one hanger
// for each of the first 14 days) and reach local programs, while a few plain points about the automation rotate.
// Space, Enter or the Log in button goes to sign in. Escape shows the welcome page. Skipped for reduced motion or /?intro=0.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import './intro.css';

const DAYS = 14;
const POINT_MS = 7000;
const POINTS = [
  { title: 'Texts that go out on their own', body: 'Reminders and check-ins reach every enrollee. No calls to make by hand.' },
  { title: 'Assigned by availability', body: 'Each person is matched to the case worker with the most room.' },
  { title: 'AI suggests the provider', body: 'It matches the services a person needs to open slots. A person reviews every match.' },
  { title: 'A resource board in every text', body: 'Food, buses, free Wi-Fi and the crisis line, kept current by the program.' },
  { title: 'Staff see who needs a person first', body: 'A priority list puts the “I need help now” replies at the top.' },
];

function useViewport() {
  return useSyncExternalStore(
    (cb) => { window.addEventListener('resize', cb); return () => window.removeEventListener('resize', cb); },
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => '1280x720',
  );
}

function geo(W: number, H: number) {
  const mobile = W < 700;
  const y0 = H * (mobile ? 0.72 : 0.74);
  const cl = W * (mobile ? 0.1 : 0.26), cr = W - cl, span = cr - cl, xc = (cl + cr) / 2;
  const hT = H * (mobile ? 0.17 : 0.24), yTop = y0 - hT, yMid = y0 - H * 0.07, half = span / 2;
  const cable = (x: number) => { const u = (x - xc) / half; return yTop + (yMid - yTop) * (1 - u * u); };
  const xs = Array.from({ length: DAYS }, (_, i) => cl + (span / DAYS) * (i + 0.5));
  return { mobile, y0, cl, cr, span, xc, yTop, cable, xs, tops: xs.map(cable) };
}

// The still parts of the scene (sky, glows, skyline, water, cliffs, towers, cable, deck) are painted once into a canvas
// whenever the window changes size. Everything that moves is plain HTML animated with transform and opacity, which the
// browser runs on its own, so the motion stays smooth even when the page is busy.
function Scene() {
  const [W, H] = useViewport().split('x').map(Number);
  const g = geo(W, H);
  const { mobile, y0, cl, cr, span, xs, tops } = g;
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { xc, yTop, cable } = geo(W, H);

    let gr: CanvasGradient = c.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#050c18'); gr.addColorStop(0.58, '#0a1a2e'); gr.addColorStop(1, '#0c2238');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);
    gr = c.createRadialGradient(xc, y0, 0, xc, y0, W * 0.55);
    gr.addColorStop(0, 'rgba(11,107,117,0.42)'); gr.addColorStop(1, 'rgba(11,107,117,0)');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);
    gr = c.createRadialGradient(cr + W * 0.04, y0, 0, cr + W * 0.04, y0, W * 0.28);
    gr.addColorStop(0, 'rgba(240,165,0,0.22)'); gr.addColorStop(1, 'rgba(240,165,0,0)');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);

    c.fillStyle = 'rgba(30,70,105,0.38)';
    const blocks: [number, number, number][] = [[0.0, 0.03, 0.05], [0.04, 0.025, 0.08], [0.07, 0.03, 0.04], [0.11, 0.02, 0.09],
      [0.14, 0.03, 0.06], [0.2, 0.025, 0.07], [0.23, 0.03, 0.045], [0.28, 0.02, 0.08], [0.34, 0.03, 0.05], [0.4, 0.025, 0.07],
      [0.46, 0.02, 0.05], [0.54, 0.03, 0.08], [0.6, 0.025, 0.06], [0.66, 0.03, 0.05], [0.72, 0.02, 0.075], [0.78, 0.03, 0.045],
      [0.84, 0.025, 0.06], [0.9, 0.03, 0.05]];
    for (const [fx, fw, fh] of blocks) {
      const h = H * fh * (mobile ? 1.5 : 2.1);
      c.fillRect(cl + span * fx * 1.08, y0 - h, span * fw, h);
    }
    const tower = (fx: number, n: number) => {
      const x = cl + span * fx; let y = y0;
      for (const [w, h] of [[0.05, 0.12], [0.034, 0.12], [0.02, 0.1]].slice(0, n)) {
        const ww = span * w, hh = H * h * (mobile ? 1.4 : 1.8);
        c.fillRect(x + (span * 0.05 - ww) / 2, y - hh, ww, hh); y -= hh;
      }
      c.fillRect(x + span * 0.025 - 1, y - H * 0.04, 2, H * 0.04);
    };
    tower(0.31, 3); tower(0.62, 2);

    c.lineWidth = 1;
    for (let i = 0; i < 7; i++) {
      const y = y0 + (H - y0) * (0.12 + i * 0.13);
      c.strokeStyle = `rgba(143,217,223,${0.11 - i * 0.012})`;
      c.beginPath();
      for (let x = cl; x <= cr; x += 16) {
        const yy = y + Math.sin(x * 0.012 + i) * (2 + i * 0.6);
        if (x === cl) c.moveTo(x, yy); else c.lineTo(x, yy);
      }
      c.stroke();
    }
    c.fillStyle = '#060e1b';
    c.beginPath(); c.moveTo(0, y0); c.lineTo(cl, y0); c.lineTo(cl + W * 0.012, y0 + H * 0.06); c.lineTo(cl + W * 0.006, H); c.lineTo(0, H); c.fill();
    c.beginPath(); c.moveTo(W, y0); c.lineTo(cr, y0); c.lineTo(cr - W * 0.012, y0 + H * 0.06); c.lineTo(cr - W * 0.006, H); c.lineTo(W, H); c.fill();
    c.strokeStyle = 'rgba(111,216,223,0.35)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, y0); c.lineTo(cl, y0); c.moveTo(cr, y0); c.lineTo(W, y0); c.stroke();
    c.strokeStyle = 'rgba(207,227,238,0.75)'; c.lineWidth = mobile ? 2 : 3;
    c.beginPath(); c.moveTo(cl, y0); c.lineTo(cl, yTop); c.moveTo(cr, y0); c.lineTo(cr, yTop); c.stroke();
    c.lineWidth = 1.6; c.strokeStyle = 'rgba(207,227,238,0.6)';
    c.beginPath(); c.moveTo(cl - W * 0.12, y0); c.lineTo(cl, yTop);
    for (let x = cl; x <= cr; x += 12) c.lineTo(x, cable(x));
    c.lineTo(cr, yTop); c.lineTo(cr + W * 0.12, y0); c.stroke();
    c.lineCap = 'round';
    for (const [w, a] of [[16, 0.07], [8, 0.14], [3, 0.9]] as const) {
      c.strokeStyle = `rgba(111,216,223,${a})`; c.lineWidth = w;
      c.beginPath(); c.moveTo(cl, y0); c.lineTo(cr, y0); c.stroke();
    }
    gr = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.5)');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);
  }, [W, H, mobile, y0, cl, cr, span]);

  const x0 = cl - W * 0.2, x1 = cr + W * 0.2;
  const cycle = [0, 1, 2, 3];
  return (
    <>
      <canvas ref={ref} className="intro-canvas" aria-hidden />
      <div className="intro-live" aria-hidden>
        {Array.from({ length: 26 }, (_, i) => (
          <i key={i} className="speck" style={{ left: `${(i * 37) % 100}%`, animationDuration: `${22 + ((i * 7) % 24)}s`, animationDelay: `-${(i * 5) % 30}s`, width: 2 + (i % 3), height: 2 + (i % 3) }} />
        ))}
        <div className="dawn" style={{ left: cr + W * 0.04 - W * 0.34, top: y0 - W * 0.34, width: W * 0.68, height: W * 0.68 }} />
        {xs.map((x, i) => {
          const delay = ((i / (DAYS - 1)) + 0.2) / 1.4 * 7 - 3.5;
          const st = { animationDelay: `${delay}s` };
          return (
            <div key={i} className="day" style={st}>
              <b className="hg" style={{ left: x - 1, top: tops[i], height: y0 - tops[i] }} />
              <b className="hr" style={{ left: x - 1, top: y0, height: (y0 - tops[i]) * 0.35 }} />
              <b className="hn" style={{ left: x - 4, top: y0 - 4 }} />
              {!mobile && <em className="hl" style={{ left: x - 14, top: y0 + 14, fontSize: Math.max(11, W * 0.0085) }}>{i + 1}</em>}
            </div>
          );
        })}
        {cycle.map((k) => (
          <div key={`r${k}`} className="ring" style={{ left: cr + W * 0.05 - 110, top: y0 - 31, animationDelay: `${-k * 3.75}s` }} />
        ))}
        {cycle.map((k) => (
          <div key={`w${k}`} className="walker" style={{ top: y0 - 12, animationDelay: `${-k * 3.75}s`, '--x0': `${x0}px`, '--x1': `${x1}px` } as React.CSSProperties}>
            <i className="trail" style={{ width: W * 0.11 }} /><i className="glow" /><i className="core" />
          </div>
        ))}
      </div>
    </>
  );
}

export function Intro() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState(0);

  const close = useCallback(() => setOpen(false), []);
  const login = useCallback(() => { setOpen(false); router.push('/login'); }, [router]);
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
    const timer = setInterval(() => setPoint((p) => (p + 1) % POINTS.length), POINT_MS);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); login(); }
      else if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(timer); window.removeEventListener('keydown', onKey); };
  }, [open, login, close]);

  const p = POINTS[point];
  return (
    <>
      <button type="button" className="intro-replay" onClick={replay}>Replay intro</button>
      {open && (
        <div className="intro" role="dialog" aria-label="Anchor introduction">
          <Scene />
          <div className="intro-grain" aria-hidden />
          <header className="intro-brand">
            <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="32" cy="12" r="6" /><path d="M32 18v36M20 28h24M10 40c2 10 11 15 22 15s20-5 22-15M5 44l5-5 5 5M49 44l5-5 5 5" />
            </svg>
            Anchor
          </header>
          <div className="intro-copy">
            <h1 className="intro-head">Bridging the gap between jail release and local capacity.</h1>
            <p className="intro-sub">Automation does the follow-up, so case workers can do the care.</p>
          </div>
          <p className="intro-shore left">Released from jail</p>
          <p className="intro-shore right">Treatment and case workers</p>
          <p className="intro-days">The first 14 days</p>
          <div className="intro-point" key={point}>
            <h2>{p.title}</h2>
            <p>{p.body}</p>
            <i style={{ animationDuration: `${POINT_MS}ms` }} />
          </div>
          <div className="intro-cta">
            <button type="button" onClick={login}>Log in</button>
            <span>or press Space</span>
          </div>
        </div>
      )}
    </>
  );
}
