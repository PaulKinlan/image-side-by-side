import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

let dom;

function setupAppEnvironment() {
  dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });

  const globalsToRestore = new Map();
  const bindGlobal = (key, value) => {
    globalsToRestore.set(key, globalThis[key]);
    globalThis[key] = value;
  };

  for (const key of [
    'window',
    'document',
    'Node',
    'HTMLElement',
    'HTMLCanvasElement',
    'HTMLInputElement',
    'Element',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'WheelEvent',
    'MutationObserver',
    'customElements',
    'File',
    'Blob',
    'Image',
  ]) {
    bindGlobal(key, dom.window[key]);
  }

  const drawCalls = [];
  const closedFiles = [];
  const createdDownloads = [];
  const revokedUrls = [];

  // Mock 2D canvas context on HTMLCanvasElement prototype.
  dom.window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type !== '2d') return null;
    return {
      fillStyle: '',
      clearRect: () => {},
      fillRect: () => {},
      drawImage: (source, x, y, w, h) => {
        drawCalls.push({ canvas: this, source, x, y, w, h });
      },
    };
  };

  dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type) {
    cb(new dom.window.Blob(['fake-png'], { type: type || 'image/png' }));
  };

  // Mock createImageBitmap with deterministic dimensions per filename.
  bindGlobal('createImageBitmap', async (file) => {
    if (file.name.includes('corrupt')) {
      throw new Error('Corrupt image bytes');
    }
    const width = file.name.includes('wide') ? 400 : 120;
    const height = file.name.includes('wide') ? 200 : 80;
    return {
      width,
      height,
      filename: file.name,
      close: () => closedFiles.push(file.name),
    };
  });

  const origCreateObjectURL = dom.window.URL.createObjectURL;
  const origRevokeObjectURL = dom.window.URL.revokeObjectURL;
  dom.window.URL.createObjectURL = () => 'blob:mock-export-url';
  dom.window.URL.revokeObjectURL = (url) => revokedUrls.push(url);
  bindGlobal('URL', dom.window.URL);

  const origAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function click() {
    createdDownloads.push({ href: this.href, download: this.download });
  };

  return {
    drawCalls,
    closedFiles,
    createdDownloads,
    revokedUrls,
    cleanup: () => {
      dom.window.URL.createObjectURL = origCreateObjectURL;
      dom.window.URL.revokeObjectURL = origRevokeObjectURL;
      dom.window.HTMLAnchorElement.prototype.click = origAnchorClick;
      for (const [key, val] of globalsToRestore) {
        if (val === undefined) {
          delete globalThis[key];
        } else {
          globalThis[key] = val;
        }
      }
      dom.window.close();
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('App integration behavior', () => {
  let env;

  beforeEach(() => {
    env = setupAppEnvironment();
  });

  afterEach(() => {
    env.cleanup();
  });

  it('loads images via input & drop, handles errors gracefully, syncs zoom, swaps, clears, and exports', async () => {
    const { h, render } = await import('preact');
    const { default: App } = await import('../src/components/App/index.tsx');

    const root = document.getElementById('app');
    render(h(App, {}), root);
    await flushMicrotasks();

    assert.equal(root.querySelector('h1')?.textContent, 'Image Side by Side');
    const leftInput = root.querySelector('#file-input-left');
    const rightInput = root.querySelector('#file-input-right');
    assert.ok(leftInput && rightInput);
    assert.equal(leftInput.getAttribute('accept'), 'image/*');

    // Load left image via file input.
    const leftFile = new File(['a'], 'left-wide.png', { type: 'image/png' });
    Object.defineProperty(leftInput, 'files', { value: [leftFile], configurable: true });
    leftInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await flushMicrotasks();

    assert.ok(root.textContent.includes('left-wide.png · 400 × 200'));
    assert.equal(env.drawCalls.length, 1);

    // Dropping a corrupt file shows accessible alert and preserves existing left image.
    const corruptFile = new File(['bad'], 'corrupt.png', { type: 'image/png' });
    const leftDrop = root.querySelectorAll('file-drop')[0];
    const { FileDropEvent } = await import('../src/components/App/custom-els/FileDrop/index.ts');
    leftDrop.dispatchEvent(new FileDropEvent('filedrop', { action: 'drop', file: corruptFile }));
    await flushMicrotasks();

    const alertEl = root.querySelector('[role="alert"]');
    assert.ok(alertEl);
    assert.ok(alertEl.textContent.includes('Failed to load left image'));
    assert.ok(root.textContent.includes('left-wide.png · 400 × 200'));

    // Dismiss alert.
    alertEl.querySelector('button').click();
    await flushMicrotasks();
    assert.equal(root.querySelector('[role="alert"]'), null);

    // Paste second image at document level -> automatically lands in empty right pane.
    const rightFile = new File(['b'], 'right.png', { type: 'image/png' });
    const pasteEvent = new dom.window.Event('paste', { cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => rightFile }], files: [rightFile] },
    });
    document.dispatchEvent(pasteEvent);
    await flushMicrotasks();

    assert.ok(root.textContent.includes('right.png · 120 × 80'));

    // Sync zoom: zooming left <pinch-zoom> updates right <pinch-zoom> too.
    const [pzLeft, pzRight] = root.querySelectorAll('pinch-zoom');
    pzLeft.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 });
    pzRight.getBoundingClientRect = () => ({ left: 400, top: 0, right: 800, bottom: 400, width: 400, height: 400 });

    pzLeft.zoomBy(2, true);
    await flushMicrotasks();
    assert.equal(pzLeft.scale, 2);
    assert.equal(pzRight.scale, 2);
    assert.ok(root.textContent.includes('200%'));

    // Disable sync zoom -> zooming left leaves right unchanged.
    const syncBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Sync zoom');
    assert.equal(syncBtn.getAttribute('aria-pressed'), 'true');
    syncBtn.click();
    await flushMicrotasks();
    assert.equal(syncBtn.getAttribute('aria-pressed'), 'false');

    pzLeft.zoomBy(1.5, true);
    await flushMicrotasks();
    assert.equal(pzLeft.scale, 3);
    assert.equal(pzRight.scale, 2);
    assert.ok(root.textContent.includes('300%'));

    // Focusing the right pane updates toolbar zoom readout to right pane's scale.
    pzRight.dispatchEvent(new dom.window.Event('focus'));
    await flushMicrotasks();
    assert.ok(root.textContent.includes('200%'));

    // Swap images -> left & right metadata swap cleanly.
    const swapBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Swap');
    swapBtn.click();
    await flushMicrotasks();
    const footers = root.querySelectorAll('[class*="metaText"]');
    assert.ok(footers[0].textContent.includes('right.png · 120 × 80'));
    assert.ok(footers[1].textContent.includes('left-wide.png · 400 × 200'));
    assert.ok(root.textContent.includes('200%'));

    // Export PNG -> produces composite PNG download and revokes object URL.
    const exportBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Export PNG');
    exportBtn.click();
    await flushMicrotasks();
    assert.equal(env.createdDownloads.length, 1);
    assert.equal(env.createdDownloads[0].download, 'side-by-side.png');
    assert.deepEqual(env.revokedUrls, ['blob:mock-export-url']);

    // Clear left pane -> closes its ImageBitmap and keeps right pane's 300% zoom readout.
    const clearLeftBtn = root.querySelector('button[aria-label="Clear left image"]');
    clearLeftBtn.click();
    await flushMicrotasks();
    assert.deepEqual(env.closedFiles, ['right.png']);
    assert.ok(root.textContent.includes('300%'));

    // Unmount closes remaining ImageBitmap.
    render(null, root);
    assert.deepEqual(env.closedFiles, ['right.png', 'left-wide.png']);
  });
});
