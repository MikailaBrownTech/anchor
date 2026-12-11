'use client';
// Opening scene for the front page. A looping drawing: people leave the jail, cross a bridge Anchor built (one hanger
// for each of the first 14 days) and reach local programs, while a few plain points about the automation rotate.
// Space, Enter or the Log in button goes to sign in. Escape shows the welcome page. Skipped for reduced motion or /?intro=0.
import { useCallback, useEffect, useRef, useState } from 'react';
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

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

function sprite(size: number, stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  if (x) {
    const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) g.addColorStop(o, col);
    x.fillStyle = g; x.fillRect(0, 0, size, size);
  }
  return c;
}

// The scene is drawn in two parts. Everything that never moves (sky, glows, skyline, water, cliffs, towers, cable) is
// painted once into a backdrop whenever the window changes size. Each frame then copies the backdrop and draws only
// the moving parts: the 14 hangers, the people crossing, the arrival glow and the specks. That keeps the loop smooth.
function Scene() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    const head = sprite(96, [[0, 'rgba(255,255,255,0.95)'], [0.2, 'rgba(143,217,223,0.55)'], [1, 'rgba(143,217,223,0)']]);
    const dawn = sprite(256, [[0, 'rgba(240,165,0,1)'], [1, 'rgba(240,165,0,0)']]);
    const trailC = document.createElement('canvas');
    trailC.width = 256; trailC.height = 4;
    const tx = trailC.getContext('2d');
    if (tx) {
      const g = tx.createLinearGradient(0, 0, 256, 0);
      g.addColorStop(0, 'rgba(111,216,223,0)'); g.addColorStop(1, 'rgba(111,216,223,0.9)');
      tx.fillStyle = g; tx.fillRect(0, 0, 256, 4);
    }
    const backdrop = document.createElement('canvas');
    const bx = backdrop.getContext('2d');
    if (!bx) return;

    let W = 0, H = 0, raf = 0;
    let y0 = 0, cl = 0, cr = 0, span = 0, mobile = false;
    let xs: number[] = [], tops: number[] = [];
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const build = () => {
      W = window.innerWidth; H = window.innerHeight;
      canvas.width = backdrop.width = Math.round(W * dpr);
      canvas.height = backdrop.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mobile = W < 700;
      y0 = H * (mobile ? 0.72 : 0.74);
      cl = W * (mobile ? 0.1 : 0.26); cr = W - cl; span = cr - cl;
      const xc = (cl + cr) / 2, hT = H * (mobile ? 0.17 : 0.24), yTop = y0 - hT, yMid = y0 - H * 0.07, half = span / 2;
      const cable = (x: number) => { const u = (x - xc) / half; return yTop + (yMid - yTop) * (1 - u * u); };
      xs = Array.from({ length: DAYS }, (_, i) => cl + (span / DAYS) * (i + 0.5));
      tops = xs.map(cable);

      const c = bx;
      let g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#050c18'); g.addColorStop(0.58, '#0a1a2e'); g.addColorStop(1, '#0c2238');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      g = c.createRadialGradient(xc, y0, 0, xc, y0, W * 0.55);
      g.addColorStop(0, 'rgba(11,107,117,0.42)'); g.addColorStop(1, 'rgba(11,107,117,0)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      g = c.createRadialGradient(cr + W * 0.04, y0, 0, cr + W * 0.04, y0, W * 0.28);
      g.addColorStop(0, 'rgba(240,165,0,0.22)'); g.addColorStop(1, 'rgba(240,165,0,0)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);

      // Skyline: blocks and two stepped towers.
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

      // Water lines (still) with a soft ripple shape.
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
      // Cliffs.
      c.fillStyle = '#060e1b';
      c.beginPath(); c.moveTo(0, y0); c.lineTo(cl, y0); c.lineTo(cl + W * 0.012, y0 + H * 0.06); c.lineTo(cl + W * 0.006, H); c.lineTo(0, H); c.fill();
      c.beginPath(); c.moveTo(W, y0); c.lineTo(cr, y0); c.lineTo(cr - W * 0.012, y0 + H * 0.06); c.lineTo(cr - W * 0.006, H); c.lineTo(W, H); c.fill();
      c.strokeStyle = 'rgba(111,216,223,0.35)'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(0, y0); c.lineTo(cl, y0); c.moveTo(cr, y0); c.lineTo(W, y0); c.stroke();
      // Towers and main cable.
      c.strokeStyle = 'rgba(207,227,238,0.75)'; c.lineWidth = mobile ? 2 : 3;
      c.beginPath(); c.moveTo(cl, y0); c.lineTo(cl, yTop); c.moveTo(cr, y0); c.lineTo(cr, yTop); c.stroke();
      c.lineWidth = 1.6; c.strokeStyle = 'rgba(207,227,238,0.6)';
      c.beginPath(); c.moveTo(cl - W * 0.12, y0); c.lineTo(cl, yTop);
      for (let x = cl; x <= cr; x += 12) c.lineTo(x, cable(x));
      c.lineTo(cr, yTop); c.lineTo(cr + W * 0.12, y0); c.stroke();
      // Deck with a soft glow made from three strokes (no blur filter).
      c.lineCap = 'round';
      for (const [w, a] of [[16, 0.07], [8, 0.14], [3, 0.9]] as const) {
        c.strokeStyle = `rgba(111,216,223,${a})`; c.lineWidth = w;
        c.beginPath(); c.moveTo(cl, y0); c.lineTo(cr, y0); c.stroke();
      }
      // Vignette.
      g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    };
    build();
    window.addEventListener('resize', build);

    const specks = Array.from({ length: 60 }, (_, i) => ({
      x: ((i * 7919) % 1000) / 1000, y: ((i * 104729) % 1000) / 1000,
      r: 1 + ((i * 31) % 10) / 6, s: 0.004 + ((i * 17) % 10) / 2500, a: 0.15 + ((i * 13) % 10) / 22,
    }));
    const start = performance.now();
    const draw = (now: number) => {
      const t = (now - start) / 1000;
      ctx.globalAlpha = 1;
      ctx.drawImage(backdrop, 0, 0, W, H);

      const comets = [0, 1, 2, 3].map((k) => ((t + k * 3.75) % 15) / 15);
      let arrive = 0;
      for (const c of comets) arrive = Math.max(arrive, clamp(1 - Math.abs(c - 0.96) * 14));
      if (arrive > 0.01) {
        ctx.globalAlpha = arrive * 0.5;
        const r = W * 0.34;
        ctx.drawImage(dawn, cr + W * 0.04 - r, y0 - r, r * 2, r * 2);
        ctx.globalAlpha = 1;
      }

      // Hangers: one for each of the first 14 days. A wave of light runs left to right.
      const phase = ((t % 7) / 7) * 1.4 - 0.2;
      const fs = Math.max(11, W * 0.0085);
      ctx.textAlign = 'center'; ctx.font = `600 ${fs}px ui-sans-serif, system-ui, sans-serif`; ctx.lineCap = 'butt';
      for (let i = 0; i < DAYS; i++) {
        const x = xs[i], top = tops[i];
        const b = clamp(1 - Math.abs(phase - i / (DAYS - 1)) * 4.5);
        ctx.strokeStyle = `rgba(111,216,223,${0.22 + b * 0.75})`; ctx.lineWidth = 1.5 + b * 1.5;
        ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, y0);
        ctx.moveTo(x, y0); ctx.lineTo(x, y0 + (y0 - top) * 0.35); ctx.stroke();
        ctx.fillStyle = `rgba(111,216,223,${0.5 + b * 0.5})`;
        ctx.beginPath(); ctx.arc(x, y0, 3 + b * 3, 0, 6.3); ctx.fill();
        if (!mobile) { ctx.fillStyle = `rgba(207,227,238,${0.35 + b * 0.55})`; ctx.fillText(String(i + 1), x, y0 + 26); }
      }

      // People crossing, each with a trail and a soft head.
      const trail = W * 0.11;
      for (const [k, c] of comets.entries()) {
        const x = cl - W * 0.2 + (span + W * 0.4) * c;
        const a = clamp(Math.min(c / 0.06, (1 - c) / 0.06));
        const y = y0 - 12 - Math.sin(t * 2 + k * 1.7) * 1.5;
        ctx.globalAlpha = a;
        ctx.drawImage(trailC, x - trail, y - 2, trail, 4);
        ctx.drawImage(head, x - 30, y - 30, 60, 60);
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 5.5, 0, 6.3); ctx.fill();
        ctx.globalAlpha = 1;
        if (c > 0.9 && c < 1) {
          const k = (c - 0.9) / 0.1;
          ctx.strokeStyle = `rgba(240,165,0,${0.7 * (1 - k)})`; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(cr + W * 0.05, y0, 20 + k * 110, (20 + k * 110) * 0.28, 0, 0, 6.3); ctx.stroke();
        }
      }

      // Specks drifting up.
      ctx.fillStyle = '#8fd9df';
      for (const sp of specks) {
        const yy = (((sp.y - t * sp.s * 3) % 1) + 1) % 1;
        ctx.globalAlpha = sp.a;
        ctx.fillRect(sp.x * W, yy * H, sp.r * 1.6, sp.r * 1.6);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', build); };
  }, []);
  return <canvas ref={ref} className="intro-canvas" aria-hidden />;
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
