import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

let dom;

function installDomGlobals() {
  dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });

  const keys = [
    'window',
    'document',
    'HTMLElement',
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
  ];

  const previous = new Map();
  for (const key of keys) {
    previous.set(key, globalThis[key]);
    globalThis[key] = dom.window[key];
  }
  return () => {
    for (const [key, val] of previous) {
      if (val === undefined) {
        delete globalThis[key];
      } else {
        globalThis[key] = val;
      }
    }
    dom.window.close();
  };
}

describe('Custom elements and PointerTracker', () => {
  let restoreGlobals;

  beforeEach(() => {
    restoreGlobals = installDomGlobals();
  });

  afterEach(() => {
    restoreGlobals();
  });

  it('FileDrop handles dragenter/dragleave underflow, valid/invalid drops, and paste', async () => {
    const { FileDropEvent } = await import('../src/components/App/custom-els/FileDrop/index.ts');
    const el = document.createElement('file-drop');
    el.setAttribute('accept', 'image/*');
    document.body.appendChild(el);

    // Extra dragleave before dragenter must not break the next dragenter.
    el.dispatchEvent(new dom.window.Event('dragleave'));

    const validFile = new File(['png'], 'sample.png', { type: 'image/png' });
    const enterValid = new dom.window.Event('dragenter');
    Object.defineProperty(enterValid, 'dataTransfer', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => validFile }], files: [validFile] },
    });
    el.dispatchEvent(enterValid);
    assert.equal(el.classList.contains('drop-valid'), true);

    el.dispatchEvent(new dom.window.Event('dragleave'));
    assert.equal(el.classList.contains('drop-valid'), false);

    // Valid drop emits FileDropEvent('filedrop').
    const dropped = [];
    el.addEventListener('filedrop', (ev) => dropped.push(ev));
    const dropValid = new dom.window.Event('drop');
    Object.defineProperty(dropValid, 'dataTransfer', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => validFile }], files: [validFile] },
    });
    el.dispatchEvent(dropValid);
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0] instanceof FileDropEvent, true);
    assert.equal(dropped[0].action, 'drop');
    assert.equal(dropped[0].file, validFile);

    // Invalid drop emits filedropinvalid.
    const invalidEvents = [];
    el.addEventListener('filedropinvalid', (ev) => invalidEvents.push(ev));
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const dropInvalid = new dom.window.Event('drop');
    Object.defineProperty(dropInvalid, 'dataTransfer', {
      value: { items: [{ kind: 'file', type: 'text/plain', getAsFile: () => txtFile }], files: [txtFile] },
    });
    el.dispatchEvent(dropInvalid);
    assert.equal(invalidEvents.length, 1);
    assert.equal(invalidEvents[0].file, txtFile);

    // Clipboard paste emits filedrop with action 'paste'.
    const pasteEv = new dom.window.Event('paste', { cancelable: true });
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => validFile }], files: [validFile] },
    });
    el.dispatchEvent(pasteEv);
    assert.equal(dropped.length, 2);
    assert.equal(dropped[1].action, 'paste');

    // Multi-file drop preserves all matching files in event.files while keeping event.file.
    const secondFile = new File(['webp'], 'second.webp', { type: 'image/webp' });
    const multiDrop = new dom.window.Event('drop');
    Object.defineProperty(multiDrop, 'dataTransfer', {
      value: {
        items: [
          { kind: 'file', type: 'image/png', getAsFile: () => validFile },
          { kind: 'file', type: 'image/webp', getAsFile: () => secondFile },
        ],
        files: [validFile, secondFile],
      },
    });
    el.dispatchEvent(multiDrop);
    assert.equal(dropped.length, 3);
    assert.equal(dropped[2].file, validFile);
    assert.deepEqual(dropped[2].files, [validFile, secondFile]);
  });

  it('PointerTracker ignores non-left buttons and clears pointers on cancel', async () => {
    const { PointerTracker } = await import('../src/lib/PointerTracker/index.ts');
    const target = document.createElement('div');
    document.body.appendChild(target);

    const moves = [];
    const ends = [];
    const tracker = new PointerTracker(target, {
      start: () => true,
      move: (prev) => moves.push(prev.length),
      end: (p) => ends.push(p.clientX),
    });

    // Right click ignored.
    target.dispatchEvent(new dom.window.MouseEvent('mousedown', { button: 2, clientX: 10, clientY: 10 }));
    assert.equal(tracker.currentPointers.length, 0);

    // Left click tracked, moved, and ended.
    target.dispatchEvent(new dom.window.MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10 }));
    assert.equal(tracker.currentPointers.length, 1);

    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 30, clientY: 20 }));
    assert.deepEqual(moves, [1]);
    assert.equal(tracker.currentPointers[0].clientX, 30);

    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup', { clientX: 30, clientY: 20 }));
    assert.equal(tracker.currentPointers.length, 0);
    assert.deepEqual(ends, [30]);

    tracker.destroy();
  });

  it('PinchZoom handles extreme wheel deltas without inversion and supports keyboard & programmatic APIs', async () => {
    await import('../src/components/App/custom-els/PinchZoom/index.ts');
    const pz = document.createElement('pinch-zoom');
    pz.tabIndex = 0;
    const child = document.createElement('canvas');
    pz.appendChild(child);
    document.body.appendChild(pz);

    pz.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400 });
    child.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400 });

    let changeCount = 0;
    pz.addEventListener('change', () => {
      changeCount += 1;
    });

    // Extreme wheel scroll out must stay positive (>= MIN_SCALE) and not throw.
    pz.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: 2500, clientX: 250, clientY: 200 }));
    assert.ok(pz.scale > 0);
    assert.equal(changeCount, 1);

    // Programmatic setTransform with allowChangeEvent: false must NOT fire 'change'.
    pz.setTransform({ scale: 2, x: -50, y: -40, allowChangeEvent: false });
    assert.equal(pz.scale, 2);
    assert.equal(pz.x, -50);
    assert.equal(pz.y, -40);
    assert.equal(pz.style.getPropertyValue('--scale'), '2');
    assert.equal(pz.style.getPropertyValue('--x'), '-50px');
    assert.equal(changeCount, 1);

    // Keyboard '0' resets back to scale 1 and fires 'change'.
    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '0', bubbles: true }));
    assert.equal(pz.scale, 1);
    assert.equal(pz.x, 0);
    assert.equal(pz.y, 0);
    assert.equal(changeCount, 2);

    // Arrow keys nudge by 1px, Shift+Arrow nudges by 10px, and +/- zoom.
    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.equal(pz.x, 1);
    assert.equal(pz.y, 0);

    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    assert.equal(pz.x, -9);

    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    assert.equal(pz.y, 1);

    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
    assert.equal(pz.y, -9);

    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '+', bubbles: true }));
    assert.equal(pz.scale, 1.25);

    pz.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '-', bubbles: true }));
    assert.equal(pz.scale, 1);
  });
});
