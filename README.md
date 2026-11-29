# Image Side by Side

A client-side web app built with Preact, TypeScript, Custom Elements, and Vite for inspecting two images side by side with synchronized pan and zoom, drag-and-drop, clipboard paste, and composite PNG export.

## Features

- **Flexible image loading:** Drag and drop onto either pane (`<file-drop>`), paste from the clipboard (`Ctrl+V` / `Cmd+V`), or pick local files independently for the left and right viewports.
- **Pan & pinch-zoom:** Scroll or pinch to zoom around the cursor, drag to pan (`Matrix2D` affine transforms via `<pinch-zoom>`), or use keyboard shortcuts (`Arrow` keys to pan, `+`/`-` to zoom, `0` to reset).
- **Synchronized inspection:** Lock pan and zoom across both panes (`Sync zoom`), toggle crisp nearest-neighbor rendering (`Crisp pixels` / `image-rendering: pixelated`), or swap panes (`Swap`).
- **Composite export:** Export the current comparison view as a single side-by-side PNG (`Export PNG` -> `side-by-side.png`).

## Requirements

- Node.js `>= 20`
- npm

## Quick Start

```sh
npm install
npm start
```

### Scripts

- `npm start` / `npm run dev` — Start the Vite development server
- `npm run build` — Type-check with `tsc --noEmit` and build the production bundle into `build/`
- `npm run preview` — Preview the production build locally
- `npm run typecheck` — Run TypeScript type checking (`tsc --noEmit`)
- `npm run lint` — Run ESLint checks (`eslint .`)
- `npm run lintfix` — Auto-fix ESLint issues (`eslint . --fix`)
- `npm test` — Run unit and UI integration tests (`node --test test/*.test.mjs`)

## Project Layout

- `src/index.html`, `src/index.tsx` — Entry HTML and Preact mount point
- `src/components/App/` — Main `App` component and custom elements (`FileDrop`, `PinchZoom`)
- `src/lib/` — `Matrix2D` transform math (`matrix.ts`), `PointerTracker`, file/MIME matching (`file-matching.ts`), and canvas helpers (`util.ts`)
- `test/` — `node:test` + `jsdom` test suite with custom TypeScript loader (`setup-ts-loader.mjs`)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for Contributor License Agreement (CLA) and pull request guidelines.

## License

Licensed under the [Apache License 2.0](LICENSE).
