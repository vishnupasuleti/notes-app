// Runs two copies of the built app ("computers") against a pretend Google Drive.
// Build first: npm run build && npm run test:sync
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { startFakeGoogle } from './fake-google.mjs';

const CLIENT = { installed: { client_id: 'test-client', client_secret: 'test-secret' } };
const cleanups = [];
let google;

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function startComputer() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'notes-sync-'));
  const notesDir = path.join(dir, 'notes');
  const configDir = path.join(dir, 'config');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['.next/standalone/server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NOTES_DIR: notesDir,
      CONFIG_DIR: configDir,
      GOOGLE_URL: google.url,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  cleanups.push(async () => {
    child.kill();
    await rm(dir, { recursive: true, force: true });
  });

  const send = async (method, address, body) => {
    const response = await fetch(url + address, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  };
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/api/sync`).then((r) => r.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const metadata = async () => JSON.parse(await readFile(path.join(notesDir, 'metadata.json'), 'utf8'));
  const computer = {
    url,
    notesDir,
    configDir,
    send,
    metadata,
    async connect() {
      assert.equal((await send('POST', '/api/sync/setup', CLIENT)).status, 204);
      const { data } = await send('POST', '/api/sync/connect', {});
      return fetch(data.url); // follows Google's redirect back to the app
    },
    async sync() {
      const { data } = await send('POST', '/api/sync', {});
      return data;
    },
    async syncOk() {
      const result = await computer.sync();
      assert.equal(result.error, null);
      return result;
    },
    add: async (title, groupId = null) => (await send('POST', '/api/notes', { title, groupId })).data.id,
    write: (id, title, body) => send('PUT', `/api/notes/${id}`, { title, body }),
    read: async (id) => (await send('GET', `/api/notes/${id}`)).data,
    remove: (id) => send('DELETE', `/api/notes/${id}`),
    meta: async (id) => (await metadata()).notes.find((note) => note.id === id),
    live: async () => (await metadata()).notes.filter((note) => !note.deletedAt).map((note) => note.title).sort(),
  };
  return computer;
}

let a, b;
beforeEach(async () => {
  google?.close();
  google = await startFakeGoogle();
  [a, b] = await Promise.all([startComputer(), startComputer()]);
  await Promise.all([a.connect(), b.connect()]);
});
after(async () => {
  google?.close();
  await Promise.all(cleanups.map((clean) => clean()));
});

// One note that both computers have synced.
async function sharedNote(body = 'first') {
  const id = await a.add('Plan');
  await a.write(id, 'Plan', body);
  await a.syncOk();
  await b.syncOk();
  return id;
}

test('sign-in saves a private file, and rejects an answer it did not ask for', async () => {
  const { data } = await a.send('GET', '/api/sync');
  assert.equal(data.state, 'connected');
  assert.equal(data.email, 'tester@example.com');
  assert.equal((await stat(path.join(a.configDir, 'google.json'))).mode & 0o777, 0o600);
  assert.equal(JSON.stringify(data).includes('refresh"'), false);
  assert.equal((await fetch(`${a.url}/api/sync/callback?state=wrong&code=x`)).status, 400);

  await a.send('DELETE', '/api/sync');
  google.denyScope = true;
  assert.equal((await a.connect()).status, 400);
  const denied = (await a.send('GET', '/api/sync')).data;
  assert.equal(denied.state, 'signed-out');
  assert.match(denied.error, /Permission/);
  assert.equal((await a.send('POST', '/api/sync/setup', { web: {} })).status, 400);
});

test('notes and groups travel both ways, and a second sync does nothing', async () => {
  const group = (await a.send('POST', '/api/groups', { name: 'AI' })).data;
  const id = await a.add('Plan ✏️ ünï', group.id);
  await a.write(id, 'Plan ✏️ ünï', 'from A — “quotes”');
  for (let n = 0; n < 6; n++) await a.add(`Note ${n}`);
  assert.equal((await a.syncOk()).uploaded, 7);
  assert.equal((await b.syncOk()).downloaded, 7);
  assert.deepEqual(await b.read(id), { title: 'Plan ✏️ ünï', body: 'from A — “quotes”' });
  assert.equal((await b.meta(id)).groupId, group.id);
  assert.equal((await b.metadata()).groups[0].name, 'AI');

  await b.write(id, 'Renamed', 'from B');
  assert.equal((await b.syncOk()).uploaded, 1);
  const back = await a.syncOk();
  assert.deepEqual(back.changedIds, [id]);
  assert.deepEqual(await a.read(id), { title: 'Renamed', body: 'from B' });
  for (const computer of [a, b]) {
    const again = await computer.syncOk();
    assert.equal(again.uploaded + again.downloaded, 0);
  }
});

test('a conflict keeps both versions on both computers', async () => {
  const id = await sharedNote();
  await a.write(id, 'Plan', 'edit on A');
  await b.write(id, 'Plan', 'edit on B');
  await a.syncOk();
  const { conflicts } = await b.syncOk();
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0].title, /^Plan \(conflict, .+\)$/);
  await a.syncOk();
  for (const computer of [a, b]) {
    assert.equal((await computer.read(id)).body, 'edit on A');
    assert.equal((await computer.read(conflicts[0].id)).body, 'edit on B');
  }
  // Deleting the copy after merging by hand reaches the other computer.
  await a.remove(conflicts[0].id);
  await a.syncOk();
  await b.syncOk();
  assert.deepEqual(await b.live(), ['Plan']);
});

test('the same edit on both computers is not a conflict', async () => {
  const id = await sharedNote();
  await a.write(id, 'Plan', 'same');
  await b.write(id, 'Plan', 'same');
  await a.syncOk();
  assert.equal((await b.syncOk()).conflicts.length, 0);
});

test('deleting is a mark: files stay everywhere, and the note can be restored', async () => {
  const id = await sharedNote('keep me');
  const { file } = await a.meta(id);
  await a.remove(id);
  assert.equal(await readFile(path.join(a.notesDir, file), 'utf8'), '# Plan\n\nkeep me\n');
  assert.equal((await a.send('GET', `/api/notes/${id}`)).status, 404);
  await a.syncOk();
  await b.syncOk();
  assert.deepEqual(await b.live(), []);
  assert.ok((await readdir(b.notesDir)).includes('plan.md'));
  assert.ok(google.note('Plan').appProperties.deletedAt);
  assert.equal(google.note('Plan').trashed, false);

  assert.equal((await b.send('PATCH', `/api/notes/${id}`, { restore: true })).status, 204);
  await b.syncOk();
  await a.syncOk();
  assert.equal((await a.read(id)).body, 'keep me');
});

test('deleted on one computer and edited on the other: the note is kept', async () => {
  for (const [deleter, editor] of [[a, b], [b, a]]) {
    for (const order of [[deleter, editor], [editor, deleter]]) {
      const id = await deleter.add('Both');
      await deleter.syncOk();
      await editor.syncOk();
      await deleter.remove(id);
      await editor.write(id, 'Both', 'edited');
      for (const computer of [...order, ...order]) await computer.syncOk();
      assert.equal((await deleter.read(id))?.body, 'edited');
      assert.equal((await editor.read(id))?.body, 'edited');
    }
  }
});

test('moving a note and editing it elsewhere merge without a conflict', async () => {
  const id = await sharedNote();
  const group = (await a.send('POST', '/api/groups', { name: 'Work' })).data;
  await a.send('PATCH', `/api/notes/${id}`, { groupId: group.id });
  await b.write(id, 'Plan', 'edited');
  await a.syncOk();
  assert.equal((await b.syncOk()).conflicts.length, 0);
  await a.syncOk();
  for (const computer of [a, b]) {
    assert.equal((await computer.read(id)).body, 'edited');
    assert.equal((await computer.meta(id)).groupId, group.id);
  }
});

test('groups with the same name become one, and renames and deletes travel', async () => {
  await a.send('POST', '/api/groups', { name: 'AI' });
  const own = (await b.send('POST', '/api/groups', { name: 'ai' })).data;
  const id = await b.add('In group', own.id);
  await a.syncOk();
  await b.syncOk();
  const [group, ...others] = (await b.metadata()).groups;
  assert.equal(others.length, 0);
  assert.equal((await b.meta(id)).groupId, group.id);
  await b.send('PATCH', `/api/groups/${group.id}`, { name: 'Machine learning' });
  await b.syncOk();
  await a.syncOk();
  assert.equal((await a.metadata()).groups[0].name, 'Machine learning');
  await a.send('DELETE', `/api/groups/${group.id}`);
  await a.syncOk();
  await b.syncOk();
  assert.ok((await b.metadata()).groups[0].deletedAt);
  assert.deepEqual(await b.live(), ['In group']);
});

test('an edit in Drive at the last moment is not overwritten', async () => {
  const id = await sharedNote();
  await a.write(id, 'Plan', 'edit on A');
  let done = false;
  google.before = ({ method, path: p }) => {
    if (done || method !== 'GET' || !p.endsWith(google.note('Plan').id)) return;
    done = true;
    google.note('Plan').content = Buffer.from('# Plan\n\nlast moment\n');
  };
  const { conflicts } = await a.syncOk();
  assert.ok(done);
  assert.equal(conflicts.length, 1);
  assert.equal((await a.read(id)).body, 'last moment');
  assert.equal((await a.read(conflicts[0].id)).body, 'edit on A');
});

test('typing during a sync is not lost', async () => {
  const id = await sharedNote();
  await b.write(id, 'Plan', 'from B');
  await b.syncOk();
  let done = false;
  google.before = async ({ query }) => {
    if (done || query.get('alt') !== 'media') return;
    if ((await a.meta(id)).sync.md5 === google.note('Plan').md5) return;
    done = true;
    await a.write(id, 'Plan', 'typed on A');
  };
  const { conflicts } = await a.syncOk();
  assert.ok(done);
  const bodies = [(await a.read(id)).body, ...(await Promise.all(conflicts.map(async (c) => (await a.read(c.id)).body)))];
  assert.deepEqual(bodies.sort(), ['from B', 'typed on A']);
});

test('a sync that stops halfway finishes next time without duplicates', async () => {
  for (let n = 0; n < 6; n++) await a.add(`Note ${n}`);
  let saves = 0;
  // The file is created, but the answer never arrives.
  google.fail = ({ method, path: p }) => method === 'POST' && p.startsWith('/upload') && ++saves > 3 && { status: 500 };
  assert.match((await a.sync()).error, /500/);
  google.fail = null;
  await a.syncOk();
  const names = [...google.files.values()].filter((f) => f.appProperties.kind === 'note').map((f) => f.name);
  assert.equal(names.length, 6);
  assert.equal(new Set(names).size, 6);
  await b.syncOk();
  assert.equal((await b.live()).length, 6);
});

test('busy answers are repeated, and an expired token is renewed', async () => {
  const id = await sharedNote();
  await a.write(id, 'Plan', 'again');
  let failures = 2;
  google.fail = () => failures-- > 0 && { status: 403, reason: 'userRateLimitExceeded' };
  google.accessToken = 'token-2';
  await a.syncOk();
  assert.match(String(google.note('Plan').content), /again/);
});

test('problems are explained', async () => {
  await a.add('Plan');
  google.fail = () => ({ status: 403, reason: 'accessNotConfigured' });
  assert.match((await a.sync()).error, /Turn on the Google Drive API/);
  google.fail = null;
  google.refreshError = 'invalid_grant';
  google.accessToken = 'token-3';
  assert.match((await a.sync()).error, /expired/);
  assert.equal((await a.send('GET', '/api/sync')).data.state, 'signed-out');
  google.close();
  assert.match((await b.sync()).error, /Could not reach Google/);
});

test('a file put in the Drive trash by hand is uploaded again', async () => {
  const id = await sharedNote('safe');
  google.note('Plan').trashed = true;
  await a.syncOk();
  const copies = [...google.files.values()].filter((file) => file.appProperties.noteId === id && !file.trashed);
  assert.equal(copies.length, 1);
  await b.syncOk();
  assert.equal((await b.read(id)).body, 'safe');
  assert.deepEqual(await b.live(), ['Plan']);
});

test('a .md file removed by hand comes back from Drive', async () => {
  const id = await sharedNote('safe');
  await rm(path.join(a.notesDir, (await a.meta(id)).file));
  await a.syncOk();
  assert.equal((await a.read(id)).body, 'safe');
});

test('a note larger than 5 MB syncs', async () => {
  const big = 'x'.repeat(6_000_000);
  const id = await sharedNote(big);
  assert.equal((await b.read(id)).body.length, big.length);
});

test('notes from before sync existed still open', async () => {
  const id = await a.add('Old');
  const data = await a.metadata();
  for (const note of data.notes) delete note.deletedAt;
  await writeFile(path.join(a.notesDir, 'metadata.json'), JSON.stringify(data));
  assert.equal((await a.read(id)).title, 'Old');
  await a.syncOk();
});
