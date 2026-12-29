import 'server-only';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { baseURL, runningModel } from './ai';

export type AiStatus = {
  state: 'on' | 'off' | 'starting' | 'stopping';
  model: string | null;
  canStop: boolean; // false when the model was started outside the app
  error: string | null;
};

type Process = { child: ChildProcess; stopping: boolean };

// Kept on globalThis because each API route may load its own copy of this module.
const shared = globalThis as typeof globalThis & { ai?: { process: Process | null; error: string | null } };
const ai = (shared.ai ??= { process: null, error: null });

export async function aiStatus(): Promise<AiStatus> {
  const model = await runningModel();
  const state = ai.process?.stopping ? 'stopping' : model ? 'on' : ai.process ? 'starting' : 'off';
  return { state, model, canStop: ai.process !== null, error: ai.error };
}

export async function turnOn() {
  if (ai.process || (await runningModel()) || ai.process) return;
  const { hostname, port } = new URL(baseURL);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    ai.error = 'The model runs on another computer. Start it there.';
    return;
  }

  // PORT must be set here: this server has its own PORT, which the script would pick up.
  const child = spawn('bash', [path.join(process.cwd(), 'scripts', 'run_with_app.sh'), 'small'], {
    env: { ...process.env, PORT: port || '80' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const current: Process = { child, stopping: false };
  ai.process = current;
  ai.error = null;

  let log = '';
  const keep = (chunk: Buffer) => {
    log = (log + chunk).slice(-4000);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.stdin.on('error', () => {}); // the model may already be gone when we close its input

  const finished = (reason: string) => {
    if (ai.process !== current) return;
    ai.process = null;
    if (!current.stopping) {
      console.error('The model stopped:', reason, log);
      const lastError = log.split('\n').findLast((line) => /error|not found/i.test(line));
      ai.error = `The model stopped. ${lastError?.trim().slice(-200) ?? reason}`;
    }
  };
  child.on('error', (error) => finished(error.message));
  child.on('exit', (code) => finished(`Exit code ${code}.`));
}

export function turnOff() {
  if (!ai.process) return;
  ai.process.stopping = true;
  ai.process.child.stdin?.end();
}
