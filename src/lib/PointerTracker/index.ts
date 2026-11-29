const BUTTON_LEFT = 0;

export class Pointer {
  pageX: number;
  pageY: number;
  clientX: number;
  clientY: number;
  id: number = -1;

  constructor(nativePointer: Touch | PointerEvent | MouseEvent) {
    this.pageX = nativePointer.pageX;
    this.pageY = nativePointer.pageY;
    this.clientX = nativePointer.clientX;
    this.clientY = nativePointer.clientY;

    if (typeof Touch !== 'undefined' && nativePointer instanceof Touch) {
      this.id = nativePointer.identifier;
    } else if (isPointerEvent(nativePointer)) {
      this.id = nativePointer.pointerId;
    }
  }
}

const isPointerEvent = (event: unknown): event is PointerEvent =>
  typeof PointerEvent !== 'undefined' && event instanceof PointerEvent;

const noop = () => {};

export type InputEvent = TouchEvent | PointerEvent | MouseEvent;
type StartCallback = (pointer: Pointer, event: InputEvent) => boolean;
type MoveCallback = (previousPointers: Pointer[], event: InputEvent) => void;
type EndCallback = (pointer: Pointer, event: InputEvent) => void;

interface PointerTrackerCallbacks {
  start?: StartCallback;
  move?: MoveCallback;
  end?: EndCallback;
}

/**
 * Track active mouse, touch, or pointer contacts across an element.
 */
export class PointerTracker {
  readonly startPointers: Pointer[] = [];
  readonly currentPointers: Pointer[] = [];

  private _element: HTMLElement;
  private _startCallback: StartCallback;
  private _moveCallback: MoveCallback;
  private _endCallback: EndCallback;

  constructor(element: HTMLElement, callbacks: PointerTrackerCallbacks) {
    this._element = element;
    const {
      start = () => true,
      move = noop,
      end = noop,
    } = callbacks;

    this._startCallback = start;
    this._moveCallback = move;
    this._endCallback = end;

    if (typeof PointerEvent !== 'undefined') {
      this._element.addEventListener('pointerdown', this._pointerStart);
    } else {
      this._element.addEventListener('mousedown', this._pointerStart);
      this._element.addEventListener('touchstart', this._touchStart);
      this._element.addEventListener('touchmove', this._move);
      this._element.addEventListener('touchend', this._touchEnd);
      this._element.addEventListener('touchcancel', this._touchEnd);
    }
  }

  destroy(): void {
    if (typeof PointerEvent !== 'undefined') {
      this._element.removeEventListener('pointerdown', this._pointerStart);
      this._element.removeEventListener('pointermove', this._move);
      this._element.removeEventListener('pointerup', this._pointerEnd);
      this._element.removeEventListener('pointercancel', this._pointerEnd);
    } else {
      this._element.removeEventListener('mousedown', this._pointerStart);
      this._element.removeEventListener('touchstart', this._touchStart);
      this._element.removeEventListener('touchmove', this._move);
      this._element.removeEventListener('touchend', this._touchEnd);
      this._element.removeEventListener('touchcancel', this._touchEnd);
      window.removeEventListener('mousemove', this._move);
      window.removeEventListener('mouseup', this._pointerEnd);
    }
  }

  private _triggerPointerStart(pointer: Pointer, event: InputEvent): boolean {
    if (!this._startCallback(pointer, event)) return false;
    this.currentPointers.push(pointer);
    this.startPointers.push(pointer);
    return true;
  }

  private _pointerStart = (event: PointerEvent | MouseEvent) => {
    if (event.button !== BUTTON_LEFT) return;
    if (!this._triggerPointerStart(new Pointer(event), event)) return;

    if (isPointerEvent(event)) {
      if (typeof this._element.setPointerCapture === 'function') {
        try {
          this._element.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointer events in tests may not map to an active OS pointer.
        }
      }
      this._element.addEventListener('pointermove', this._move);
      this._element.addEventListener('pointerup', this._pointerEnd);
      this._element.addEventListener('pointercancel', this._pointerEnd);
    } else {
      window.addEventListener('mousemove', this._move);
      window.addEventListener('mouseup', this._pointerEnd);
    }
  };

  private _touchStart = (event: TouchEvent) => {
    for (const touch of Array.from(event.changedTouches)) {
      this._triggerPointerStart(new Pointer(touch), event);
    }
  };

  private _move = (event: PointerEvent | MouseEvent | TouchEvent) => {
    const previousPointers = this.currentPointers.slice();
    const changedPointers = 'changedTouches' in event
      ? Array.from(event.changedTouches).map((touch) => new Pointer(touch))
      : [new Pointer(event)];

    let shouldCallback = false;

    for (const pointer of changedPointers) {
      const index = this.currentPointers.findIndex((p) => p.id === pointer.id);
      if (index === -1) continue;
      shouldCallback = true;
      this.currentPointers[index] = pointer;
    }

    if (!shouldCallback) return;

    this._moveCallback(previousPointers, event);
  };

  private _triggerPointerEnd(pointer: Pointer, event: InputEvent): boolean {
    const index = this.currentPointers.findIndex((p) => p.id === pointer.id);
    if (index === -1) return false;

    this.currentPointers.splice(index, 1);
    this.startPointers.splice(index, 1);

    this._endCallback(pointer, event);
    return true;
  }

  private _pointerEnd = (event: PointerEvent | MouseEvent) => {
    if (!this._triggerPointerEnd(new Pointer(event), event)) return;

    if (isPointerEvent(event)) {
      if (typeof this._element.hasPointerCapture === 'function' && this._element.hasPointerCapture(event.pointerId)) {
        try {
          this._element.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore release failures when pointer is already detached.
        }
      }
      if (this.currentPointers.length) return;
      this._element.removeEventListener('pointermove', this._move);
      this._element.removeEventListener('pointerup', this._pointerEnd);
      this._element.removeEventListener('pointercancel', this._pointerEnd);
    } else {
      window.removeEventListener('mousemove', this._move);
      window.removeEventListener('mouseup', this._pointerEnd);
    }
  };

  private _touchEnd = (event: TouchEvent) => {
    for (const touch of Array.from(event.changedTouches)) {
      this._triggerPointerEnd(new Pointer(touch), event);
    }
  };
}
