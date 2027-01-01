// A pretend Google for tests: OAuth with PKCE, and the parts of the Drive API that sync uses.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const md5 = (data) => createHash('md5').update(data).digest('hex');

export async function startFakeGoogle() {
  const files = new Map();
  const codes = new Map();
  const uploads = new Map();
  const google = {
    files,
    calls: [],
    fail: null, // (request) => status to answer with, or nothing
    before: null, // (request) => void, to change things at a precise moment
    refreshError: null,
    denyScope: false,
    accessToken: 'token-1',
  };

  const view = (file) => ({
    id: file.id,
    name: file.name,
    md5Checksum: file.content && md5(file.content),
    appProperties: file.appProperties,
    createdTime: file.createdTime,
    trashed: file.trashed,
  });

  function save(id, info, content) {
    const file = files.get(id) ?? {
      id: randomUUID(),
      createdTime: new Date().toISOString(),
      trashed: false,
      appProperties: {},
    };
    const { appProperties = {}, ...rest } = info;
    Object.assign(file, rest);
    for (const [key, value] of Object.entries(appProperties)) {
      if (value === null) delete file.appProperties[key];
      else file.appProperties[key] = value;
      if (value !== null && Buffer.byteLength(key + value) > 124) throw new Error('appProperties value too long');
    }
    if (content) file.content = content;
    files.set(file.id, file);
    return view(file);
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, google.url);
    const request = { method: req.method, path: url.pathname, query: url.searchParams };
    google.calls.push(request);
    const json = (data, status = 200, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };

    if (url.pathname === '/o/oauth2/v2/auth') {
      const code = randomUUID();
      codes.set(code, url.searchParams);
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('state', url.searchParams.get('state'));
      back.searchParams.set('code', code);
      res.writeHead(302, { Location: String(back) });
      return res.end();
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(String(body));
      if (form.get('client_id') !== 'test-client' || form.get('client_secret') !== 'test-secret') {
        return json({ error: 'invalid_client' }, 401);
      }
      const tokens = { access_token: google.accessToken, expires_in: 3600 };
      if (form.get('grant_type') === 'refresh_token') {
        return google.refreshError ? json({ error: google.refreshError }, 400) : json(tokens);
      }
      const asked = codes.get(form.get('code'));
      codes.delete(form.get('code'));
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (asked?.get('code_challenge') !== challenge || asked.get('redirect_uri') !== form.get('redirect_uri')) {
        return json({ error: 'invalid_grant' }, 400);
      }
      return json({ ...tokens, refresh_token: 'refresh', scope: google.denyScope ? 'openid' : asked.get('scope') });
    }

    if (req.headers.authorization !== `Bearer ${google.accessToken}`) return json({ error: {} }, 401);
    await google.before?.(request);
    const failure = google.fail?.(request);
    if (failure) return json({ error: { errors: [{ reason: failure.reason ?? 'backendError' }] } }, failure.status);

    if (url.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'tester@example.com' } });
    if (uploads.has(url.pathname)) return json(save(...uploads.get(url.pathname), body));
    const id = url.pathname.match(/\/drive\/v3\/files\/([^/]+)$/)?.[1];
    if (id && !files.has(id)) return json({ error: {} }, 404);
    if (req.method === 'DELETE') throw new Error('Sync must never delete a file');
    if (req.method === 'GET' && id) {
      if (url.searchParams.get('alt') !== 'media') return json(view(files.get(id)));
      res.writeHead(200);
      return res.end(files.get(id).content);
    }
    if (req.method === 'GET') {
      // Two files per page, so paging is tested too.
      const all = [...files.values()].filter((file) => !file.trashed);
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const next = start + 2 < all.length ? { nextPageToken: String(start + 2) } : {};
      return json({ files: all.slice(start, start + 2).map(view), ...next });
    }
    const type = url.searchParams.get('uploadType');
    if (type === 'resumable') {
      const address = `/upload-session/${randomUUID()}`;
      uploads.set(address, [id, JSON.parse(body)]);
      return json({}, 200, { Location: google.url + address });
    }
    if (type === 'multipart') {
      if (body.length > 5_200_000) return json({ error: {} }, 413);
      const boundary = req.headers['content-type'].match(/boundary=(.*)$/)[1];
      const text = body.toString('latin1');
      const [first, second] = text.split(`--${boundary}`).slice(1, 3);
      const part = (raw) => Buffer.from(raw.slice(raw.indexOf('\r\n\r\n') + 4, -2), 'latin1');
      return json(save(id, JSON.parse(part(first)), part(second)));
    }
    return json(save(id, JSON.parse(body)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  google.url = `http://127.0.0.1:${server.address().port}`;
  google.close = () => {
    server.closeAllConnections();
    server.close();
  };
  // The notes in Drive, by title.
  google.note = (name) => [...files.values()].find((file) => file.name === `${name}.md`);
  return google;
}
