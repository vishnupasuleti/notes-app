// Excalidraw downloads its fonts from a CDN unless the app serves them itself.
import { cpSync } from 'node:fs';

cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'public/fonts', { recursive: true });
