# Notes App

A desktop notes app: a Notion-style editor with Excalidraw diagrams.

- `npm run dev`: run in the browser while developing (notes go in `data/`)
- `npm run desktop`: build and open the desktop app
- `npm run dist`: build the installer in `dist/`

The installed app keeps notes in `~/NotesApp`. Each note is one `.md` file, with diagrams stored
as `excalidraw` code blocks. `metadata.json` maps each note to its file. Set `NOTES_DIR` to use
another folder.

## AI

**Improve** fixes grammar, rewrites or formats text with a model running on this computer. Turn it
on at the bottom of the sidebar, which runs `scripts/run_qwen.sh small`. The model stops when the app
closes. A model you started yourself is used too, if it is served at `http://127.0.0.1:8000/v1`. Set `LLM_BASE_URL` to use another address.
Prompts and result checks are in `lib/ai-prompts.ts`.
