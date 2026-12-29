'use client';

import { createReactBlockSpec } from '@blocknote/react';
import { createContext, useContext, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { parseDiagram } from '@/lib/note-format';
import type { Diagram } from '@/lib/types';
import DiagramImage from './diagram-image';

export const emptyDiagram: Diagram = { name: 'Diagram', background: '#ffffff', elements: [], files: {} };

// Lets a block ask the note editor to open the full-screen canvas.
export const DiagramContext = createContext<{ editable: boolean; open: (blockId: string) => void }>({
  editable: false,
  open: () => {},
});

function DiagramView({ id, data }: { id: string; data: string }) {
  const { editable, open } = useContext(DiagramContext);
  const diagram = useMemo(() => parseDiagram(data) ?? emptyDiagram, [data]);

  return (
    <figure
      className="group w-full rounded-lg border"
      contentEditable={false}
      onDoubleClick={() => editable && open(id)}
    >
      <figcaption className="flex h-10 items-center justify-between border-b px-3 text-sm text-muted-foreground">
        {diagram.name || 'Diagram'}
        {editable && (
          <Button variant="outline" size="sm" onClick={() => open(id)}>
            Edit diagram
          </Button>
        )}
      </figcaption>
      <div className="p-4">
        <DiagramImage diagram={diagram} />
      </div>
    </figure>
  );
}

export const createDiagramBlock = createReactBlockSpec(
  {
    type: 'diagram',
    // The diagram as one line of JSON, exactly as it is written to the .md file.
    propSchema: { data: { default: JSON.stringify(emptyDiagram) } },
    content: 'none',
  },
  { render: ({ block }) => <DiagramView id={block.id} data={block.props.data} /> },
);
