# Image Side by Side

A fast, client-side web app for comparing two images side by side with synchronized pan & zoom, drag-and-drop, clipboard paste, and composite PNG export.

## Features

- **Flexible image loading**: Drag and drop, paste from clipboard (`Ctrl/Cmd + V`), or choose local image files independently for left and right panes.
- **Pan & pinch-zoom**: Scroll or pinch to zoom around the cursor, drag to pan, or use keyboard navigation (`Arrow` keys to pan, `+`/`-` to zoom, `0` to reset).
- **Synchronized view**: Lock pan & zoom across both images or toggle independent inspection, plus crisp pixel rendering (`image-rendering: pixelated`) and instant Left/Right swap.
- **Composite export**: Export the loaded comparison as a single side-by-side PNG (`side-by-side.png`).

## Development

Requires Node.js >= 20.

```sh
npm install
npm start        # Start Vite dev server
npm run typecheck
npm run lint     # Run ESLint
npm run build    # Type-check and build production bundle to build/
npm test         # Run unit & UI integration tests
```
