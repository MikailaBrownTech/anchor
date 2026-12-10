import Link from 'next/link';
import { LogIn, Smartphone } from 'lucide-react';
import { simEnabled } from '@/lib/sim';
import { AuthFrame } from './auth-frame';
import { Intro } from './intro';

export default function Home() {
  return (
    <AuthFrame>
      <Intro />
      <h1>Welcome</h1>
      <p><Link className="btn wide" href="/login"><LogIn aria-hidden size={18} /> Staff sign in</Link></p>
      {simEnabled() && (
        <p><Link className="btn alt wide" href="/sim"><Smartphone aria-hidden size={18} /> Phone simulator (demo only)</Link></p>
      )}
      <p className="info"><b>Emergency: 911.</b> Crisis help: call, chat or text 988. Resources: call 211.</p>
    </AuthFrame>
  );
}
