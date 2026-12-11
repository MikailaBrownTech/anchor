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

function Scene() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let W = 0, H = 0, raf = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      W = window.innerWidth; H = window.innerHeight;
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    // Slow rising specks, like spray off the lake.
    const specks = Array.from({ length: 70 }, (_, i) => ({
      x: ((i * 7919) % 1000) / 1000, y: ((i * 104729) % 1000) / 1000,
      r: 0.6 + ((i * 31) % 10) / 8, s: 0.004 + ((i * 17) % 10) / 2500, a: 0.15 + ((i * 13) % 10) / 22,
    }));
    // A faint skyline behind the bridge: simple blocks and two stepped towers.
    const blocks: [number, number, number][] = [[0.0, 0.03, 0.05], [0.04, 0.025, 0.08], [0.07, 0.03, 0.04], [0.11, 0.02, 0.09],
      [0.14, 0.03, 0.06], [0.2, 0.025, 0.07], [0.23, 0.03, 0.045], [0.28, 0.02, 0.08], [0.34, 0.03, 0.05], [0.4, 0.025, 0.07],
      [0.46, 0.02, 0.05], [0.54, 0.03, 0.08], [0.6, 0.025, 0.06], [0.66, 0.03, 0.05], [0.72, 0.02, 0.075], [0.78, 0.03, 0.045],
      [0.84, 0.025, 0.06], [0.9, 0.03, 0.05]];
    const start = performance.now();
    const draw = (now: number) => {
      const t = (now - start) / 1000;
      const mobile = W < 700;
      const y0 = H * (mobile ? 0.72 : 0.74);
      const cl = W * (mobile ? 0.1 : 0.26);
      const cr = W - cl;
      const span = cr - cl;
      const xc = (cl + cr) / 2;
      const hT = H * (mobile ? 0.17 : 0.24);
      ctx.clearRect(0, 0, W, H);

      // Glows: cool teal over the water, a low amber dawn on the far shore that swells as people arrive.
      let arrive = 0;
      const comets = [0, 1, 2, 3].map((k) => ((t + k * 3.75) % 15) / 15);
      for (const c of comets) arrive = Math.max(arrive, clamp(1 - Math.abs(c - 0.96) * 14));
      let g = ctx.createRadialGradient(xc, y0, 0, xc, y0, W * 0.55);
      g.addColorStop(0, 'rgba(11,107,117,0.42)'); g.addColorStop(1, 'rgba(11,107,117,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      g = ctx.createRadialGradient(cr + W * 0.04, y0, 0, cr + W * 0.04, y0, W * (0.28 + arrive * 0.08));
      g.addColorStop(0, `rgba(240,165,0,${0.22 + arrive * 0.2})`); g.addColorStop(1, 'rgba(240,165,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      // Skyline.
      ctx.fillStyle = 'rgba(30,70,105,0.38)';
      for (const [bx, bw, bh] of blocks) {
        const x = cl + span * bx * 1.08, w = span * bw, h = H * bh * (mobile ? 1.5 : 2.1);
        ctx.fillRect(x, y0 - h, w, h);
      }
      const tw = (fx: number, steps: number[]) => {
        let x = cl + span * fx, y = y0;
        for (const [w, h] of [[0.05, 0.12], [0.034, 0.12], [0.02, 0.1]].slice(0, steps.length)) {
          const ww = span * w, hh = H * h * (mobile ? 1.4 : 1.8);
          ctx.fillRect(x + (span * 0.05 - ww) / 2, y - hh, ww, hh); y -= hh;
        }
        ctx.fillRect(x + span * 0.025 - 1, y - H * 0.04, 2, H * 0.04);
      };
      tw(0.31, [1, 1, 1]); tw(0.62, [1, 1]);

      // Water: slow lines and a faint reflection of the bridge.
      ctx.lineWidth = 1;
      for (let i = 0; i < 7; i++) {
        const y = y0 + (H - y0) * (0.12 + i * 0.13);
        ctx.strokeStyle = `rgba(143,217,223,${0.11 - i * 0.012})`;
        ctx.beginPath();
        for (let x = cl; x <= cr; x += 14) {
          const yy = y + Math.sin(x * 0.012 + t * (0.6 + i * 0.08) + i) * (2 + i * 0.6);
          if (x === cl) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }

      // Cliffs.
      ctx.fillStyle = '#060e1b';
      ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(cl, y0); ctx.lineTo(cl + W * 0.012, y0 + H * 0.06); ctx.lineTo(cl + W * 0.006, H); ctx.lineTo(0, H); ctx.fill();
      ctx.beginPath(); ctx.moveTo(W, y0); ctx.lineTo(cr, y0); ctx.lineTo(cr - W * 0.012, y0 + H * 0.06); ctx.lineTo(cr - W * 0.006, H); ctx.lineTo(W, H); ctx.fill();
      ctx.strokeStyle = 'rgba(111,216,223,0.35)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(cl, y0); ctx.moveTo(cr, y0); ctx.lineTo(W, y0); ctx.stroke();

      // Towers, main cable and the 14 hangers.
      const yTop = y0 - hT, yMid = y0 - H * 0.07, half = span / 2;
      const cable = (x: number) => { const u = (x - xc) / half; return yTop + (yMid - yTop) * (1 - u * u); };
      ctx.strokeStyle = 'rgba(207,227,238,0.75)'; ctx.lineWidth = mobile ? 2 : 3;
      ctx.beginPath(); ctx.moveTo(cl, y0); ctx.lineTo(cl, yTop); ctx.moveTo(cr, y0); ctx.lineTo(cr, yTop); ctx.stroke();
      ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(207,227,238,0.6)';
      ctx.beginPath(); ctx.moveTo(cl - W * 0.12, y0); ctx.lineTo(cl, yTop);
      for (let x = cl; x <= cr; x += 8) ctx.lineTo(x, cable(x));
      ctx.lineTo(cr, yTop); ctx.lineTo(cr + W * 0.12, y0); ctx.stroke();
      const phase = ((t % 7) / 7) * 1.4 - 0.2;
      ctx.textAlign = 'center';
      for (let i = 0; i < DAYS; i++) {
        const x = cl + (span / DAYS) * (i + 0.5);
        const b = clamp(1 - Math.abs(phase - i / (DAYS - 1)) * 4.5);
        const top = cable(x);
        const grad = ctx.createLinearGradient(0, top, 0, y0);
        grad.addColorStop(0, `rgba(143,217,223,${0.18 + b * 0.5})`); grad.addColorStop(1, `rgba(111,216,223,${0.3 + b * 0.7})`);
        ctx.strokeStyle = grad; ctx.lineWidth = 1.5 + b * 1.5;
        ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, y0); ctx.stroke();
        // reflection
        ctx.strokeStyle = `rgba(111,216,223,${0.05 + b * 0.18})`; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + (y0 - top) * 0.35); ctx.stroke();
        ctx.fillStyle = `rgba(111,216,223,${0.5 + b * 0.5})`;
        ctx.beginPath(); ctx.arc(x, y0, 3 + b * 3, 0, 6.3); ctx.fill();
        if (!mobile) {
          ctx.font = `600 ${Math.max(11, W * 0.0085)}px ui-sans-serif, system-ui, sans-serif`;
          ctx.fillStyle = `rgba(207,227,238,${0.35 + b * 0.55})`;
          ctx.fillText(String(i + 1), x, y0 + 26);
        }
      }
      // Deck.
      ctx.strokeStyle = 'rgba(111,216,223,0.9)'; ctx.lineWidth = 3;
      ctx.shadowColor = 'rgba(111,216,223,0.7)'; ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.moveTo(cl, y0); ctx.lineTo(cr, y0); ctx.stroke();
      ctx.shadowBlur = 0;

      // People crossing: a glowing head with a fading trail.
      for (const c of comets) {
        const x = cl - W * 0.2 + (span + W * 0.4) * c;
        const a = clamp(Math.min(c / 0.06, (1 - c) / 0.06));
        const y = y0 - 12 - Math.abs(Math.sin(c * 95)) * 4;
        const trail = W * 0.11;
        const tg = ctx.createLinearGradient(x - trail, 0, x, 0);
        tg.addColorStop(0, 'rgba(111,216,223,0)'); tg.addColorStop(1, `rgba(111,216,223,${0.85 * a})`);
        ctx.strokeStyle = tg; ctx.lineWidth = 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x - trail, y0 - 12); ctx.lineTo(x, y0 - 12); ctx.stroke();
        const hg = ctx.createRadialGradient(x, y, 0, x, y, 30);
        hg.addColorStop(0, `rgba(255,255,255,${0.9 * a})`); hg.addColorStop(0.25, `rgba(143,217,223,${0.5 * a})`); hg.addColorStop(1, 'rgba(143,217,223,0)');
        ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, y, 30, 0, 6.3); ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.beginPath(); ctx.arc(x, y, 5.5, 0, 6.3); ctx.fill();
        if (c > 0.9 && c < 1) {
          const k = (c - 0.9) / 0.1;
          ctx.strokeStyle = `rgba(240,165,0,${0.7 * (1 - k)})`; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.ellipse(cr + W * 0.05, y0, 20 + k * 110, (20 + k * 110) * 0.28, 0, 0, 6.3); ctx.stroke();
        }
      }

      // Specks.
      for (const s of specks) {
        const yy = ((s.y - t * s.s * 3) % 1 + 1) % 1;
        ctx.fillStyle = `rgba(143,217,223,${s.a})`;
        ctx.beginPath(); ctx.arc(s.x * W, yy * H, s.r, 0, 6.3); ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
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
