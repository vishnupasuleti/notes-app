# Notes App

A desktop notes app: a Notion-style editor with Excalidraw diagrams.

- `npm run dev`: run in the browser while developing (notes go in `data/`)
- `npm run desktop`: build and open the desktop app
- `npm run dist`: build the installer in `dist/`

The installed app keeps notes in `~/NotesApp`. Each note is one `.md` file, with diagrams stored
as `excalidraw` code blocks. `metadata.json` maps each note to its file. Set `NOTES_DIR` to use
another folder.
