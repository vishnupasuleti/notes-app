'use client';

import {
  BlockNoteEditor,
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultStyleSpecs,
} from '@blocknote/core';
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import {
  BasicTextStyleButton,
  BlockTypeSelect,
  CreateLinkButton,
  DragHandleMenu,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  useCreateBlockNote,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import { PenTool } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { diagramToMarkdown, parseDiagram, splitBody } from '@/lib/note-format';
import { createDiagramBlock, DiagramContext, emptyDiagram } from './diagram-block';

const DiagramCanvas = dynamic(() => import('./diagram-canvas'), { ssr: false });

// Only offer what a Markdown file can store. Colours, underline and alignment would be lost.
const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3], allowToggleHeadings: false }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    quote: defaultBlockSpecs.quote,
    codeBlock: defaultBlockSpecs.codeBlock,
    table: defaultBlockSpecs.table,
    divider: defaultBlockSpecs.divider,
    image: defaultBlockSpecs.image,
    diagram: createDiagramBlock(),
  },
  styleSpecs: {
    bold: defaultStyleSpecs.bold,
    italic: defaultStyleSpecs.italic,
    strike: defaultStyleSpecs.strike,
    code: defaultStyleSpecs.code,
  },
});

type Editor = typeof schema.BlockNoteEditor;
type Block = typeof schema.Block;
type NewBlock = typeof schema.PartialBlock;

// Returns undefined for an empty note, so BlockNote starts with one empty line.
function toBlocks(body: string): NewBlock[] | undefined {
  const parser = BlockNoteEditor.create({ schema });
  const blocks = splitBody(body).flatMap((part): NewBlock[] =>
    part.type === 'diagram'
      ? [{ type: 'diagram', props: { data: part.value } }]
      : parser.tryParseMarkdownToBlocks(part.value),
  );
  return blocks.length > 0 ? blocks : undefined;
}

function toBody(editor: Editor): string {
  const parts: string[] = [];
  let text: Block[] = [];

  const flush = () => {
    const markdown = text.length > 0 ? editor.blocksToMarkdownLossy(text).trim() : '';
    if (markdown) parts.push(markdown);
    text = [];
  };

  // A diagram indented under another block is written right after that block.
  const withoutDiagrams = (block: Block, found: string[]): Block => ({
    ...block,
    children: block.children.flatMap((child) => {
      if (child.type === 'diagram') found.push(child.props.data);
      const cleaned = withoutDiagrams(child, found);
      return child.type === 'diagram' ? cleaned.children : [cleaned];
    }),
  });

  for (const block of editor.document) {
    const diagrams: string[] = [];
    const cleaned = withoutDiagrams(block, diagrams);
    if (block.type === 'diagram') {
      flush();
      parts.push(diagramToMarkdown(block.props.data));
      text.push(...cleaned.children);
    } else {
      text.push(cleaned);
    }
    if (diagrams.length > 0) {
      flush();
      parts.push(...diagrams.map(diagramToMarkdown));
    }
  }
  flush();
  return parts.join('\n\n');
}

const BlockMenu = () => (
  <DragHandleMenu>
    <RemoveBlockItem>Delete</RemoveBlockItem>
  </DragHandleMenu>
);

export type BlockEditorHandle = { focus: () => void; addDiagram: () => void };

type Props = {
  initialBody: string;
  editable: boolean;
  onChange: (body: string) => void;
  ref?: Ref<BlockEditorHandle>;
};

export default function BlockEditor({ initialBody, editable, onChange, ref }: Props) {
  const [initialContent] = useState(() => toBlocks(initialBody));
  const editor = useCreateBlockNote({ schema, initialContent });
  const [openId, setOpenId] = useState<string | null>(null);
  const context = useMemo(() => ({ editable, open: setOpenId }), [editable]);

  useImperativeHandle(ref, () => ({
    // Moves to the start of the text. A diagram cannot hold a cursor, so add a line above it.
    focus: () => {
      const first = editor.document[0];
      const target =
        first.type === 'diagram' ? editor.insertBlocks([{ type: 'paragraph' }], first, 'before')[0] : first;
      editor.setTextCursorPosition(target, 'start');
      editor.focus();
    },
    addDiagram: () => {
      const { block } = editor.getTextCursorPosition();
      const [added] = editor.insertBlocks([{ type: 'diagram' }], block, 'after');
      setOpenId(added.id);
    },
  }));

  const openBlock = openId ? editor.getBlock(openId) : undefined;

  return (
    <DiagramContext value={context}>
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme="light"
        onChange={() => onChange(toBody(editor))}
        slashMenu={false}
        formattingToolbar={false}
        sideMenu={false}
      >
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(
              [
                {
                  title: 'Diagram',
                  subtext: 'Draw with Excalidraw',
                  aliases: ['excalidraw', 'draw', 'drawing', 'architecture'],
                  group: 'Diagrams',
                  icon: <PenTool size={18} />,
                  onItemClick: () => setOpenId(insertOrUpdateBlockForSlashMenu(editor, { type: 'diagram' }).id),
                },
                ...getDefaultReactSlashMenuItems(editor),
              ],
              query,
            )
          }
        />
        <FormattingToolbarController
          formattingToolbar={() => (
            <FormattingToolbar>
              <BlockTypeSelect key="type" />
              <BasicTextStyleButton key="bold" basicTextStyle="bold" />
              <BasicTextStyleButton key="italic" basicTextStyle="italic" />
              <BasicTextStyleButton key="strike" basicTextStyle="strike" />
              <BasicTextStyleButton key="code" basicTextStyle="code" />
              <CreateLinkButton key="link" />
            </FormattingToolbar>
          )}
        />
        <SideMenuController sideMenu={(props) => <SideMenu {...props} dragHandleMenu={BlockMenu} />} />
      </BlockNoteView>
      {openBlock?.type === 'diagram' && (
        <DiagramCanvas
          key={openBlock.id}
          diagram={parseDiagram(openBlock.props.data) ?? emptyDiagram}
          onChange={(diagram) =>
            editor.updateBlock(openBlock.id, { type: 'diagram', props: { data: JSON.stringify(diagram) } })
          }
          onClose={() => setOpenId(null)}
        />
      )}
    </DiagramContext>
  );
}
