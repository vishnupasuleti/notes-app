'use client';

import '@/lib/excalidraw-assets';
import { exportToSvg } from '@excalidraw/excalidraw';
import { useEffect, useState } from 'react';
import type { Diagram } from '@/lib/types';

// A static picture of a diagram, much lighter than a live canvas.
export default function DiagramImage({ diagram }: { diagram: Diagram }) {
  const { elements, background, files, name } = diagram;
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (elements.length === 0) return;
    let current = true;
    let created = '';
    exportToSvg({
      elements,
      files,
      appState: { exportBackground: true, viewBackgroundColor: background },
    })
      .then((svg: SVGSVGElement) => {
        if (!current) return;
        created = URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' }));
        setUrl(created);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [elements, background, files]);

  if (elements.length === 0 || failed) {
    return (
      <p className="p-8 text-center text-sm text-muted-foreground">
        {failed ? 'This diagram could not be drawn.' : 'Empty diagram'}
      </p>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- a local blob, nothing to optimise
  return url ? <img src={url} alt={name} className="mx-auto max-h-[32rem] max-w-full" /> : <div className="h-40" />;
}
