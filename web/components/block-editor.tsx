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
  useComponentsContext,
  useCreateBlockNote,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import { PenTool, Sparkles } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { diagramToMarkdown, parseDiagram, splitBody } from '@/lib/note-format';
import type { AiAction } from '@/lib/ai-prompts';
import type { Piece } from '@/lib/improve';
import { createDiagramBlock, DiagramContext, emptyDiagram } from './diagram-block';
import { ImproveDialog, type ImproveTarget } from './improve-dialog';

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

const TEXT_BLOCKS = ['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'quote'];
const isText = (block: Block): boolean => TEXT_BLOCKS.includes(block.type);
const isAllText = (block: Block): boolean => isText(block) && block.children.every(isAllText);

// Grammar and rewriting work on one block at a time and replace only its text,
// so headings, lists and nesting always stay as they are.
function textPieces(editor: Editor, wanted: (id: string) => boolean): Piece[] {
  const pieces: Piece[] = [];
  editor.forEachBlock((block) => {
    if (!isText(block) || !wanted(block.id)) return true;
    const content = block.content as NewBlock['content'];
    const text = editor.blocksToMarkdownLossy([{ type: 'paragraph', content } as NewBlock]).trim();
    if (!text) return true;
    pieces.push({
      id: block.id,
      text,
      apply: (after) => {
        const [parsed] = editor.tryParseMarkdownToBlocks(after.replace(/\n{2,}/g, '\n'));
        if (parsed) editor.updateBlock(block.id, { content: parsed.content } as NewBlock);
      },
    });
    return true;
  });
  return pieces;
}

// Formatting may split or join blocks, so it replaces whole runs of text blocks.
function formatPieces(editor: Editor, wanted: (id: string) => boolean): Piece[] {
  const contains = (block: Block): boolean => wanted(block.id) || block.children.some(contains);
  const runs: Block[][] = [[]];
  for (const block of editor.document) {
    if (isAllText(block) && contains(block)) runs[runs.length - 1].push(block);
    else runs.push([]);
  }
  return runs.flatMap((run) => {
    const text = run.length > 0 ? editor.blocksToMarkdownLossy(run).trim() : '';
    if (!text) return [];
    return [
      {
        id: run[0].id,
        text,
        apply: (after: string) => {
          const blocks = editor.tryParseMarkdownToBlocks(after);
          if (blocks.length > 0) editor.replaceBlocks(run, blocks);
        },
      },
    ];
  });
}

function ImproveButton({ onClick }: { onClick: () => void }) {
  const { FormattingToolbar: Toolbar } = useComponentsContext()!;
  return (
    <Toolbar.Button label="Improve" mainTooltip="Improve with AI" icon={<Sparkles size={16} />} onClick={onClick}>
      Improve
    </Toolbar.Button>
  );
}

const BlockMenu = () => (
  <DragHandleMenu>
    <RemoveBlockItem>Delete</RemoveBlockItem>
  </DragHandleMenu>
);

export type BlockEditorHandle = { focus: () => void; addDiagram: () => void; improveNote: () => void };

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
  const [improving, setImproving] = useState<ImproveTarget | null>(null);
  const context = useMemo(() => ({ editable, open: setOpenId }), [editable]);

  const improve = (label: string, wanted: (id: string) => boolean) =>
    setImproving({
      label,
      pieces: (action: AiAction) => (action === 'format' ? formatPieces : textPieces)(editor, wanted),
    });

  function improveSelection() {
    // Remember the blocks now: the selection is gone once the dialog opens.
    const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
    const ids = new Set(blocks.map((block) => block.id));
    improve('selection', (id) => ids.has(id));
  }

  useImperativeHandle(ref, () => ({
    // Moves to the start of the text. A diagram cannot hold a cursor, so add a line above it.
    focus: () => {
      const first = editor.document[0];
      const target =
        first.type === 'diagram' ? editor.insertBlocks([{ type: 'paragraph' }], first, 'before')[0] : first;
      editor.setTextCursorPosition(target, 'start');
      editor.focus();
    },
    improveNote: () => improve('whole note', () => true),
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
              <ImproveButton key="improve" onClick={improveSelection} />
            </FormattingToolbar>
          )}
        />
        <SideMenuController sideMenu={(props) => <SideMenu {...props} dragHandleMenu={BlockMenu} />} />
      </BlockNoteView>
      {improving && (
        <ImproveDialog
          target={improving}
          onAccept={(changes) => {
            // One step, so a single undo brings the old text back.
            editor.transact(() => changes.forEach(({ piece, after }) => piece.apply(after)));
            setImproving(null);
          }}
          onClose={() => setImproving(null)}
        />
      )}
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
