'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { send } from '@/lib/api';
import type { AiStatus as Status } from '@/lib/ai-server';
import { cn } from '@/lib/utils';

const LABELS: Record<Status['state'], string> = {
  on: 'AI is on',
  off: 'AI is off',
  starting: 'AI is starting…',
  stopping: 'AI is stopping…',
};

// Shows whether the local model is running, and turns it on or off.
export function AiStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const changing = status?.state === 'starting' || status?.state === 'stopping';

  useEffect(() => {
    const check = async () => {
      const { data } = await send<Status>('GET', '/api/ai');
      if (data) setStatus(data);
    };
    const first = setTimeout(check);
    const timer = setInterval(check, changing ? 1500 : 10_000);
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [changing]);

  async function power(on: boolean) {
    setBusy(true);
    const { data } = await send<Status>('POST', '/api/ai/power', { on });
    if (data) setStatus(data);
    setBusy(false);
  }

  const on = status?.state === 'on';

  return (
    <div className="space-y-1 border-t p-3 text-xs text-muted-foreground">
      <div className="flex h-7 items-center gap-2 text-sm text-foreground">
        <span
          className={cn(
            'size-2.5 shrink-0 rounded-full border border-foreground',
            on && 'bg-foreground',
            changing && 'animate-pulse bg-muted-foreground',
          )}
        />
        <span role="status" aria-label="AI status">
          {status ? LABELS[status.state] : 'Checking AI…'}
        </span>
        {status?.state === 'off' && (
          <Button size="sm" className="ml-auto" disabled={busy} onClick={() => power(true)}>
            Turn on
          </Button>
        )}
        {(on || status?.state === 'starting') && status.canStop && (
          <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => power(false)}>
            {on ? 'Turn off' : 'Cancel'}
          </Button>
        )}
      </div>
      {on && <p className="truncate">{status.model?.split('/').pop()}</p>}
      {on && !status.canStop && <p>Started outside the app, so stop it there.</p>}
      {status?.state === 'starting' && <p>This can take a minute. The first time also downloads the model.</p>}
      {status?.state === 'off' && status.error && (
        <p role="alert" className="break-words text-foreground">
          {status.error}
        </p>
      )}
    </div>
  );
}
