import { useEffect, useRef, useState } from 'react';
import { formatCountdown } from './order-polling.js';

/** Live countdown to the server's expiresAt; calls onElapsed once when it reaches zero. */
export function Countdown({ deadline, onElapsed }: { deadline: string; onElapsed: () => void }) {
  const target = new Date(deadline).getTime();
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  const remaining = target - now;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (remaining <= 0 && !fired.current) {
      fired.current = true;
      onElapsed();
    }
  }, [remaining, onElapsed]);

  return (
    <span role="timer" className={`font-mono tabular-nums ${remaining < 60_000 ? 'text-rose-700' : ''}`}>
      {formatCountdown(remaining)}
    </span>
  );
}
