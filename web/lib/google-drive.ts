import 'server-only';
import { accessToken, SyncError } from './google-auth';

// The few Google Drive calls that sync needs. There is no delete: sync never deletes files.

const API = process.env.GOOGLE_URL ?? 'https://www.googleapis.com';
const FIELDS = 'id,name,md5Checksum,appProperties,createdTime,trashed';
const MULTIPART_LIMIT = 5_000_000; // larger files must use a resumable upload

export type DriveFile = {
  id: string;
  name: string;
  md5Checksum?: string; // changes whenever the content changes
  appProperties?: Record<string, string>; // our own details, hidden from the user
  createdTime: string;
  trashed: boolean;
};

export type FileInfo = {
  name: string;
  mimeType: string;
  appProperties: Record<string, string | null>; // null removes a value
  parents?: string[];
};

async function explain(response: Response): Promise<{ reason: string; message: string }> {
  const body = await response.json().catch(() => null);
  const reason = String(body?.error?.errors?.[0]?.reason ?? '');
  const message =
    {
      accessNotConfigured: 'Turn on the Google Drive API in your Google Cloud project, wait a minute, then sync again.',
      storageQuotaExceeded: 'Your Google Drive is full.',
    }[reason] ?? `Google Drive answered with an error (${response.status}${reason && `, ${reason}`}). Try again.`;
  return { reason, message };
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const token = await accessToken();
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new SyncError('Could not reach Google Drive. Check your internet connection.');
    }
    if (response.ok || response.status === 404) return response;
    if (response.status === 401 && attempt === 1) {
      await accessToken(true);
      continue;
    }
    const { reason, message } = await explain(response);
    const busy = response.status === 429 || /rateLimitExceeded/i.test(reason);
    // After a server error a new file may exist already, so creating it is not repeated.
    const canRepeat = busy || (response.status >= 500 && init.method !== 'POST');
    if (!canRepeat || attempt === 4) throw new SyncError(message);
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt + Math.random() * 500));
  }
}

async function found(response: Response): Promise<Response> {
  if (response.status === 404) throw new SyncError('A file is missing in Google Drive. Sync again.');
  return response;
}

// Every file this app made. The permission hides all other files.
export async function listFiles(): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({
      q: 'trashed = false',
      spaces: 'drive',
      pageSize: '1000',
      fields: `nextPageToken,files(${FIELDS})`,
      ...(pageToken && { pageToken }),
    });
    const page = await (await found(await call(`${API}/drive/v3/files?${query}`))).json();
    files.push(...page.files);
    pageToken = page.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

// null when the file is gone or in the trash.
export async function getFile(id: string): Promise<DriveFile | null> {
  const response = await call(`${API}/drive/v3/files/${encodeURIComponent(id)}?fields=${FIELDS}`);
  if (response.status === 404) return null;
  const file: DriveFile = await response.json();
  return file.trashed ? null : file;
}

export async function download(id: string): Promise<Buffer> {
  const response = await found(await call(`${API}/drive/v3/files/${encodeURIComponent(id)}?alt=media`));
  return Buffer.from(await response.arrayBuffer());
}

// Creates a file, or updates the one with this id. Without content only the details change.
export async function saveFile(id: string | null, info: FileInfo, content: Buffer | null): Promise<DriveFile> {
  const method = id ? 'PATCH' : 'POST';
  const file = id ? `/${encodeURIComponent(id)}` : '';
  const json = { 'Content-Type': 'application/json; charset=UTF-8' };
  const details = JSON.stringify(info);

  if (!content) {
    const url = `${API}/drive/v3/files${file}?fields=${FIELDS}`;
    return (await found(await call(url, { method, headers: json, body: details }))).json();
  }

  const upload = (type: string) => `${API}/upload/drive/v3/files${file}?uploadType=${type}&fields=${FIELDS}`;
  if (content.length > MULTIPART_LIMIT) {
    const start = await found(await call(upload('resumable'), { method, headers: json, body: details }));
    const address = start.headers.get('location');
    if (!address) throw new SyncError('Google Drive did not accept the upload. Try again.');
    return (await found(await call(address, { method: 'PUT', body: new Uint8Array(content) }))).json();
  }
  const boundary = `notes-${crypto.randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${details}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: ${info.mimeType}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const headers = { 'Content-Type': `multipart/related; boundary=${boundary}` };
  return (await found(await call(upload('multipart'), { method, headers, body }))).json();
}

export async function accountEmail(): Promise<string | null> {
  const response = await found(await call(`${API}/drive/v3/about?fields=user(emailAddress)`));
  return (await response.json()).user?.emailAddress ?? null;
}
