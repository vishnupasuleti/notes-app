import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Signs in to Google with OAuth for desktop apps: the browser asks the user for permission,
// then sends a one-time code back to this server, which trades it for tokens.

// Only files this app creates, not the rest of the user's Drive.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

// GOOGLE_URL points the tests at a pretend Google.
const fake = process.env.GOOGLE_URL;
const AUTH_URL = `${fake ?? 'https://accounts.google.com'}/o/oauth2/v2/auth`;
const TOKEN_URL = `${fake ?? 'https://oauth2.googleapis.com'}/token`;

const configDir = process.env.CONFIG_DIR ?? path.join(os.homedir(), '.config', 'notes-app');
const configFile = path.join(/* turbopackIgnore: true */ configDir, 'google.json');

type Config = { clientId: string; clientSecret: string; refreshToken?: string; email?: string };
type Pending = { state: string; verifier: string; redirectUri: string; expires: number };

// Kept on globalThis because each API route may load its own copy of this module.
const shared = globalThis as typeof globalThis & {
  google?: { pending: Pending | null; access: { token: string; expires: number } | null; error: string | null };
};
const google = (shared.google ??= { pending: null, access: null, error: null });

// An error with a message that is safe and useful to show.
export class SyncError extends Error {}

async function readConfig(): Promise<Config | null> {
  try {
    return JSON.parse(await readFile(configFile, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// Readable only by this user: the file holds the key to the app's files in Drive.
async function writeConfig(config: Config) {
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await writeFile(`${configFile}.tmp`, JSON.stringify(config, null, 2), { mode: 0o600 });
  await rename(`${configFile}.tmp`, configFile);
}

export type GoogleStatus = {
  state: 'setup' | 'signed-out' | 'waiting' | 'connected';
  email: string | null;
  error: string | null;
};

export async function googleStatus(): Promise<GoogleStatus> {
  const config = await readConfig();
  const waiting = google.pending !== null && google.pending.expires > Date.now();
  const state = !config ? 'setup' : waiting ? 'waiting' : config.refreshToken ? 'connected' : 'signed-out';
  return { state, email: config?.email ?? null, error: google.error };
}

// Takes the JSON file downloaded from Google Cloud. Returns an error to show, if any.
export async function saveClient(json: unknown): Promise<string | null> {
  const file = json as { installed?: { client_id?: unknown; client_secret?: unknown }; web?: unknown } | null;
  if (file?.web) return 'This is a "Web application" client. Create one with the type "Desktop app".';
  const { client_id: clientId, client_secret: clientSecret } = file?.installed ?? {};
  if (typeof clientId !== 'string' || typeof clientSecret !== 'string') {
    return 'This is not a Google client file. Choose the JSON file you downloaded from Google Cloud.';
  }
  google.access = null;
  google.error = null;
  await writeConfig({ clientId, clientSecret });
  return null;
}

// Returns the Google page to open in the browser.
export async function startSignIn(port: string): Promise<string> {
  const config = await readConfig();
  if (!config) throw new SyncError('Set up Google Drive first.');
  const verifier = randomBytes(32).toString('base64url');
  const pending: Pending = {
    state: randomBytes(32).toString('base64url'),
    verifier,
    redirectUri: `http://127.0.0.1:${port}/api/sync/callback`,
    expires: Date.now() + 10 * 60_000,
  };
  google.pending = pending;
  google.error = null;
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: pending.redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state: pending.state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent', // without this, signing in again gives no refresh token
  });
  return `${AUTH_URL}?${query}`;
}

export function cancelSignIn() {
  google.pending = null;
}

type Tokens = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; error?: string };

async function requestTokens(config: Config, values: Record<string, string>): Promise<Tokens> {
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...values }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new SyncError('Could not reach Google. Check your internet connection.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { ...data, error: data.error ?? `error ${response.status}` };
  google.access = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  return data;
}

// Handles the browser coming back from Google. Returns whether sign-in worked.
export async function finishSignIn(query: URLSearchParams, findEmail: () => Promise<string | null>): Promise<boolean> {
  const pending = google.pending;
  // The state proves that this answer belongs to the sign-in started here.
  if (!pending || pending.expires < Date.now() || query.get('state') !== pending.state) return false;
  google.pending = null;
  try {
    const config = await readConfig();
    const code = query.get('code');
    if (!config || !code) throw new SyncError('Google sign-in was cancelled.');
    const tokens = await requestTokens(config, {
      grant_type: 'authorization_code',
      code,
      code_verifier: pending.verifier,
      redirect_uri: pending.redirectUri,
    });
    if (tokens.error || !tokens.refresh_token) {
      throw new SyncError(`Google did not accept the sign-in (${tokens.error ?? 'no refresh token'}).`);
    }
    if (!tokens.scope?.split(' ').includes(SCOPE)) {
      throw new SyncError('Permission for Google Drive was not given. Connect again and allow it.');
    }
    const signedIn = { ...config, refreshToken: tokens.refresh_token };
    await writeConfig(signedIn);
    const email = await findEmail().catch(() => null); // only to show it
    await writeConfig({ ...signedIn, email: email ?? undefined });
    return true;
  } catch (error) {
    if (!(error instanceof SyncError)) console.error('Google sign-in failed:', error);
    google.error = error instanceof SyncError ? error.message : 'Google sign-in failed.';
    return false;
  }
}

// Forgets the sign-in on this computer only. Other computers stay connected.
export async function signOut() {
  const config = await readConfig();
  google.access = null;
  google.error = null;
  if (config) await writeConfig({ clientId: config.clientId, clientSecret: config.clientSecret });
}

export async function accessToken(renew = false): Promise<string> {
  if (!renew && google.access && google.access.expires > Date.now()) return google.access.token;
  const config = await readConfig();
  if (!config?.refreshToken) throw new SyncError('Connect Google Drive first.');
  const tokens = await requestTokens(config, { grant_type: 'refresh_token', refresh_token: config.refreshToken });
  if (tokens.error === 'invalid_grant') {
    await signOut();
    throw new SyncError('The Google sign-in has expired. Connect again.');
  }
  if (tokens.error) throw new SyncError(`Google did not accept the sign-in (${tokens.error}).`);
  return tokens.access_token;
}
