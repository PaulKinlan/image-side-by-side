export const MIN_SCALE = 0.1;
export const MAX_SCALE = 32;

export interface Point2D {
  x: number;
  y: number;
}

export interface RectBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Pure 2D affine transformation matrix compatible with SVGMatrix / DOMMatrix
 * conventions for translate, scale, multiply, inverse, and point transforms.
 */
export class Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;

  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
  }

  static identity(): Matrix2D {
    return new Matrix2D();
  }

  clone(): Matrix2D {
    return new Matrix2D(this.a, this.b, this.c, this.d, this.e, this.f);
  }

  multiply(other: Matrix2D): Matrix2D {
    return new Matrix2D(
      this.a * other.a + this.c * other.b,
      this.b * other.a + this.d * other.b,
      this.a * other.c + this.c * other.d,
      this.b * other.c + this.d * other.d,
      this.a * other.e + this.c * other.f + this.e,
      this.b * other.e + this.d * other.f + this.f,
    );
  }

  translate(tx: number, ty: number): Matrix2D {
    return this.multiply(new Matrix2D(1, 0, 0, 1, tx, ty));
  }

  scale(sx: number, sy: number = sx): Matrix2D {
    return this.multiply(new Matrix2D(sx, 0, 0, sy, 0, 0));
  }

  inverse(): Matrix2D {
    const det = this.a * this.d - this.b * this.c;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
      throw new Error('Matrix is not invertible');
    }
    const invDet = 1 / det;
    return new Matrix2D(
      this.d * invDet,
      -this.b * invDet,
      -this.c * invDet,
      this.a * invDet,
      (this.c * this.f - this.d * this.e) * invDet,
      (this.b * this.e - this.a * this.f) * invDet,
    );
  }

  transformPoint(point: Point2D): Point2D {
    return {
      x: this.a * point.x + this.c * point.y + this.e,
      y: this.b * point.x + this.d * point.y + this.f,
    };
  }
}

/** Clamp scale to finite bounds so transform matrices always stay invertible. */
export function clampScale(scale: number, minScale = MIN_SCALE, maxScale = MAX_SCALE): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(Math.max(scale, minScale), maxScale);
}

/**
 * Convert a wheel delta to a positive multiplicative scale factor.
 * Using an exponential curve prevents large wheel deltas from flipping or zeroing scale.
 */
export function computeWheelScaleDiff(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  let normalizedDelta = deltaY;
  if (deltaMode === 1) {
    normalizedDelta *= 16;
  } else if (deltaMode === 2) {
    normalizedDelta *= 300;
  }

  const divisor = ctrlKey ? 100 : 300;
  const rawFactor = Math.exp(-normalizedDelta / divisor);
  return Math.min(Math.max(rawFactor, 0.25), 4);
}

/**
 * Clamp target pan/scale values so the transformed child remains visible inside the viewport.
 */
export function clampTransformToContainer(opts: {
  x: number;
  y: number;
  scale: number;
  currentTransform: Matrix2D;
  containerBounds: RectBounds;
  elementBounds: RectBounds;
}): { x: number; y: number; scale: number } {
  const scale = clampScale(opts.scale);
  let x = Number.isFinite(opts.x) ? opts.x : 0;
  let y = Number.isFinite(opts.y) ? opts.y : 0;

  const { containerBounds, elementBounds, currentTransform } = opts;
  if (!containerBounds.width || !containerBounds.height) {
    return { x, y, scale };
  }

  let inverseCurrent: Matrix2D;
  try {
    inverseCurrent = currentTransform.inverse();
  } catch {
    inverseCurrent = Matrix2D.identity();
  }

  const topLeftRel: Point2D = {
    x: elementBounds.left - containerBounds.left,
    y: elementBounds.top - containerBounds.top,
  };
  const bottomRightRel: Point2D = {
    x: topLeftRel.x + elementBounds.width,
    y: topLeftRel.y + elementBounds.height,
  };

  const matrix = Matrix2D.identity()
    .translate(x, y)
    .scale(scale)
    .multiply(inverseCurrent);

  const nextTopLeft = matrix.transformPoint(topLeftRel);
  const nextBottomRight = matrix.transformPoint(bottomRightRel);

  if (nextTopLeft.x > containerBounds.width) {
    x += containerBounds.width - nextTopLeft.x;
  } else if (nextBottomRight.x < 0) {
    x += -nextBottomRight.x;
  }

  if (nextTopLeft.y > containerBounds.height) {
    y += containerBounds.height - nextTopLeft.y;
  } else if (nextBottomRight.y < 0) {
    y += -nextBottomRight.y;
  }

  return { x, y, scale };
}
