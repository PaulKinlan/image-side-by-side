import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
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
  const fillCalls = [];
  const toBlobCalls = [];
  const closedFiles = [];
  const createdDownloads = [];
  const revokedUrls = [];

  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origClipboardItem = globalThis.ClipboardItem;

  // Mock 2D canvas context on HTMLCanvasElement prototype.
  dom.window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type !== '2d') return null;
    let currentFillStyle = '';
    return {
      set fillStyle(val) {
        currentFillStyle = val;
      },
      get fillStyle() {
        return currentFillStyle;
      },
      clearRect: () => {},
      fillRect: (x, y, w, h) => {
        fillCalls.push({ canvas: this, fillStyle: currentFillStyle, x, y, w, h });
      },
      drawImage: (source, x, y, w, h) => {
        drawCalls.push({ canvas: this, source, x, y, w, h });
      },
    };
  };

  dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type, quality) {
    const resolvedType = type || 'image/png';
    toBlobCalls.push({ canvas: this, width: this.width, height: this.height, type: resolvedType, quality });
    const payload = resolvedType === 'image/jpeg' ? 'fake-jpeg-bytes-123456' : 'fake-png-bytes';
    cb(new dom.window.Blob([payload], { type: resolvedType }));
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

  const resetPerTest = () => {
    dom.window.document.body.innerHTML = '<div id="app"></div>';
    drawCalls.length = 0;
    fillCalls.length = 0;
    toBlobCalls.length = 0;
    closedFiles.length = 0;
    createdDownloads.length = 0;
    revokedUrls.length = 0;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    } else {
      delete globalThis.navigator;
    }
    if (origClipboardItem === undefined) {
      delete globalThis.ClipboardItem;
    } else {
      globalThis.ClipboardItem = origClipboardItem;
    }
  };

  return {
    drawCalls,
    fillCalls,
    toBlobCalls,
    closedFiles,
    createdDownloads,
    revokedUrls,
    resetPerTest,
    setClipboard: (clipboardObj, clipboardItemCtor) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: { clipboard: clipboardObj },
        configurable: true,
        enumerable: true,
      });
      if (clipboardItemCtor) {
        globalThis.ClipboardItem = clipboardItemCtor;
      } else {
        delete globalThis.ClipboardItem;
      }
    },
    cleanup: () => {
      resetPerTest();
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

  before(() => {
    env = setupAppEnvironment();
  });

  beforeEach(() => {
    env.resetPerTest();
  });

  afterEach(async () => {
    const { render } = await import('preact');
    const root = document.getElementById('app');
    if (root) render(null, root);
    env.resetPerTest();
  });

  after(() => {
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
    const leftRect = { left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 };
    const rightRect = { left: 400, top: 0, right: 800, bottom: 400, width: 400, height: 400 };
    pzLeft.getBoundingClientRect = () => leftRect;
    pzLeft.firstElementChild.getBoundingClientRect = () => leftRect;
    pzRight.getBoundingClientRect = () => rightRect;
    pzRight.firstElementChild.getBoundingClientRect = () => rightRect;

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

  it('supports page-wide 1- and 2-file drops, per-pane 1-file drops, and global paste ignoring editable targets', async () => {
    const { h, render } = await import('preact');
    const { default: App } = await import('../src/components/App/index.tsx');

    const root = document.getElementById('app');
    render(h(App, {}), root);
    await flushMicrotasks();

    // 1. Page-wide drop of 1 image fills the next empty slot (left).
    const first = new File(['1'], 'first-wide.png', { type: 'image/png' });
    const pageDrop1 = new dom.window.Event('drop', { cancelable: true });
    Object.defineProperty(pageDrop1, 'dataTransfer', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => first }], files: [first] },
    });
    document.dispatchEvent(pageDrop1);
    await flushMicrotasks();

    assert.ok(root.textContent.includes('first-wide.png · 400 × 200'));

    // 2. Paste inside an editable element (<select> or <input>) is ignored.
    const layoutSelect = root.querySelector('select[aria-label="Layout"]');
    const ignoredPasteFile = new File(['x'], 'ignored.png', { type: 'image/png' });
    const selectPaste = new dom.window.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(selectPaste, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => ignoredPasteFile }],
        files: [ignoredPasteFile],
      },
    });
    layoutSelect.dispatchEvent(selectPaste);
    await flushMicrotasks();
    assert.equal(root.textContent.includes('ignored.png'), false);

    // 3. Per-pane drop of 1 image directly on right <file-drop> targets the right pane.
    const second = new File(['2'], 'second.png', { type: 'image/png' });
    const rightDropEl = root.querySelectorAll('file-drop')[1];
    const paneDrop = new dom.window.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(paneDrop, 'dataTransfer', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => second }], files: [second] },
    });
    rightDropEl.dispatchEvent(paneDrop);
    await flushMicrotasks();

    let footers = root.querySelectorAll('[class*="metaText"]');
    assert.ok(footers[0].textContent.includes('first-wide.png'));
    assert.ok(footers[1].textContent.includes('second.png'));

    // 4. Page-wide drop of 2 images fills BOTH left and right slots cleanly.
    const batchLeft = new File(['a'], 'batch-a.png', { type: 'image/png' });
    const batchRight = new File(['b'], 'batch-b-wide.png', { type: 'image/png' });
    const pageDrop2 = new dom.window.Event('drop', { cancelable: true });
    Object.defineProperty(pageDrop2, 'dataTransfer', {
      value: {
        items: [
          { kind: 'file', type: 'image/png', getAsFile: () => batchLeft },
          { kind: 'file', type: 'image/png', getAsFile: () => batchRight },
        ],
        files: [batchLeft, batchRight],
      },
    });
    document.dispatchEvent(pageDrop2);
    await flushMicrotasks();

    footers = root.querySelectorAll('[class*="metaText"]');
    assert.ok(footers[0].textContent.includes('batch-a.png · 120 × 80'));
    assert.ok(footers[1].textContent.includes('batch-b-wide.png · 400 × 200'));

    render(null, root);
  });

  it('handles S swap shortcut, arrow nudging, layout/gap/format export, byte-size preview, and clipboard copy', async () => {
    const { h, render } = await import('preact');
    const { default: App } = await import('../src/components/App/index.tsx');

    const root = document.getElementById('app');
    render(h(App, {}), root);
    await flushMicrotasks();

    // Load both images via 2-file drop.
    const leftFile = new File(['a'], 'left-wide.png', { type: 'image/png' });
    const rightFile = new File(['b'], 'right.png', { type: 'image/png' });
    const drop2 = new dom.window.Event('drop', { cancelable: true });
    Object.defineProperty(drop2, 'dataTransfer', {
      value: {
        items: [
          { kind: 'file', type: 'image/png', getAsFile: () => leftFile },
          { kind: 'file', type: 'image/png', getAsFile: () => rightFile },
        ],
        files: [leftFile, rightFile],
      },
    });
    document.dispatchEvent(drop2);
    await flushMicrotasks();

    const [pzLeft, pzRight] = root.querySelectorAll('pinch-zoom');
    const leftRect = { left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 };
    const rightRect = { left: 400, top: 0, right: 800, bottom: 400, width: 400, height: 400 };
    pzLeft.getBoundingClientRect = () => leftRect;
    pzLeft.firstElementChild.getBoundingClientRect = () => leftRect;
    pzRight.getBoundingClientRect = () => rightRect;
    pzRight.firstElementChild.getBoundingClientRect = () => rightRect;

    // S shortcut swaps left and right images.
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true }));
    await flushMicrotasks();
    let footers = root.querySelectorAll('[class*="metaText"]');
    assert.ok(footers[0].textContent.includes('right.png'));
    assert.ok(footers[1].textContent.includes('left-wide.png'));

    // S inside <select> must NOT swap.
    const layoutSelect = root.querySelector('select[aria-label="Layout"]');
    layoutSelect.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'S', bubbles: true, cancelable: true }));
    await flushMicrotasks();
    footers = root.querySelectorAll('[class*="metaText"]');
    assert.ok(footers[0].textContent.includes('right.png'));

    // Arrow nudging (1px fine, Shift+Arrow 10px) and + / - / 0 shortcuts.
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await flushMicrotasks();
    assert.equal(pzRight.x, 1);
    assert.equal(pzLeft.x, 1);

    document.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true, cancelable: true }),
    );
    await flushMicrotasks();
    assert.equal(pzRight.y, 10);

    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }));
    await flushMicrotasks();
    assert.equal(pzRight.scale, 1.25);

    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true }));
    await flushMicrotasks();
    assert.equal(pzRight.scale, 1);
    assert.equal(pzRight.x, 0);

    // Change layout to stacked, gap to 16px, and export format to JPEG.
    layoutSelect.value = 'stacked';
    layoutSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    const gapSelect = root.querySelector('select[aria-label="Pane gap"]');
    gapSelect.value = '16';
    gapSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    const formatSelect = root.querySelector('select[aria-label="Export format"]');
    formatSelect.value = 'image/jpeg';
    formatSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await flushMicrotasks();

    const workspace = root.querySelector('main');
    assert.equal(workspace.getAttribute('data-layout'), 'stacked');
    assert.equal(workspace.style.getPropertyValue('--workspace-gap'), '16px');

    // Wait for debounced estimated byte-size preview.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await flushMicrotasks();
    const sizeBadge = root.querySelector('[aria-label="Estimated output size"]');
    assert.ok(sizeBadge);
    assert.equal(sizeBadge.textContent.trim(), '~22 B');

    // Export JPEG: verifies stacked dimensions (400 x (267 + 16 + 200) = 400 x 483), white backdrop, and filename.
    env.fillCalls.length = 0;
    env.toBlobCalls.length = 0;
    const exportBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Export JPEG');
    assert.ok(exportBtn);
    exportBtn.click();
    await flushMicrotasks();

    assert.equal(env.createdDownloads.length, 1);
    assert.equal(env.createdDownloads[0].download, 'stacked.jpg');
    const lastToBlob = env.toBlobCalls.at(-1);
    assert.equal(lastToBlob.type, 'image/jpeg');
    assert.equal(lastToBlob.width, 400);
    assert.equal(lastToBlob.height, 483);
    assert.ok(env.fillCalls.some((c) => c.fillStyle === '#ffffff' && c.w === 400 && c.h === 483));

    // Clipboard copy: unsupported fallback reports error gracefully.
    env.setClipboard(undefined, undefined);
    const copyBtn = root.querySelector('button[aria-label="Copy composite image to clipboard"]');
    copyBtn.click();
    await flushMicrotasks();
    assert.ok(root.querySelector('[role="alert"]')?.textContent.includes('not supported'));

    // Clipboard copy: mocked navigator.clipboard.write + ClipboardItem succeeds.
    const writtenItems = [];
    class MockClipboardItem {
      constructor(items) {
        this.items = items;
      }
      static supports() {
        return true;
      }
    }
    env.setClipboard({ write: async (items) => writtenItems.push(...items) }, MockClipboardItem);
    copyBtn.click();
    await flushMicrotasks();
    assert.equal(root.querySelector('[role="alert"]'), null);
    assert.equal(writtenItems.length, 1);
    assert.ok(writtenItems[0].items['image/jpeg']);
    assert.equal(copyBtn.textContent.trim(), 'Copied!');

    // Clipboard copy rejection reports error cleanly.
    env.setClipboard(
      {
        write: async () => {
          throw new Error('Permission denied');
        },
      },
      MockClipboardItem,
    );
    copyBtn.click();
    await flushMicrotasks();
    assert.ok(root.querySelector('[role="alert"]')?.textContent.includes('Permission denied'));

    render(null, root);
  });
});
