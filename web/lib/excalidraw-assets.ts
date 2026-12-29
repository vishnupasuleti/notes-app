// Import this before Excalidraw, so it loads fonts from public/fonts and not a CDN.
if (typeof window !== 'undefined') {
  (window as typeof window & { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = '/';
}
