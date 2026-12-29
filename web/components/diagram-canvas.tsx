'use client';

import '@/lib/excalidraw-assets';
import { Excalidraw, hashElementsVersion } from '@excalidraw/excalidraw';
import type { ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Diagram } from '@/lib/types';

type Props = {
  diagram: Diagram;
  onChange: (diagram: Diagram) => void;
  onClose: () => void;
};

// A full-screen Excalidraw editor for one diagram.
export default function DiagramCanvas({ diagram, onChange, onClose }: Props) {
  const [name, setName] = useState(diagram.name);
  const [initialData] = useState(
    () =>
      ({
        elements: diagram.elements,
        appState: { viewBackgroundColor: diagram.background },
        files: diagram.files,
        scrollToContent: true,
      }) as ExcalidrawInitialDataState,
  );
  const latest = useRef(diagram);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Excalidraw also calls onChange for cursor moves and selection. Only real changes count.
  const lastVersion = useRef<string | null>(null);

  function change(changes: Partial<Diagram>) {
    latest.current = { ...latest.current, ...changes };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      onChange(latest.current);
    }, 400);
  }

  function close() {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
      onChange(latest.current);
    }
    onClose();
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div role="dialog" aria-label="Diagram editor" className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex items-center gap-2 border-b p-2">
        <Input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            change({ name: event.target.value });
          }}
          aria-label="Diagram name"
          className="max-w-xs"
        />
        <Button className="ml-auto" onClick={close}>
          Done
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <Excalidraw
          autoFocus
          initialData={initialData}
          onChange={(all, appState, allFiles) => {
            const elements = all.filter((element) => !element.isDeleted);
            const files = Object.fromEntries(
              elements.flatMap((element) =>
                element.type === 'image' && element.fileId && allFiles[element.fileId]
                  ? [[element.fileId, allFiles[element.fileId]]]
                  : [],
              ),
            );
            const background = appState.viewBackgroundColor;
            const version = [hashElementsVersion(elements), elements.length, background, ...Object.keys(files)].join();
            if (lastVersion.current !== null && lastVersion.current !== version) {
              change({ elements, files, background });
            }
            lastVersion.current = version;
          }}
        />
      </div>
    </div>
  );
}
