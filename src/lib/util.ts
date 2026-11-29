import { matchesAccept } from './file-matching';

export type ExportFormat = 'image/png' | 'image/webp' | 'image/jpeg';
export type ComparisonLayout = 'side-by-side' | 'stacked';

export interface CompositeRenderOptions {
  layout?: ComparisonLayout;
  gap?: number;
  gapColor?: string;
  backgroundColor?: string;
}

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

function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  quality?: number,
): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    if (format === 'image/png') {
      canvas.toBlob(resolve, format);
    } else {
      canvas.toBlob(resolve, format, quality ?? 0.92);
    }
  });
}

/**
 * Encode a canvas to a `Blob` in PNG, WebP, or JPEG format.
 * JPEG output composites onto an opaque `#ffffff` backdrop so transparent pixels never turn black.
 */
export async function exportCanvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat = 'image/png',
  quality?: number,
): Promise<Blob> {
  let sourceCanvas = canvas;

  if (format === 'image/jpeg' && typeof document !== 'undefined') {
    const backdrop = document.createElement('canvas');
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    const ctx = backdrop.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, backdrop.width, backdrop.height);
      ctx.drawImage(canvas, 0, 0);
      sourceCanvas = backdrop;
    }
  }

  const blob = await encodeCanvas(sourceCanvas, format, quality);
  if (!blob) throw new Error(`Failed to encode ${format} output`);
  return blob;
}

/** Encode a canvas to a PNG `Blob`. */
export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return exportCanvasToBlob(canvas, 'image/png');
}

/** Build a download filename matching the export format and comparison layout. */
export function buildExportFilename(
  format: ExportFormat,
  layout: ComparisonLayout = 'side-by-side',
): string {
  const base = layout === 'stacked' ? 'stacked' : 'side-by-side';
  const ext = format === 'image/jpeg' ? 'jpg' : format === 'image/webp' ? 'webp' : 'png';
  return `${base}.${ext}`;
}

/** Format a byte count into a human-readable file size string. */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Render one or two loaded images into a composite canvas in either `side-by-side`
 * or `stacked` layout, matching their shared axis proportionally.
 */
export function renderCompositeCanvas(
  left: DecodedImage | undefined,
  right: DecodedImage | undefined,
  options: CompositeRenderOptions = {},
): HTMLCanvasElement {
  if (!left && !right) {
    throw new Error('Load at least one image before exporting.');
  }

  const {
    layout = 'side-by-side',
    gap = 4,
    gapColor = '#1f2937',
    backgroundColor,
  } = options;

  const activeGap = left && right ? Math.max(0, gap) : 0;
  const canvas = document.createElement('canvas');

  if (layout === 'stacked') {
    const targetWidth = Math.max(left?.width ?? 0, right?.width ?? 0);
    const leftDrawHeight = left ? Math.round((left.height * targetWidth) / left.width) : 0;
    const rightDrawHeight = right ? Math.round((right.height * targetWidth) / right.width) : 0;

    canvas.width = Math.max(1, targetWidth);
    canvas.height = Math.max(1, leftDrawHeight + activeGap + rightDrawHeight);

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');

    if (backgroundColor) {
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (left && right && activeGap > 0) {
      ctx.fillStyle = gapColor;
      ctx.fillRect(0, leftDrawHeight, targetWidth, activeGap);
    }

    if (left) {
      ctx.drawImage(left.bitmap, 0, 0, targetWidth, leftDrawHeight);
    }
    if (right) {
      ctx.drawImage(right.bitmap, 0, leftDrawHeight + activeGap, targetWidth, rightDrawHeight);
    }

    return canvas;
  }

  const targetHeight = Math.max(left?.height ?? 0, right?.height ?? 0);
  const leftDrawWidth = left ? Math.round((left.width * targetHeight) / left.height) : 0;
  const rightDrawWidth = right ? Math.round((right.width * targetHeight) / right.height) : 0;

  canvas.width = Math.max(1, leftDrawWidth + activeGap + rightDrawWidth);
  canvas.height = Math.max(1, targetHeight);

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');

  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  if (left && right && activeGap > 0) {
    ctx.fillStyle = gapColor;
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

/**
 * Render one or two loaded images side by side into a single composite canvas
 * (matching their height proportionally so comparisons align cleanly).
 */
export function renderSideBySideCanvas(
  left: DecodedImage | undefined,
  right: DecodedImage | undefined,
  gap = 4,
  options: Omit<CompositeRenderOptions, 'gap'> = {},
): HTMLCanvasElement {
  return renderCompositeCanvas(left, right, { ...options, gap });
}

/** Format image filename and pixel dimensions for display. */
export function formatImageMeta(name: string, width: number, height: number): string {
  return `${name} · ${width} × ${height}`;
}
