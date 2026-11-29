import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

const {
  Matrix2D,
  MIN_SCALE,
  MAX_SCALE,
  clampScale,
  computeWheelScaleDiff,
  clampTransformToContainer,
} = await import('../src/lib/matrix.ts');

describe('Matrix2D and zoom math', () => {
  it('supports translate, scale, multiply, and inverse accurately', () => {
    const m = Matrix2D.identity()
      .translate(100, 50)
      .scale(2)
      .translate(-100, -50);

    assert.equal(m.a, 2);
    assert.equal(m.d, 2);
    assert.equal(m.e, -100);
    assert.equal(m.f, -50);

    // The origin (100, 50) stays fixed under zoom around itself.
    assert.deepEqual(m.transformPoint({ x: 100, y: 50 }), { x: 100, y: 50 });

    const roundTrip = m.multiply(m.inverse());
    assert.ok(Math.abs(roundTrip.a - 1) < 1e-9);
    assert.ok(Math.abs(roundTrip.d - 1) < 1e-9);
    assert.ok(Math.abs(roundTrip.e) < 1e-9);
    assert.ok(Math.abs(roundTrip.f) < 1e-9);
  });

  it('throws cleanly when inverting a singular matrix', () => {
    const singular = new Matrix2D(0, 0, 0, 0, 10, 20);
    assert.throws(() => singular.inverse(), /not invertible/);
  });

  it('clamps scale safely for non-finite, zero, negative, and extreme values', () => {
    assert.equal(clampScale(NaN), 1);
    assert.equal(clampScale(Infinity), 1);
    assert.equal(clampScale(0), MIN_SCALE);
    assert.equal(clampScale(-5), MIN_SCALE);
    assert.equal(clampScale(999), MAX_SCALE);
    assert.equal(clampScale(2.5), 2.5);
  });

  it('keeps wheel scaleDiff strictly positive even on extreme deltaY values', () => {
    const fastZoomOut = computeWheelScaleDiff(5000, 0, false);
    const fastPinchOut = computeWheelScaleDiff(1000, 1, true);
    const fastZoomIn = computeWheelScaleDiff(-5000, 2, false);

    assert.ok(fastZoomOut > 0 && fastZoomOut <= 1);
    assert.ok(fastPinchOut > 0 && fastPinchOut <= 1);
    assert.ok(fastZoomIn >= 1 && fastZoomIn <= 4);
  });

  it('clamps out-of-bounds panning back to container edges', () => {
    const containerBounds = { left: 0, top: 0, width: 400, height: 300 };
    const elementBounds = { left: 0, top: 0, width: 400, height: 300 };

    // Pushing far past right edge (x = 900) clamps topLeft.x back to container width (400).
    const clampedRight = clampTransformToContainer({
      x: 900,
      y: 0,
      scale: 1,
      currentTransform: Matrix2D.identity(),
      containerBounds,
      elementBounds,
    });
    assert.equal(clampedRight.x, 400);

    // Pushing far past left edge (x = -900) clamps bottomRight.x back to 0.
    const clampedLeft = clampTransformToContainer({
      x: -900,
      y: -900,
      scale: 1,
      currentTransform: Matrix2D.identity(),
      containerBounds,
      elementBounds,
    });
    assert.equal(clampedLeft.x, -400);
    assert.equal(clampedLeft.y, -300);
  });
});
