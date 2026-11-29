import { matchesAccept } from './file-matching';

export interface DecodedImage {
  bitmap: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  close: () => void;
}

/** Draw a decoded bitmap or image element onto a canvas at full natural resolution. */
export function drawImageToCanvas(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  width: number,
  height: number,
): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
}

/**
 * Decode an image `File`/`Blob` into a drawable bitmap, using `<img>` decoding
 * for SVG images or environments where `createImageBitmap` is unavailable.
 */
export async function decodeImageFile(file: File): Promise<DecodedImage> {
  if (!matchesAccept(file.type, file.name, 'image/*')) {
    throw new Error(`Unsupported file type${file.type ? ` (${file.type})` : ''}. Please select an image file.`);
  }

  const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

  if (typeof createImageBitmap === 'function' && !isSvg) {
    const bitmap = await createImageBitmap(file);
    return {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => {
        if (typeof bitmap.close === 'function') bitmap.close();
      },
    };
  }

  return decodeViaHtmlImage(file);
}

function decodeViaHtmlImage(blob: Blob): Promise<DecodedImage> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.reject(new Error('Image decoding is unavailable in this environment.'));
  }

  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();

  return new Promise<DecodedImage>((resolve, reject) => {
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      cleanup();
      if (!width || !height) {
        reject(new Error('Image has zero dimensions.'));
        return;
      }
      resolve({
        bitmap: img,
        width,
        height,
        close: () => {
          img.src = '';
        },
      });
    };

    img.onerror = () => {
      cleanup();
      reject(new Error('Could not decode image file.'));
    };

    img.src = objectUrl;
  });
}

/** Encode a canvas to a PNG `Blob`. */
export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to encode PNG output');
  return blob;
}

/**
 * Render one or two loaded images side by side into a single composite canvas
 * (matching their height proportionally so comparisons align cleanly).
 */
export function renderSideBySideCanvas(
  left: DecodedImage | undefined,
  right: DecodedImage | undefined,
  gap = 4,
): HTMLCanvasElement {
  if (!left && !right) {
    throw new Error('Load at least one image before exporting.');
  }

  const targetHeight = Math.max(left?.height ?? 0, right?.height ?? 0);
  const leftDrawWidth = left ? Math.round((left.width * targetHeight) / left.height) : 0;
  const rightDrawWidth = right ? Math.round((right.width * targetHeight) / right.height) : 0;
  const activeGap = left && right ? gap : 0;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, leftDrawWidth + activeGap + rightDrawWidth);
  canvas.height = Math.max(1, targetHeight);

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');

  if (left && right) {
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(leftDrawWidth, 0, activeGap, targetHeight);
  }

  if (left) {
    ctx.drawImage(left.bitmap, 0, 0, leftDrawWidth, targetHeight);
  }
  if (right) {
    ctx.drawImage(right.bitmap, leftDrawWidth + activeGap, 0, rightDrawWidth, targetHeight);
  }

  return canvas;
}

/** Format image filename and pixel dimensions for display. */
export function formatImageMeta(name: string, width: number, height: number): string {
  return `${name} · ${width} × ${height}`;
}
