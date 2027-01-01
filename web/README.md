# Notes App

A desktop notes app: a Notion-style editor with Excalidraw diagrams.

- `npm run dev`: run in the browser while developing (notes go in `data/`)
- `npm run desktop`: build and open the desktop app
- `npm run dist`: build the installer in `dist/`

The installed app keeps notes in `~/NotesApp`. Each note is one `.md` file, with diagrams stored
as `excalidraw` code blocks. `metadata.json` maps each note to its file. Set `NOTES_DIR` to use
another folder.

Deleting a note only marks it as deleted in `metadata.json`. Its `.md` file always stays, and the
note can be restored from **Deleted notes** in the sidebar.

## Google Drive sync

**Sync** compares each note with a `Notes App` folder in your Google Drive and with how it looked
after the last sync. Changes go whichever way is needed. If a note changed in both places, Drive's
version keeps the title and yours becomes a copy named `... (conflict, computer, date)`. Merge them
by hand, then delete the copy. Sync never deletes a file, here or in Drive.

Set up once:

1. [Create a Google Cloud project](https://console.cloud.google.com/projectcreate).
2. [Turn on the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. [Set up the sign-in screen](https://console.cloud.google.com/auth/overview) for External users. Under
   **Audience**, publish the app; in Testing mode, Google ends the sign-in after 7 days.
4. [Create a client](https://console.cloud.google.com/auth/clients) with the type **Desktop app** and download
   its JSON file.
5. In the app, click **Set up**, choose that file, then click **Connect**.

On other computers, do only step 5, with the same file and Google account. Keep the file private and
out of git. The app can only see files it created. The sign-in is stored in `google.json` in
`~/Library/Application Support/`, in the app's own folder, readable only by you.

`npm run build && npm run test:sync` tests sync against a pretend Google Drive. The rules are in
`lib/sync-merge.ts`.

## AI

**Improve** fixes grammar, rewrites or formats text with a model running on this computer. Turn it
on at the bottom of the sidebar, which runs `scripts/run_qwen.sh small`. The model stops when the app
closes. A model you started yourself is used too, if it is served at `http://127.0.0.1:8000/v1`. Set `LLM_BASE_URL` to use another address.
Prompts and result checks are in `lib/ai-prompts.ts`.
