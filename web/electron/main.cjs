// Desktop shell: starts the Next.js server on this machine and shows it in a window.
const { app, BrowserWindow, dialog, shell, utilityProcess } = require('electron');
const { createServer } = require('node:net');
const os = require('node:os');
const path = require('node:path');

const notesDir = process.env.NOTES_DIR ?? path.join(os.homedir(), 'NotesApp');
const serverDir = app.isPackaged
  ? path.join(process.resourcesPath, 'server')
  : path.join(__dirname, '..', '.next', 'standalone');

let window;
let server;
let quitting = false;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let exited = false;
  server = utilityProcess.fork(path.join(serverDir, 'server.js'), [], {
    cwd: serverDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      HOSTNAME: '127.0.0.1', // only this computer can reach it
      PORT: String(port),
      NOTES_DIR: notesDir,
      CONFIG_DIR: process.env.CONFIG_DIR ?? app.getPath('userData'), // Google sign-in, kept apart from the notes
    },
  });
  server.once('exit', () => {
    exited = true;
    if (!quitting && window) {
      dialog.showErrorBox('Notes stopped working', 'Please open the app again.');
      app.exit(1);
    }
  });

  for (let attempt = 0; attempt < 150 && !exited; attempt++) {
    const ready = await fetch(url).then((response) => response.ok, () => false);
    if (ready) return url;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The notes server did not start.');
}

function openWindow(url) {
  window = new BrowserWindow({ width: 1280, height: 860, minWidth: 720, minHeight: 480, show: false });
  window.once('ready-to-show', () => window.show());

  // Links in notes open in the normal browser, never inside the app.
  const openOutside = (target) => {
    if (/^(https?|mailto):/.test(target)) shell.openExternal(target);
  };
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    openOutside(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin === url) return;
    event.preventDefault();
    openOutside(target);
  });

  // The page blocks closing while a save is running. Give it a moment, then ask.
  let blocked = 0;
  window.webContents.on('will-prevent-unload', (event) => {
    if (++blocked <= 4) {
      setTimeout(() => window?.close(), 300);
      return;
    }
    blocked = 0;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: 'Your last changes could not be saved.',
      buttons: ['Keep open', 'Close anyway'],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice === 1) event.preventDefault(); // here this means "close anyway"
  });
  window.on('closed', () => {
    window = undefined;
  });
  window.loadURL(url);
}

// A second copy would write to the same files, so focus the first one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    quitting = true;
    server?.kill();
  });
  app
    .whenReady()
    .then(startServer)
    .then(openWindow)
    .catch((error) => {
      dialog.showErrorBox('Notes could not start', error.message);
      app.exit(1);
    });
}
