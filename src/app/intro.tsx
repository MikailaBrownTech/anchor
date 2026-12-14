'use client';
// Opening slideshow for the front page, one slide for each part of the talk. Arrow keys or Space move through it, the
// Log in button (top right) leaves it for sign in, and Escape shows the plain welcome page. Open /?intro=0 to skip it.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ClipboardList, MessageSquare, Sparkles, UserCheck } from 'lucide-react';
import './intro.css';

const AQUA = '#6fd8df';
const SOFT = '#cfe3ee';

function BagArt() {
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label="A clear property bag with a phone, a bus pass and folded clothes">
      <path d="M150 96q50-56 100 0" fill="none" stroke={AQUA} strokeWidth="5" strokeLinecap="round" />
      <rect x="64" y="96" width="272" height="264" rx="28" fill="rgb(111 216 223 / 7%)" stroke={AQUA} strokeWidth="5" />
      <rect x="104" y="140" width="64" height="116" rx="12" fill="none" stroke={SOFT} strokeWidth="4" />
      <circle cx="136" cy="238" r="4" fill={SOFT} />
      <rect x="196" y="160" width="112" height="68" rx="10" fill="none" stroke="#f0a500" strokeWidth="4" />
      <path d="M196 184h112M216 208h36" stroke="#f0a500" strokeWidth="4" strokeLinecap="round" />
      <rect x="104" y="288" width="204" height="44" rx="8" fill="none" stroke={SOFT} strokeWidth="4" />
      <path d="M104 310h204" stroke={SOFT} strokeWidth="3" />
    </svg>
  );
}

function SkylineArt() {
  const blocks: [number, number, number][] = [[10, 40, 90], [56, 34, 140], [96, 44, 110], [146, 30, 190], [182, 40, 130], [228, 52, 100], [286, 34, 160], [326, 44, 120], [32, 20, 60]];
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label="A stylized skyline above the lake">
      <g fill="rgb(111 216 223 / 16%)" stroke={AQUA} strokeWidth="3">
        {blocks.map(([x, w, h], i) => <rect key={i} x={x} y={300 - h} width={w} height={h} />)}
        <rect x="150" y="70" width="22" height="40" />
        <path d="M161 40v30" fill="none" />
      </g>
      <path d="M0 300h400" stroke={AQUA} strokeWidth="4" />
      {[324, 344, 364].map((y, i) => (
        <path key={y} d={`M10 ${y}q25 -12 50 0t50 0t50 0t50 0t50 0t50 0t50 0t50 0`} fill="none" stroke="rgb(143 217 223 / 35%)" strokeWidth="3" opacity={1 - i * 0.25} />
      ))}
    </svg>
  );
}

function GapArt() {
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label="Two cliffs with a gap between them">
      <path d="M0 220h130l16 40-6 140H0z" fill="rgb(111 216 223 / 12%)" stroke={AQUA} strokeWidth="4" />
      <path d="M400 220H270l-16 40 6 140h140z" fill="rgb(240 165 0 / 12%)" stroke="#f0a500" strokeWidth="4" />
      <circle cx="104" cy="196" r="14" fill="#fff" />
      <circle cx="104" cy="196" r="28" fill="none" stroke={AQUA} strokeWidth="3" opacity="0.5" />
      <path d="M170 150q30-34 60 0" fill="none" stroke={SOFT} strokeWidth="3" strokeDasharray="6 8" />
      <text x="70" y="316" textAnchor="middle" fill={SOFT} fontSize="22" fontWeight="600">Released</text>
      <text x="332" y="302" textAnchor="middle" fill="#ffd479" fontSize="22" fontWeight="600">Programs</text>
      <text x="332" y="330" textAnchor="middle" fill="#ffd479" fontSize="22" fontWeight="600">at capacity</text>
    </svg>
  );
}

function DaysArt() {
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label="Fourteen days laid out in two rows of seven">
      {Array.from({ length: 14 }, (_, i) => {
        const x = 16 + (i % 7) * 52, y = 120 + Math.floor(i / 7) * 80;
        return (
          <g key={i}>
            <rect x={x} y={y} width="44" height="64" rx="8" fill="none" stroke={i < 3 ? '#f0a500' : AQUA} strokeWidth="3" opacity={i < 3 ? 1 : 0.55} />
            <text x={x + 22} y={y + 38} textAnchor="middle" fill={SOFT} fontSize="18" fontWeight="700">{i + 1}</text>
          </g>
        );
      })}
      <text x="16" y="92" fill="#ffd479" fontSize="19" fontWeight="700">The first two weeks carry the highest risk</text>
    </svg>
  );
}

function PhoneArt() {
  return (
    <svg viewBox="0 0 400 420" role="img" aria-label="A text conversation: a check-in, a reply of 2 and a follow-up">
      <rect x="80" y="10" width="240" height="400" rx="34" fill="rgb(255 255 255 / 4%)" stroke={SOFT} strokeWidth="4" />
      <rect x="100" y="60" width="204" height="86" rx="16" fill="#fff" />
      <text x="114" y="88" fill="#0c1e33" fontSize="15" fontWeight="600">How are you today?</text>
      <text x="114" y="110" fill="#3b4b5c" fontSize="13">1 = OK, 2 = struggling,</text>
      <text x="114" y="128" fill="#3b4b5c" fontSize="13">3 = need help now</text>
      <rect x="252" y="164" width="52" height="40" rx="14" fill="#f0a500" />
      <text x="278" y="191" textAnchor="middle" fill="#0c1e33" fontSize="20" fontWeight="800">2</text>
      <rect x="100" y="222" width="204" height="64" rx="16" fill="#fff" />
      <text x="114" y="250" fill="#0c1e33" fontSize="14" fontWeight="600">Thanks for telling me.</text>
      <text x="114" y="270" fill="#0c1e33" fontSize="13" fontWeight="600">A person will call you today.</text>
    </svg>
  );
}

function BridgeArt() {
  const xs = Array.from({ length: 14 }, (_, i) => 52 + (296 / 14) * (i + 0.5));
  const top = (x: number) => { const t = (x - 52) / 296; return 100 + 240 * t * (1 - t); };
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label="A bridge across the gap, one hanger for each of the 14 days">
      <path d="M0 250h52l8 30-3 120H0z" fill="rgb(111 216 223 / 12%)" stroke={AQUA} strokeWidth="3" />
      <path d="M400 250h-52l-8 30 3 120h57z" fill="rgb(240 165 0 / 12%)" stroke="#f0a500" strokeWidth="3" />
      <path d="M52 250V100M348 250V100" stroke={SOFT} strokeWidth="4" />
      <path d="M0 250L52 100Q200 220 348 100L400 250" fill="none" stroke={SOFT} strokeWidth="2.5" />
      {xs.map((x) => <path key={x} d={`M${x} ${top(x)}V250`} stroke={AQUA} strokeWidth="2" opacity="0.8" />)}
      <path d="M52 250h296" stroke={AQUA} strokeWidth="5" strokeLinecap="round" />
      <circle cx="250" cy="236" r="9" fill="#fff" /><circle cx="250" cy="236" r="20" fill="none" stroke={AQUA} opacity="0.5" strokeWidth="2.5" />
    </svg>
  );
}

const STEPS = [
  { icon: MessageSquare, title: 'Joins by text', body: 'Scan the START card, reply YES, share a name, and say what help is needed.' },
  { icon: UserCheck, title: 'Assigned by availability', body: 'The case worker with the most room gets the new enrollee. In the demo: Darius.' },
  { icon: Sparkles, title: 'AI suggests a provider', body: 'It suggests providers that may fit. Darius reviews and decides.' },
  { icon: ClipboardList, title: 'Resource board, one text away', body: 'Food, shelter and crisis help, kept current by the program.' },
];

type Slide = { key: string; title: ReactNode; body?: ReactNode; art?: ReactNode; note?: string };
const SLIDES: Slide[] = [
  {
    key: 'open',
    title: <>“We need something.”<br /><span className="soft">“They do nothing here. Nothing.”</span></>,
    body: 'Reamus Belcher, after release from the Cuyahoga County Jail. People leave with donated clothes, a bus pass and a phone, and nothing that connects them to treatment.',
    note: 'The Marshall Project, 2023 and 2024',
    art: <BagArt />,
  },
  {
    key: 'cleveland',
    title: 'Cuyahoga County has a treatment problem, and it starts at the jail door.',
    body: 'MetroHealth administrators estimate about half of the jail population has a serious mental illness, a substance use disorder, or both. The county recorded 363 overdose deaths in 2025, down from 635 in 2023.',
    note: 'Center for Community Solutions; Cuyahoga County Medical Examiner',
    art: <SkylineArt />,
  },
  {
    key: 'problem',
    title: 'The real problem is the gap between jail release and local capacity.',
    body: 'The programs exist. They are short-staffed, stretched thin, and out of hours to reach everyone. Someone is released, needs care now, and no one has the time to call.',
    note: 'Ideastream, 2022',
    art: <GapArt />,
  },
  {
    key: 'cost',
    title: 'The first two weeks decide the most.',
    body: 'Risk of overdose death can be up to 40 times higher after release. Jessica McMullen, 25, died less than ten days after an early release in Franklin County.',
    note: 'PBS; WOSU, 2019',
    art: <DaysArt />,
  },
  {
    key: 'idea',
    title: 'Anchor closes the gap with automation.',
    body: 'Text-first follow-through that sends reminders and check-ins on its own, so case workers spend their hours on the people who need a person.',
    art: <PhoneArt />,
  },
  {
    key: 'how',
    title: 'How it works',
    art: (
      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.title}>
            <s.icon aria-hidden size={28} />
            <div><b>{s.title}</b><span>{s.body}</span></div>
          </li>
        ))}
      </ol>
    ),
  },
  {
    key: 'close',
    title: 'Help people reach their next step.',
    body: 'Anchor bridges the gap between jail release and the capacity we have here, using automation, so no one walks through it alone.',
    art: <BridgeArt />,
  },
];

export function Intro() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);

  const close = useCallback(() => setOpen(false), []);
  const login = useCallback(() => { setOpen(false); router.push('/login'); }, [router]);
  const show = useCallback(() => { setN(0); setOpen(true); }, []);
  const next = useCallback(() => setN((i) => Math.min(SLIDES.length - 1, i + 1)), []);
  const prev = useCallback(() => setN((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('intro') === '0') return;
    const t = setTimeout(() => setOpen(true), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); prev(); }
      else if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, next, prev, close]);

  const s = SLIDES[n];
  return (
    <>
      <button type="button" className="intro-replay" onClick={show}>Show slides</button>
      {open && (
        <div className="deck" role="dialog" aria-label="Anchor introduction slides">
          <header className="deck-top">
            <span className="deck-brand">
              <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="32" cy="12" r="6" /><path d="M32 18v36M20 28h24M10 40c2 10 11 15 22 15s20-5 22-15M5 44l5-5 5 5M49 44l5-5 5 5" />
              </svg>
              Anchor
            </span>
            <button type="button" className="deck-login" onClick={login}>Log in</button>
          </header>
          <section className={`slide ${s.key === 'how' ? 'wide' : ''}`} key={s.key}>
            <div className="slide-text">
              <h1>{s.title}</h1>
              {s.body && <p>{s.body}</p>}
              {s.note && <small>{s.note}</small>}
            </div>
            <div className="slide-art">{s.art}</div>
          </section>
          <footer className="deck-nav">
            <button type="button" onClick={prev} disabled={n === 0} aria-label="Previous slide">Back</button>
            <span className="deck-dots">
              {SLIDES.map((d, i) => (
                <button key={d.key} type="button" className={i === n ? 'on' : ''} onClick={() => setN(i)} aria-label={`Slide ${i + 1}`} />
              ))}
            </span>
            {n < SLIDES.length - 1
              ? <button type="button" onClick={next}>Next</button>
              : <button type="button" className="go" onClick={login}>Log in</button>}
          </footer>
        </div>
      )}
    </>
  );
}
