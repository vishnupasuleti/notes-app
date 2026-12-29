'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { AiAction } from '@/lib/ai-prompts';
import { improvePieces, type Change, type Piece } from '@/lib/improve';
import { markNewWords } from '@/lib/word-diff';

export type ImproveTarget = {
  label: string; // "selection" or "whole note"
  pieces: (action: AiAction) => Piece[];
};

type Props = {
  target: ImproveTarget;
  onAccept: (changes: Change[]) => void;
  onClose: () => void;
};

const ACTIONS: { action: AiAction; name: string; hint: string }[] = [
  { action: 'grammar', name: 'Fix grammar', hint: 'Corrects mistakes and changes as little as possible' },
  { action: 'rewrite', name: 'Rewrite clearly', hint: 'Easier to read, same meaning' },
  { action: 'format', name: 'Format', hint: 'Turns text into lists and paragraphs' },
];

type State =
  | { step: 'choose'; error?: string }
  | { step: 'working'; done: number; total: number }
  | { step: 'review'; changes: Change[]; skipped: string[] };

export function ImproveDialog({ target, onAccept, onClose }: Props) {
  const [state, setState] = useState<State>({ step: 'choose' });
  const request = useRef<AbortController>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function start(action: AiAction) {
    const pieces = target.pieces(action);
    if (pieces.length === 0) {
      setState({ step: 'choose', error: 'There is no text to improve here.' });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setState({ step: 'working', done: 0, total: pieces.length });
    const { changes, error } = await improvePieces(
      action,
      pieces,
      (done) => !controller.signal.aborted && setState({ step: 'working', done, total: pieces.length }),
      controller.signal,
    );
    if (controller.signal.aborted) return;
    if (error) setState({ step: 'choose', error });
    // Results that look wrong start unticked, so they are never applied by accident.
    else setState({ step: 'review', changes, skipped: changes.filter((c) => c.problem).map((c) => c.piece.id) });
  }

  function toggle(id: string) {
    if (state.step !== 'review') return;
    const skipped = state.skipped.includes(id)
      ? state.skipped.filter((item) => item !== id)
      : [...state.skipped, id];
    setState({ ...state, skipped });
  }

  const chosen = state.step === 'review' ? state.changes.filter((c) => !state.skipped.includes(c.piece.id)) : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
        <DialogTitle>Improve {target.label}</DialogTitle>
        <DialogDescription>
          {state.step === 'review'
            ? 'Check the changes. New or changed words are underlined.'
            : 'Uses the AI model on this computer. Diagrams, code and tables are left alone.'}
        </DialogDescription>

        {state.step === 'choose' && (
          <>
            {state.error && <p role="alert">{state.error}</p>}
            <div className="grid gap-2 sm:grid-cols-3">
              {ACTIONS.map(({ action, name, hint }) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => start(action)}
                  className="rounded-lg border p-4 text-left hover:bg-muted"
                >
                  <span className="block font-medium">{name}</span>
                  <span className="text-sm text-muted-foreground">{hint}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {state.step === 'working' && (
          <p role="status">
            Working… {state.done} of {state.total}
          </p>
        )}

        {state.step === 'review' && (
          <>
            {state.changes.length === 0 && <p>Nothing to change. It already looks good.</p>}
            <ul className="min-h-0 space-y-3 overflow-y-auto">
              {state.changes.map(({ piece, after, problem }) => (
                <li key={piece.id} className="rounded-lg border p-3">
                  <label className="flex items-center gap-2 pb-2 text-sm">
                    <input
                      type="checkbox"
                      className="accent-foreground"
                      checked={!state.skipped.includes(piece.id)}
                      onChange={() => toggle(piece.id)}
                    />
                    Use this change
                    {problem && <strong className="font-medium">Check this one: {problem}</strong>}
                  </label>
                  <div className="grid gap-3 text-sm whitespace-pre-wrap sm:grid-cols-2">
                    <div className="min-w-0 break-words text-muted-foreground">{piece.text}</div>
                    <div className="min-w-0 break-words">
                      {markNewWords(piece.text, after).map((part, index) =>
                        part.changed ? (
                          <ins key={index} className="font-medium underline underline-offset-2">
                            {part.text}
                          </ins>
                        ) : (
                          part.text
                        ),
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                {state.changes.length === 0 ? 'Close' : 'Discard'}
              </Button>
              {state.changes.length > 0 && (
                <Button disabled={chosen.length === 0} onClick={() => onAccept(chosen)}>
                  Accept {chosen.length} of {state.changes.length}
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
