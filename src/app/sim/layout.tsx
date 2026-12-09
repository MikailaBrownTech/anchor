import type { ReactNode } from 'react';
import './sim.css';

export default function SimulatorLayout({ children }: { children: ReactNode }) {
  return <main className="simpage">{children}</main>;
}
