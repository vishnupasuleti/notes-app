# Notes App architecture and user journey

This document describes the Notes App that lives in [`web/`](../web/): a local-first
Markdown notes editor, distributed as a browser app during development and as an
Electron desktop app for installation. It also documents the separate root-level
`ask` command-line tool, so the two note-related projects in this repository are not
mistaken for one another.

## 1. Product and system overview

The desktop product is a single-user notes application. A person writes Markdown
notes, organizes them into groups, embeds Excalidraw diagrams, optionally improves
text with a local language model, and optionally synchronizes notes with Google
Drive. The canonical local records are plain `.md` files plus a `metadata.json`
index. The app does not require an account or a hosted application service.

```mermaid
flowchart LR
  User[Person]
  Browser[Browser UI<br/>Next.js + React]
  Electron[Electron shell<br/>desktop distribution]
  Server[Next.js server<br/>localhost only]
  Store[Local files<br/>metadata.json + note.md]
  Drive[Google Drive<br/>Notes App folder]
  Model[Local OpenAI-compatible<br/>model server]

  User --> Browser
  User --> Electron
  Electron --> Browser
  Browser -->|HTTP /api/*| Server
  Server --> Store
  Server -->|OAuth + Drive API| Drive
  Browser -->|HTTP /api/ai/*| Server
  Server -->|HTTP /v1| Model
```

In the desktop app, Electron starts the Next.js production server as a child process
and opens its loopback URL in a `BrowserWindow`. In development, `next dev` serves
the same web application. The browser UI never writes note files directly: it
requests data and mutations through Next.js route handlers, and server-side modules
perform file and Google Drive operations.

### Main runtime pieces

| Piece | Responsibility | Main implementation |
| --- | --- | --- |
| Next.js App Router | Pages, dynamic rendering, and server endpoints | `web/app/` |
| Sidebar | Note/group navigation, create/rename/move/restore, AI and sync controls | `web/components/sidebar.tsx` |
| Note editor | Title/body editing, preview, save feedback, delete and group selection | `web/components/note-editor.tsx` |
| Block editor | BlockNote editing and conversion between blocks and Markdown | `web/components/block-editor.tsx` |
| Diagram editor | Excalidraw canvas with serialized diagram data | `web/components/diagram-block.tsx`, `web/components/diagram-canvas.tsx` |
| Local persistence | Notes, groups, metadata, serialization, serialized writes | `web/lib/notes-store.ts`, `web/lib/note-format.ts` |
| Google sign-in and Drive client | OAuth token lifecycle and Drive API calls | `web/lib/google-auth.ts`, `web/lib/google-drive.ts` |
| Sync engine | Three-way note/group reconciliation and conflict copies | `web/lib/sync.ts`, `web/lib/sync-merge.ts` |
| Local AI | Model process/status and grammar/rewrite/format actions | `web/lib/ai-server.ts`, `web/lib/ai.ts`, `web/lib/improve.ts` |
| Electron | Desktop lifecycle, server startup, window and external links | `web/electron/main.cjs` |

## 2. Source tree and scope

```text
web/
  app/                 Next.js pages and API route handlers
  components/          Sidebar, editor, diagram, AI/sync status, UI primitives
  lib/                 Persistence, Markdown format, AI, OAuth, Drive, sync
  electron/             Desktop entry point
  scripts/              Model and packaging helpers
  tests/                Integration tests for sync against fake Google Drive
  README.md             Product setup and usage notes
docs/
  architecture-and-user-journey.md

index.ts                Separate `ask` CLI entry point
notes.ts                CLI note-file loading and prompt construction
results.ts              CLI JSONL result persistence
notes/                  Example input notes for the CLI
results/                Example CLI output location
```

The root `ask` utility is a separate Node/TypeScript command-line program. It can
load Markdown files as model context and stream a response. It is not the UI or
backend of the `web/` Notes App. Its own flow is described in the final section.

## 3. Application structure and request flow

### Pages and rendering

- `web/app/layout.tsx` is the shared shell. It loads current groups, active notes,
  and deleted notes from disk on each request, then renders the sidebar and page.
- `web/app/page.tsx` is the empty/home view. It prompts the user to select a note
  or create one.
- `web/app/notes/[id]/page.tsx` resolves the selected note's group and renders
  `NoteEditor`. The editor fetches the note body through the note API.
- Disk-backed pages are marked dynamic; the page shell therefore reflects the
  latest metadata instead of relying on a static build-time snapshot.
- The rich editor and Excalidraw canvas are dynamically loaded in the browser,
  where their DOM and browser APIs are available.

### Browser-to-server interaction

The UI calls same-origin `/api/...` endpoints. `web/lib/api.ts` contains the
client-side `send` helper for JSON requests and user-facing error extraction.
The endpoint handlers validate requests and delegate file operations to
`notes-store`, AI operations to the AI modules, and Drive operations to
`google-auth`, `google-drive`, and `sync`.

The principal resource endpoints are:

| Method and path | Behavior |
| --- | --- |
| `GET /api/notes/:id` | Read a live note as `{ title, body }`; return 404 if unavailable/deleted |
| `POST /api/notes` | Create a titled note, optionally in a valid group |
| `PUT /api/notes/:id` | Replace note title/body |
| `PATCH /api/notes/:id` | Move to a group (`groupId`) or restore (`restore: true`) |
| `DELETE /api/notes/:id` | Mark note deleted; does not remove its Markdown file |
| `POST /api/groups` | Create a group; duplicate names are rejected case-insensitively |
| `PATCH /api/groups/:id` | Rename a group |
| `DELETE /api/groups/:id` | Mark group deleted and ungroup its notes |
| `GET /api/sync` | Return Google connection state and last successful sync time |
| `POST /api/sync/setup` | Validate/save the installed-app Google OAuth client JSON |
| `POST /api/sync/connect` | Start OAuth and return the browser authorization URL |
| `GET /api/sync/callback` | Validate OAuth callback and store refresh token |
| `POST /api/sync` | Run a sync after the UI has flushed editor saves |
| `DELETE /api/sync` | Disconnect this computer; keep local and Drive files |
| `GET /api/ai` | Report local model availability and lifecycle |
| `POST /api/ai/power` | Start/stop the app-managed model process |
| `POST /api/ai/improve` | Improve one validated text piece with the available model |

Mutation handlers return JSON errors for invalid input, common missing records,
and integration failures. Some successful no-body operations use HTTP 204. Browser
actions display inline messages, alerts, or status dialogs according to the
operation.

## 4. Local data model and persistence

### Files on disk

The storage root is `NOTES_DIR` when configured. Otherwise the server uses
`<process.cwd()>/data`. The Electron main process sets `NOTES_DIR` to
`~/NotesApp` by default, so installed desktop notes are normally in that folder.

```text
<NOTES_DIR>/
  metadata.json
  project-plan.md
  project-plan-2.md
  ...
```

Each note's `file` field in metadata points to one Markdown file. Filenames are
created from a normalized lowercase title slug, limited to 60 ASCII slug
characters; collisions get a numeric suffix. The note's stable UUID is separate
from its filename, so renaming a title does not rename or replace its underlying
file. File creation uses exclusive creation, avoiding accidental overwrite of an
existing file not indexed by metadata.

`metadata.json` has this conceptual shape:

```json
{
  "groups": [
    { "id": "uuid", "name": "Work", "deletedAt": null }
  ],
  "notes": [
    {
      "id": "uuid",
      "title": "Project plan",
      "file": "project-plan.md",
      "createdAt": "ISO-8601",
      "updatedAt": "ISO-8601",
      "diagrams": ["Architecture"],
      "groupId": "group-uuid-or-null",
      "deletedAt": null,
      "sync": {
        "md5": "content checksum",
        "groupId": "group-uuid-or-null",
        "deletedAt": null,
        "fileId": "Google Drive file id"
      }
    }
  ],
  "syncedGroups": [],
  "lastSyncedAt": "ISO-8601"
}
```

`sync`, `syncedGroups`, and `lastSyncedAt` are optional until a sync has happened.
The `sync` snapshot records the last successfully reconciled content checksum,
group, deletion mark, and corresponding Drive file. Old metadata files are
normalized on read: absent groups and absent `groupId`/`deletedAt` values become
empty/null values.

### Markdown note format

A note file is UTF-8 Markdown. Its first heading stores the title; the rest is the
body. A diagram is an `excalidraw` fenced block containing one-line JSON:

````markdown
# Project plan

Regular Markdown is kept as Markdown.

```excalidraw
{"name":"Architecture","background":"#ffffff","elements":[],"files":{}}
```
````

The serializer normalizes the title to a single line and places it in an H1.
The parser recognizes valid diagram blocks by checking required JSON properties
(`name`, `background`, `elements`, `files`). Malformed or unrelated
`excalidraw`-fenced content remains ordinary text rather than being silently
treated as an app diagram. The metadata `diagrams` list is derived from valid
diagram blocks in the body.

BlockNote's schema is deliberately limited to content that can survive Markdown
round-tripping: paragraphs, levels 1–3 headings, lists, checklists, quotes, code
blocks, tables, dividers, images and the custom diagram block; supported inline
styles are bold, italic, strike-through and code. Unsupported BlockNote formatting
is not offered because it would be lost in the Markdown file.

### Safe local writes and concurrency

- Note and metadata writes use a temporary file in the same storage directory and
  rename it into place, reducing the chance of a crash leaving a partial file.
- Metadata mutations are serialized through a promise queue shared on
  `globalThis`. This matters because separate API route modules can each load
  their own module copy in the server process.
- The client `NoteSaver` debounces edits for 600 ms, keeps only the latest pending
  note state, and permits one write at a time. If a save fails, it retains the
  unsaved content, reports `Not saved`, and retries after three seconds except
  when the note no longer exists.
- Leaving the page or closing the window attempts to flush a pending save. The
  desktop shell gives the page a short opportunity to finish before asking whether
  to close despite an unsaved-change warning.
- Sync first asks every open `NoteSaver` to flush and refuses to proceed if any
  saver remains busy. While sync runs, the UI dialog covers the editor to prevent
  typing into content being reconciled.

## 5. Main behavior flows

### Create, edit and delete a note

1. The user submits a title in the sidebar's new-note form.
2. The browser sends `POST /api/notes` with a title and optional group ID.
3. The server validates the title, creates a UUID and timestamp, creates an
   exclusive `.md` file containing an H1 and empty body, updates `metadata.json`,
   and returns note metadata.
4. The sidebar navigates to `/notes/:id`; the editor loads content using
   `GET /api/notes/:id`.
5. Title edits update React state and body edits from BlockNote are serialized back
   to Markdown. Both are combined in one latest-content ref so updating one field
   does not overwrite a newer update to the other.
6. After typing pauses, `NoteSaver` sends the full `{ title, body }` document using
   `PUT /api/notes/:id`. The server writes the Markdown file, updates title,
   timestamp and diagram-name metadata, then atomically persists metadata.
7. Deleting asks for confirmation and sends `DELETE /api/notes/:id`. The server
   stamps `deletedAt` in metadata only. The note is no longer returned by the
   live-note read endpoint, but its `.md` data remains and the sidebar exposes it
   under Deleted notes for restoration.

### Organize notes with groups

Groups have UUIDs and names in `metadata.json`. Group names are unique without
case sensitivity among live groups. A note stores a nullable `groupId`.

- The sidebar can create groups, collapse/expand them, create notes inside them,
  rename them, and delete them.
- A note can be moved using the editor's group selector or drag-and-drop between
  a group and the ungrouped drop area.
- Deleting a group sets its deletion timestamp and moves its notes to the
  ungrouped state; it does not delete the notes.
- If an imported/synced note refers to a group that is absent locally, list
  rendering treats it as ungrouped.
- Deleted notes can be restored via `PATCH /api/notes/:id` with
  `{ "restore": true }`; restoring navigates back to that note.

### Edit diagrams

1. From an editable note, the user selects **Add diagram** or inserts `/diagram`
   from the block editor slash menu.
2. `BlockEditor` inserts the custom `diagram` block and opens the full-screen
   `DiagramCanvas`.
3. The canvas initializes Excalidraw with the stored elements, background and
   image files. It filters deleted elements and retains referenced image files.
4. Meaningful drawing changes are debounced for 400 ms. Cursor movement and
   selection-only events are ignored by comparing a version derived from the
   elements, background and file IDs.
5. The diagram state is JSON-stringified into the diagram block. On close, pending
   changes are flushed to the block editor. The normal note saver persists the
   resulting Markdown document.
6. In preview mode, diagrams are rendered as static images; double-click/edit
   controls are only available in edit mode.

### Improve text with a local model

The AI is an optional local OpenAI-compatible inference service, not a remote AI
service called directly by the app. Its base URL defaults to
`http://127.0.0.1:8000/v1` and can be overridden with `LLM_BASE_URL`.

1. The user turns the AI on from the bottom of the sidebar. The server checks if
   the configured model endpoint is already serving a model.
2. If not, and the URL is loopback, the server starts
   `scripts/run_with_app.sh small` and reports `starting` until a model endpoint
   appears. A separately launched compatible server can also be detected; the
   app cannot stop a model it did not launch.
3. The user chooses **Improve** for a selection or whole note and chooses Fix
   grammar, Rewrite clearly, or Format.
4. The editor extracts only supported text blocks into independent pieces;
   diagrams, code, tables and other non-text blocks are excluded. Formatting
   operates on runs of text blocks because it may change block structure;
   grammar and rewrite replace only text content, preserving the existing block
   shape.
5. Up to four pieces are sent concurrently to `POST /api/ai/improve`. Requests
   are limited to 8,000 characters, abort when the dialog is cancelled, and
   include action-specific instructions to preserve meaning, names, numbers,
   links and Markdown marks.
6. Results are compared against source content. Suspicious changes (such as
   changed numbers, names, links/code, lost bold markers, empty output, or
   unusually extensive edits) are pre-unchecked for review.
7. The user reviews before accepting. Accepted changes apply in one editor
   transaction, so one undo restores the prior content. The normal save flow then
   persists it.

For the app-managed Qwen process, the included launch script is tailored to
Apple Silicon and `vllm-metal`; deployment expectations and model availability
therefore depend on the machine. The app can also connect to another
OpenAI-compatible endpoint by setting `LLM_BASE_URL`.

## 6. Google Drive sync internals

### Authentication and storage scope

The user supplies an OAuth client JSON for a Google **Desktop app** client. The
app rejects a Web application client. It starts OAuth with PKCE, a random `state`,
and the Drive `drive.file` scope. The callback validates the state and pending
request before exchanging the authorization code. A refresh token is stored in
`google.json` in `CONFIG_DIR`; the desktop shell uses Electron's app data folder
for this config, separately from note files. Config directory/file permissions
are set to user-only access where supported by the host filesystem.

`drive.file` limits access to files created by or explicitly opened with this
application; the app's Drive listing queries its visible files and uses hidden
`appProperties` to distinguish its folder, note files and group index. It does
not implement a Drive delete operation. Disconnecting removes the saved refresh
token from this computer only and does not erase notes locally or in Drive.

### Drive representation

```text
Google Drive (app-visible files)
  Notes App/                       appProperties.kind = "folder"
    <note title>.md                kind = "note", noteId, timestamps,
                                    groupId, deletedAt
    groups.json                    kind = "groups"
```

The note ID in `appProperties` links a remote file to a local note UUID; the
Drive filename is descriptive, not the identity key. Drive content is the same
Markdown file used locally. `groups.json` contains group records. The remote
`md5Checksum` and note metadata fields are compared with the last-synced snapshot.

### Sync sequence

1. The UI flushes all open note saves and opens a modal preventing edits while
   sync runs.
2. `POST /api/sync` calls `syncNow`. A process-wide flag prevents overlapping
   syncs in the same server instance.
3. The engine lists app-visible Drive files, sorting oldest-first to resolve any
   duplicate app entries deterministically. It finds or creates the `Notes App`
   folder.
4. It reads and merges `groups.json`, applies group ID replacements to local
   notes, and writes the merged group file if it differs.
5. It processes local note IDs and then remote note IDs not present locally.
   At most four items are handled concurrently.
6. For each note, the engine compares **base** (state after last sync), **local**,
   and **remote** state. Text content is identified by MD5; group and deletion
   markers are compared separately.
7. Changes from Drive are applied locally only if the note still matches the
   snapshot read for this comparison. If a local edit happened while sync was
   comparing, that application is rejected and the merge is retried rather than
   overwriting the edit.
8. Changes from this computer are uploaded or applied to remote metadata. The
   sync snapshot is recorded after each successfully handled note, allowing a
   later run to resume after a partial stop.
9. After all work succeeds, `lastSyncedAt` is written. The API returns uploaded
   and downloaded counts, locally changed note IDs, conflict copies and a
   user-safe error if sync could not complete.
10. The UI refreshes navigation, dispatches changed note IDs to any open editor
    (which reloads those notes), and shows the results.

For content larger than 5 MB, uploads use the Drive resumable-upload protocol;
smaller content uses a multipart upload. Requests have timeouts, retry transient
rate-limit/server errors with backoff, and refresh a rejected access token once.
The client checks remote file state before applying downloaded data and again
before updating a remote file, reducing races with a second computer or a human
change in Drive.

### Three-way merge rules

The pure merge decision is in `web/lib/sync-merge.ts`.

| Local text vs. saved base | Drive text vs. saved base | Decision |
| --- | --- | --- |
| Same content | Same content | Keep one shared version |
| Changed | Unchanged | Upload local content |
| Unchanged | Changed | Download Drive content |
| Same new content on both sides | Same new content on both sides | No conflict |
| Changed differently on both sides | Changed differently on both sides | Drive version stays on the original note; local version is saved as a conflict copy |

The conflict copy title includes the original title, computer name and current
date. The copy is then uploaded so it exists across computers. Users merge the
two texts by hand and can delete the copy afterward; delete is a recoverable mark,
not a file removal.

Group IDs and deletion marks are independently merged using the changed side
when the other side still matches the base. If the same group ID exists on both
sides, group names/deletion marks follow the same base-aware choice. Concurrent
groups with the same live name (case-insensitive) are consolidated and local note
references are redirected to the selected ID. If a note is deleted on one side
but edited on the other, the edited note is kept (the deletion mark is cleared).

When a file changes during comparison, the engine retries the reconciliation up
to three times. If it continues changing, the user gets a retry-oriented message
instead of silent data loss. Sync never deletes or trashes a Drive file.

## 7. Desktop lifecycle and configuration

### Electron startup and shutdown

1. Electron obtains a single-instance lock. A second launch focuses the existing
   window rather than starting another server against the same note files.
2. It reserves a free port on `127.0.0.1`, starts Next.js standalone `server.js`
   with `NODE_ENV=production`, `HOSTNAME=127.0.0.1`, `NOTES_DIR`, and `CONFIG_DIR`,
   then polls until the server responds.
3. It displays the app in a 1280×860 window (minimum 720×480). External HTTP,
   HTTPS and mail links are opened in the system browser; external page navigation
   is denied inside the app window.
4. Closing the window triggers the renderer's pending-save guard. On app quit,
   Electron terminates its server process.

The packaged product is built by `electron-builder` for macOS as a DMG. The
desktop shell uses Next's standalone build output as an extra resource.

### Runtime configuration

| Variable | Default / purpose |
| --- | --- |
| `NOTES_DIR` | Desktop: `~/NotesApp`; otherwise `<process.cwd()>/data` |
| `CONFIG_DIR` | Desktop: Electron app user-data directory; otherwise `~/.config/notes-app` |
| `LLM_BASE_URL` | `http://127.0.0.1:8000/v1`, OpenAI-compatible model endpoint |
| `LLM_MODEL` | Root CLI model ID default: `mlx-community/Qwen3-4B-4bit` |
| `GOOGLE_URL` | Google API base override used by sync tests |
| `PORT` | Server port; Electron chooses a free loopback port and passes it to Next |

The web AI integration discovers the running model through `/models`; the root
CLI's `LLM_MODEL` setting selects a model ID for its own requests. The two
configuration paths should not be assumed to share the same default model ID.

## 8. User journeys

### Journey A: first launch and first note

1. The user starts the desktop application or runs `npm run dev` from `web/`.
2. The sidebar appears with an empty Groups section and the new-note title field.
   If there are no notes, the main area asks the user to pick or create one.
3. The user types a title and presses Enter or submits the form.
4. A note is created on disk and opened immediately. The sidebar shows it as
   ungrouped.
5. The user types in the title and body. A save indicator moves from Saving… to
   Saved after the debounced local write succeeds.
6. The user can close and reopen the app; the title/body are recovered from the
   Markdown file and note index.

**User-visible outcomes:** notes are local and immediately usable without
sign-in, the title is reflected in the sidebar, and save failure is shown rather
than silently dropping the pending text.

### Journey B: organize, move and recover notes

1. The user clicks **New group**, names the group and submits.
2. To create within that group, they use its add-note button. To move an existing
   note, they select a group in the editor or drag its sidebar link onto the
   group.
3. To rename, they invoke the group's pencil action and submit the new name.
   Duplicate case-insensitive names are rejected with an error.
4. To delete a group, they confirm the action; group notes remain and become
   ungrouped.
5. To delete a note, they confirm in its editor. The note disappears from live
   navigation, while its record/file remains under Deleted notes.
6. They expand Deleted notes and choose the restore action. The note becomes live
   and opens again with its original content.

**User-visible outcomes:** deleting a group does not delete its notes; deleting
a note is reversible; a restored note keeps the same ID and file association.

### Journey C: write and review a diagram

1. While editing a note, the user chooses **Add diagram** or types `/diagram`.
2. The full-screen canvas opens. They can draw, change background, add images and
   name the diagram.
3. Changes persist into the note as an embedded data block; choosing **Done**
   flushes pending canvas state back to the editor.
4. The normal save indicator reports the Markdown document save. Returning to the
   note shows a diagram preview in its position in the text.
5. The user can reopen it from the preview's Edit diagram button or double-click
   while editing.

### Journey D: ask the local AI to improve text

1. The user opens the AI control at the bottom of the sidebar and turns the model
   on. A first-time model startup may take longer while dependencies/model weights
   become available.
2. They select text or leave the cursor in a block and choose Improve from the
   toolbar, or choose Improve for the whole note in the header.
3. They choose grammar correction, clear rewrite or Markdown formatting.
4. The dialog reports piece-by-piece progress. The user may cancel; cancelled
   requests are aborted and no proposed changes are applied.
5. The user reviews each before/after pair and keeps or skips individual changes.
   Warnings default suspicious results to unchecked.
6. Accepting applies only selected pieces as a single undoable edit; the local
   saver stores the accepted note.
7. The user may turn off the app-managed model. A model started outside the app
   must be stopped at its own launcher.

### Journey E: set up Google Drive for the first time

1. The user creates a Google Cloud project, enables the Drive API, configures the
   OAuth consent screen and creates a Desktop app OAuth client.
2. In Notes App they choose **Set up**, select the downloaded client JSON, and
   receive a validation error if it is the wrong type or malformed.
3. They choose **Connect**. The app creates a PKCE verifier/challenge and random
   OAuth state and opens Google's authorization page in the browser.
4. After consent, Google redirects to the app's loopback callback. The callback
   validates state/expiry, exchanges the code and stores the refresh token in
   private app configuration.
5. The UI changes to Connected and displays the account email and sync control.
6. On the first sync, the app creates the Drive `Notes App` folder and
   `groups.json`, then uploads local notes. Another computer repeats setup using
   an OAuth client and the same Google account; its next sync downloads notes it
   has not seen yet.

### Journey F: sync edits and resolve a conflict

1. Before syncing, the user waits for the note save indicator to show Saved and
   clicks **Sync**.
2. The app flushes all known editor saves. If a save remains pending, it stops
   and asks the user to try again.
3. While the sync dialog is open, it compares local/Drive/base state and transfers
   the necessary content or metadata.
4. If only one side changed note text, that content is synchronized without
   conflict. Moves, group updates and deletion marks can travel separately from
   content edits.
5. If both sides changed text differently after the same base, Drive's text is
   kept on the original note and the local text is preserved in a newly created
   conflict note. The results dialog links to that copy.
6. The user opens the copy and original, manually combines the needed content,
   then deletes the conflict copy when satisfied.
7. If the user repeats sync with no new edits, the app reports that everything is
   already up to date.

### Journey G: use the separate root `ask` CLI

The repository root contains a distinct CLI for asking a local model questions
with optional Markdown note context:

1. Start a compatible model server (default URL
   `http://127.0.0.1:8000/v1`; override with `LLM_BASE_URL`).
2. Run `npm run ask -- "question"` or invoke the `ask` binary. Without a positional
   question, the CLI prompts on standard input.
3. Optional `--notes <folder>` loads `.md` files sorted by filename and adds them
   as instructions. Later filenames are treated as newer if notes conflict; ideas
   are not to be presented as decisions.
4. The model streams the answer to stdout. Optional `--think` enables Qwen
   reasoning output on stderr, keeping the answer stream separate.
5. Optional `--save <file>` appends one JSON object per line with timestamp,
   question, answer, model, timing, optional reasoning and the instructions
   (including supplied note text). Existing lines are not overwritten.

This CLI's `notes.ts` reads arbitrary Markdown files; it does not use the desktop
app's `metadata.json` index, API endpoints, editor or Drive sync.

## 9. Reliability, security and operational boundaries

- **Local-first data:** the Markdown file is the readable content representation;
  app metadata and sync baselines live alongside it. Backing up the notes
  directory preserves local notes and metadata.
- **Recoverable deletion:** application deletes set timestamps and never call a
  Drive delete endpoint. Manually trashing a Drive copy is treated as a missing
  remote file and can result in a re-upload.
- **No silent conflict overwrite:** different edits on both sides produce an
  explicit copy; remote downloads are guarded against local changes made during
  comparison.
- **Loopback desktop server:** Electron binds Next to `127.0.0.1` and only opens
  the app's own origin in its window. In development, the `dev` script also
  explicitly binds loopback.
- **OAuth secret handling:** refresh tokens stay server-side in the local config
  file and are not returned in status responses. The OAuth flow uses state and
  PKCE; the Drive scope is `drive.file`.
- **Optional AI data flow:** text selected for improvement is sent from the
  app's server to the configured OpenAI-compatible model endpoint. With the
  default endpoint this is loopback, but an explicitly configured remote
  `LLM_BASE_URL` changes where that text is sent.
- **Single-user local app:** the server stores local files and in-memory process
  state; no multi-user identity/authorization layer is present. It is designed
  to be loopback-bound, not exposed as a shared public web service.
- **Sync tests:** `web/tests/sync.test.mjs` starts two standalone servers against
  a fake Google Drive and verifies OAuth state, two-way sync, no-op repeat sync,
  conflicts, deletion/restoration, groups, concurrent edits, retries and large
  uploads. Run after building with `cd web && npm run build && npm run test:sync`.

## 10. Development and build entry points

Run these commands from `web/`:

```sh
npm run dev       # local development server on loopback
npm run lint      # ESLint
npm run build     # Next production build and standalone server preparation
npm run desktop   # production build, then open the Electron desktop app
npm run dist      # build the macOS DMG
npm run test:sync # fake-Drive integration tests; build first
```

At the repository root, `npm run ask -- ...` runs the separate question-answering
CLI and `npm run typecheck` type-checks that CLI.

## 11. Key code map

| Concern | Files to start with |
| --- | --- |
| App shell and selected-note route | `web/app/layout.tsx`, `web/app/page.tsx`, `web/app/notes/[id]/page.tsx` |
| Sidebar and editor behavior | `web/components/sidebar.tsx`, `web/components/note-editor.tsx` |
| BlockNote conversion and diagram insertion | `web/components/block-editor.tsx`, `web/lib/note-format.ts` |
| Diagram serialization/render/edit | `web/components/diagram-block.tsx`, `web/components/diagram-canvas.tsx`, `web/components/diagram-image.tsx` |
| Persistent model and atomic writes | `web/lib/types.ts`, `web/lib/notes-store.ts` |
| Autosave and client API | `web/lib/note-saver.ts`, `web/lib/api.ts` |
| Google OAuth and Drive API | `web/lib/google-auth.ts`, `web/lib/google-drive.ts` |
| Sync orchestration and conflict policy | `web/lib/sync.ts`, `web/lib/sync-merge.ts` |
| AI status, prompts and result review | `web/lib/ai-server.ts`, `web/lib/ai.ts`, `web/lib/ai-prompts.ts`, `web/lib/improve.ts`, `web/components/improve-dialog.tsx` |
| Desktop process lifecycle | `web/electron/main.cjs`, `web/electron-builder.yml` |
| Sync integration behavior | `web/tests/sync.test.mjs`, `web/tests/fake-google.mjs` |
| Separate root CLI | `index.ts`, `notes.ts`, `results.ts` |
