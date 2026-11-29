import './styles.css';
import { PointerTracker, Pointer } from '../../../../lib/PointerTracker';
import {
  Matrix2D,
  clampScale,
  clampTransformToContainer,
  computeWheelScaleDiff,
} from '../../../../lib/matrix';

interface Point {
  clientX: number;
  clientY: number;
}

interface ApplyChangeOpts {
  panX?: number;
  panY?: number;
  scaleDiff?: number;
  originX?: number;
  originY?: number;
}

export interface SetTransformOpts {
  scale?: number;
  x?: number;
  y?: number;
  /** Fire a 'change' event if values are different to current values */
  allowChangeEvent?: boolean;
}

function getDistance(a: Point, b?: Point): number {
  if (!b) return 0;
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
}

function getMidpoint(a: Point, b?: Point): Point {
  if (!b) return a;
  return {
    clientX: (a.clientX + b.clientX) / 2,
    clientY: (a.clientY + b.clientY) / 2,
  };
}

export default class PinchZoom extends HTMLElement {
  private _positioningEl?: Element;
  private _transform: Matrix2D = Matrix2D.identity();
  private _mutationObserver: MutationObserver;
  private _resizeObserver?: ResizeObserver;
  private _pointerTracker: PointerTracker;

  constructor() {
    super();

    this._mutationObserver = new MutationObserver(() => this._stageElChange());
    this._mutationObserver.observe(this, { childList: true });

    this._pointerTracker = new PointerTracker(this, {
      start: (_pointer, event) => {
        if (this._pointerTracker.currentPointers.length === 2 || !this._positioningEl) return false;
        event.preventDefault();
        this.focus();
        return true;
      },
      move: (previousPointers) => {
        this._onPointerMove(previousPointers, this._pointerTracker.currentPointers);
      },
    });

    this.addEventListener('wheel', this._onWheel, { passive: false });
    this.addEventListener('keydown', this._onKeyDown);
  }

  connectedCallback() {
    this._stageElChange();
    if (typeof ResizeObserver !== 'undefined' && !this._resizeObserver) {
      this._resizeObserver = new ResizeObserver(() => this.setTransform());
      this._resizeObserver.observe(this);
    }
  }

  disconnectedCallback() {
    this._resizeObserver?.disconnect();
    this._resizeObserver = undefined;
  }

  get x(): number {
    return this._transform.e;
  }

  get y(): number {
    return this._transform.f;
  }

  get scale(): number {
    return this._transform.a;
  }

  /** Reset pan and zoom back to 100% centered at origin. */
  reset(allowChangeEvent = true): void {
    this.setTransform({ scale: 1, x: 0, y: 0, allowChangeEvent });
  }

  /** Zoom around the viewport center by a multiplicative factor. */
  zoomBy(scaleDiff: number, allowChangeEvent = true): void {
    const rect = this.getBoundingClientRect();
    const originX = rect.width / 2;
    const originY = rect.height / 2;
    this._applyChange({ scaleDiff, originX, originY }, allowChangeEvent);
  }

  /** Pan the viewport by a pixel delta. */
  panBy(panX: number, panY: number, allowChangeEvent = true): void {
    this._applyChange({ panX, panY }, allowChangeEvent);
  }

  /** Update the stage with a given scale/x/y, clamped to container bounds. */
  setTransform(opts: SetTransformOpts = {}): void {
    const {
      scale = this.scale,
      allowChangeEvent = false,
      x = this.x,
      y = this.y,
    } = opts;

    const clampedScale = clampScale(scale);

    if (!this._positioningEl) {
      this._updateTransform(clampedScale, x, y, allowChangeEvent);
      return;
    }

    const thisBounds = this.getBoundingClientRect();
    const positioningElBounds = this._positioningEl.getBoundingClientRect();

    const clamped = clampTransformToContainer({
      x,
      y,
      scale: clampedScale,
      currentTransform: this._transform,
      containerBounds: thisBounds,
      elementBounds: positioningElBounds,
    });

    this._updateTransform(clamped.scale, clamped.x, clamped.y, allowChangeEvent);
  }

  private _updateTransform(scale: number, x: number, y: number, allowChangeEvent: boolean): void {
    if (scale === this.scale && x === this.x && y === this.y) return;

    this._transform.e = x;
    this._transform.f = y;
    this._transform.d = this._transform.a = scale;

    this.style.setProperty('--x', `${this.x}px`);
    this.style.setProperty('--y', `${this.y}px`);
    this.style.setProperty('--scale', `${this.scale}`);

    if (allowChangeEvent) {
      this.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  private _stageElChange(): void {
    this._positioningEl = undefined;

    if (this.children.length === 0) {
      return;
    }

    this._positioningEl = this.children[0];
    this.setTransform();
  }

  private _onWheel = (event: WheelEvent): void => {
    event.preventDefault();

    const thisRect = this.getBoundingClientRect();
    const scaleDiff = computeWheelScaleDiff(event.deltaY, event.deltaMode, event.ctrlKey);

    this._applyChange({
      scaleDiff,
      originX: event.clientX - thisRect.left,
      originY: event.clientY - thisRect.top,
    });
  };

  private _onKeyDown = (event: KeyboardEvent): void => {
    if (event.target !== this) return;

    const panStep = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        this._applyChange({ panX: panStep });
        break;
      case 'ArrowRight':
        event.preventDefault();
        this._applyChange({ panX: -panStep });
        break;
      case 'ArrowUp':
        event.preventDefault();
        this._applyChange({ panY: panStep });
        break;
      case 'ArrowDown':
        event.preventDefault();
        this._applyChange({ panY: -panStep });
        break;
      case '+':
      case '=':
        event.preventDefault();
        this.zoomBy(1.25);
        break;
      case '-':
      case '_':
        event.preventDefault();
        this.zoomBy(0.8);
        break;
      case '0':
        event.preventDefault();
        this.reset();
        break;
      default:
        break;
    }
  };

  private _onPointerMove(previousPointers: Pointer[], currentPointers: Pointer[]): void {
    const thisRect = this.getBoundingClientRect();

    const prevMidpoint = getMidpoint(previousPointers[0], previousPointers[1]);
    const newMidpoint = getMidpoint(currentPointers[0], currentPointers[1]);

    const originX = prevMidpoint.clientX - thisRect.left;
    const originY = prevMidpoint.clientY - thisRect.top;

    const prevDistance = getDistance(previousPointers[0], previousPointers[1]);
    const newDistance = getDistance(currentPointers[0], currentPointers[1]);
    const scaleDiff = prevDistance ? newDistance / prevDistance : 1;

    this._applyChange({
      originX,
      originY,
      scaleDiff,
      panX: newMidpoint.clientX - prevMidpoint.clientX,
      panY: newMidpoint.clientY - prevMidpoint.clientY,
    });
  }

  private _applyChange(opts: ApplyChangeOpts = {}, allowChangeEvent = true): void {
    const {
      panX = 0,
      panY = 0,
      originX = 0,
      originY = 0,
      scaleDiff = 1,
    } = opts;

    const targetScale = clampScale(this.scale * scaleDiff);
    const effectiveScaleDiff = targetScale / this.scale;

    const matrix = Matrix2D.identity()
      .translate(panX, panY)
      .translate(originX, originY)
      .scale(effectiveScaleDiff)
      .translate(-originX, -originY)
      .multiply(this._transform);

    this.setTransform({
      scale: matrix.a,
      x: matrix.e,
      y: matrix.f,
      allowChangeEvent,
    });
  }
}

if (!customElements.get('pinch-zoom')) {
  customElements.define('pinch-zoom', PinchZoom);
}
