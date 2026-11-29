import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

const {
  buildExportFilename,
  canvasToPngBlob,
  decodeImageFile,
  drawImageToCanvas,
  exportCanvasToBlob,
  formatByteSize,
  formatImageMeta,
  renderCompositeCanvas,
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

  it('renders stacked and zero/wide-gap composite canvases accurately', () => {
    const drawCalls = [];
    const fillRects = [];
    dom.window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
      if (type !== '2d') return null;
      return {
        fillStyle: '',
        clearRect: () => {},
        fillRect: (x, y, w, h) => fillRects.push({ x, y, w, h, fillStyle: this.fillStyle }),
        drawImage: (source, x, y, w, h) => drawCalls.push({ source, x, y, w, h }),
      };
    };

    const topImg = { bitmap: { id: 'top' }, width: 100, height: 50, close: () => {} };
    const bottomImg = { bitmap: { id: 'bottom' }, width: 200, height: 100, close: () => {} };

    // Stacked layout scales top image width proportionally to match bottom width (200), height becomes 100 each.
    const stacked16 = renderCompositeCanvas(topImg, bottomImg, { layout: 'stacked', gap: 16 });
    assert.equal(stacked16.width, 200);
    assert.equal(stacked16.height, 100 + 16 + 100);
    assert.equal(fillRects.length, 1);
    assert.deepEqual(
      { x: fillRects[0].x, y: fillRects[0].y, w: fillRects[0].w, h: fillRects[0].h },
      { x: 0, y: 100, w: 200, h: 16 },
    );
    assert.deepEqual(drawCalls, [
      { source: topImg.bitmap, x: 0, y: 0, w: 200, h: 100 },
      { source: bottomImg.bitmap, x: 0, y: 116, w: 200, h: 100 },
    ]);

    // Zero gap omits divider fillRect.
    fillRects.length = 0;
    const zeroGap = renderCompositeCanvas(topImg, bottomImg, { layout: 'side-by-side', gap: 0 });
    assert.equal(zeroGap.width, 400);
    assert.equal(zeroGap.height, 100);
    assert.equal(fillRects.length, 0);
  });

  it('exports PNG/WebP/JPEG blobs (filling white backdrop for JPEG), builds filenames, and formats byte sizes', async () => {
    const backdropOperations = [];
    const toBlobCalls = [];

    dom.window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
      if (type !== '2d') return null;
      const ops = backdropOperations;
      let currentFillStyle = '';
      return {
        set fillStyle(val) {
          currentFillStyle = val;
        },
        get fillStyle() {
          return currentFillStyle;
        },
        clearRect: () => {},
        fillRect: (x, y, w, h) => ops.push({ op: 'fillRect', fillStyle: currentFillStyle, x, y, w, h }),
        drawImage: (source, x, y) => ops.push({ op: 'drawImage', source, x, y }),
      };
    };

    dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type, quality) {
      toBlobCalls.push({ canvas: this, type, quality });
      cb(new dom.window.Blob(['encoded'], { type }));
    };

    const canvas = dom.window.document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;

    const pngBlob = await exportCanvasToBlob(canvas, 'image/png');
    assert.equal(pngBlob.type, 'image/png');
    assert.equal(toBlobCalls[0].type, 'image/png');
    assert.equal(toBlobCalls[0].quality, undefined);
    assert.equal(backdropOperations.length, 0);

    const webpBlob = await exportCanvasToBlob(canvas, 'image/webp', 0.85);
    assert.equal(webpBlob.type, 'image/webp');
    assert.equal(toBlobCalls[1].type, 'image/webp');
    assert.equal(toBlobCalls[1].quality, 0.85);
    assert.equal(backdropOperations.length, 0);

    const jpegBlob = await exportCanvasToBlob(canvas, 'image/jpeg');
    assert.equal(jpegBlob.type, 'image/jpeg');
    assert.equal(toBlobCalls[2].type, 'image/jpeg');
    assert.equal(toBlobCalls[2].quality, 0.92);
    assert.notEqual(toBlobCalls[2].canvas, canvas);
    assert.deepEqual(backdropOperations, [
      { op: 'fillRect', fillStyle: '#ffffff', x: 0, y: 0, w: 320, h: 180 },
      { op: 'drawImage', source: canvas, x: 0, y: 0 },
    ]);

    assert.equal(buildExportFilename('image/png', 'side-by-side'), 'side-by-side.png');
    assert.equal(buildExportFilename('image/webp', 'side-by-side'), 'side-by-side.webp');
    assert.equal(buildExportFilename('image/jpeg', 'side-by-side'), 'side-by-side.jpg');
    assert.equal(buildExportFilename('image/jpeg', 'stacked'), 'stacked.jpg');

    assert.equal(formatByteSize(0), '0 B');
    assert.equal(formatByteSize(-10), '0 B');
    assert.equal(formatByteSize(NaN), '0 B');
    assert.equal(formatByteSize(512), '512 B');
    assert.equal(formatByteSize(1536), '1.5 KB');
    assert.equal(formatByteSize(2 * 1024 * 1024), '2.00 MB');
  });
});
