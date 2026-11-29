import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

const {
  canvasToPngBlob,
  decodeImageFile,
  drawImageToCanvas,
  formatImageMeta,
  renderSideBySideCanvas,
} = await import('../src/lib/util.ts');

describe('image utility helpers', () => {
  let dom;
  let prevDocument;
  let prevURL;
  let prevImage;
  let prevCreateImageBitmap;

  beforeEach(() => {
    dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
    prevDocument = globalThis.document;
    prevURL = globalThis.URL;
    prevImage = globalThis.Image;
    prevCreateImageBitmap = globalThis.createImageBitmap;

    globalThis.document = dom.window.document;
    globalThis.URL = dom.window.URL;
    globalThis.Image = dom.window.Image;
  });

  afterEach(() => {
    globalThis.document = prevDocument;
    globalThis.URL = prevURL;
    globalThis.Image = prevImage;
    if (prevCreateImageBitmap === undefined) {
      delete globalThis.createImageBitmap;
    } else {
      globalThis.createImageBitmap = prevCreateImageBitmap;
    }
    dom.window.close();
  });

  it('formats image metadata consistently', () => {
    assert.equal(formatImageMeta('sample.webp', 1920, 1080), 'sample.webp · 1920 × 1080');
  });

  it('rejects non-image files cleanly', async () => {
    const file = new dom.window.File(['hello'], 'notes.txt', { type: 'text/plain' });
    await assert.rejects(() => decodeImageFile(file), /Unsupported file type/);
  });

  it('decodes SVG files via Image fallback and revokes object URLs', async () => {
    const revoked = [];
    dom.window.URL.createObjectURL = () => 'blob:svg-test';
    dom.window.URL.revokeObjectURL = (url) => revoked.push(url);

    class FakeImage {
      set src(val) {
        this._src = val;
        this.naturalWidth = 64;
        this.naturalHeight = 32;
        queueMicrotask(() => this.onload?.());
      }
      get src() {
        return this._src;
      }
    }
    globalThis.Image = FakeImage;
    globalThis.createImageBitmap = async () => {
      throw new Error('createImageBitmap should not be used for SVG');
    };

    const svgFile = new dom.window.File(['<svg></svg>'], 'diagram.svg', { type: 'image/svg+xml' });
    const decoded = await decodeImageFile(svgFile);

    assert.equal(decoded.width, 64);
    assert.equal(decoded.height, 32);
    assert.deepEqual(revoked, ['blob:svg-test']);
    decoded.close();
  });

  it('draws images onto canvas and composites side-by-side export canvas', async () => {
    const drawCalls = [];
    const fillRects = [];
    dom.window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
      if (type !== '2d') return null;
      return {
        fillStyle: '',
        clearRect: () => {},
        fillRect: (x, y, w, h) => fillRects.push({ x, y, w, h }),
        drawImage: (source, x, y, w, h) => drawCalls.push({ source, x, y, w, h }),
      };
    };
    dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type) {
      cb(new dom.window.Blob(['png'], { type }));
    };

    const targetCanvas = dom.window.document.createElement('canvas');
    const leftImg = { bitmap: { id: 'left' }, width: 100, height: 50, close: () => {} };
    const rightImg = { bitmap: { id: 'right' }, width: 200, height: 100, close: () => {} };

    drawImageToCanvas(targetCanvas, leftImg.bitmap, leftImg.width, leftImg.height);
    assert.equal(targetCanvas.width, 100);
    assert.equal(targetCanvas.height, 50);
    assert.equal(drawCalls.length, 1);

    // Side-by-side export scales left image height proportionally to match right height (100).
    const composite = renderSideBySideCanvas(leftImg, rightImg, 4);
    assert.equal(composite.width, 200 + 4 + 200);
    assert.equal(composite.height, 100);
    assert.deepEqual(fillRects, [{ x: 200, y: 0, w: 4, h: 100 }]);

    const blob = await canvasToPngBlob(composite);
    assert.equal(blob.type, 'image/png');

    assert.throws(() => renderSideBySideCanvas(undefined, undefined), /Load at least one image/);
  });
});
