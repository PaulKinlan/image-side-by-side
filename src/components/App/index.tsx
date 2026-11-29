import { Component, Fragment } from 'preact';
import {
  canvasToPngBlob,
  decodeImageFile,
  DecodedImage,
  drawImageToCanvas,
  formatImageMeta,
  renderSideBySideCanvas,
} from '../../lib/util';
import { getMatchingFileData } from '../../lib/file-matching';
import style from './style.module.scss';

import { FileDropEvent } from './custom-els/FileDrop';
import './custom-els/FileDrop';
import PinchZoom from './custom-els/PinchZoom';
import './custom-els/PinchZoom';

export type ImageSide = 'left' | 'right';

interface LoadedPane {
  image: DecodedImage;
  name: string;
}

type Props = Record<string, never>;

interface State {
  left?: LoadedPane;
  right?: LoadedPane;
  syncZoom: boolean;
  pixelated: boolean;
  zoomPercent: number;
  activeSide: ImageSide;
  error?: string;
  statusMessage: string;
}

export default class App extends Component<Props, State> {
  state: State = {
    syncZoom: true,
    pixelated: false,
    zoomPercent: 100,
    activeSide: 'left',
    statusMessage: '',
  };

  private canvasLeft: HTMLCanvasElement | null = null;
  private canvasRight: HTMLCanvasElement | null = null;
  private pinchZoomLeft: PinchZoom | null = null;
  private pinchZoomRight: PinchZoom | null = null;
  private inputLeft: HTMLInputElement | null = null;
  private inputRight: HTMLInputElement | null = null;

  private lastDrawnLeft?: DecodedImage;
  private lastDrawnRight?: DecodedImage;
  private isSyncing = false;
  private loadSequence: Record<ImageSide, number> = { left: 0, right: 0 };

  componentDidMount(): void {
    document.addEventListener('paste', this.onDocumentPaste);
  }

  componentWillUnmount(): void {
    document.removeEventListener('paste', this.onDocumentPaste);
    this.state.left?.image.close();
    this.state.right?.image.close();
  }

  componentDidUpdate(): void {
    this.syncCanvas('left', this.canvasLeft, this.state.left?.image);
    this.syncCanvas('right', this.canvasRight, this.state.right?.image);
  }

  private syncCanvas(
    side: ImageSide,
    canvas: HTMLCanvasElement | null,
    decoded: DecodedImage | undefined,
  ): void {
    const lastDrawn = side === 'left' ? this.lastDrawnLeft : this.lastDrawnRight;
    if (!canvas || decoded === lastDrawn) return;

    if (decoded) {
      drawImageToCanvas(canvas, decoded.bitmap, decoded.width, decoded.height);
    } else {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }

    if (side === 'left') {
      this.lastDrawnLeft = decoded;
    } else {
      this.lastDrawnRight = decoded;
    }
  }

  private setCanvasLeftRef = (el: HTMLCanvasElement | null) => {
    this.canvasLeft = el;
  };

  private setCanvasRightRef = (el: HTMLCanvasElement | null) => {
    this.canvasRight = el;
  };

  private setPinchZoomLeftRef = (el: PinchZoom | null) => {
    this.pinchZoomLeft = el;
  };

  private setPinchZoomRightRef = (el: PinchZoom | null) => {
    this.pinchZoomRight = el;
  };

  private setInputLeftRef = (el: HTMLInputElement | null) => {
    this.inputLeft = el;
  };

  private setInputRightRef = (el: HTMLInputElement | null) => {
    this.inputRight = el;
  };

  private getPinchZoom(side: ImageSide): PinchZoom | null {
    return side === 'left' ? this.pinchZoomLeft : this.pinchZoomRight;
  }

  private getInput(side: ImageSide): HTMLInputElement | null {
    return side === 'left' ? this.inputLeft : this.inputRight;
  }

  private onFileChange = async (event: Event, side: ImageSide): Promise<void> => {
    const fileInput = event.currentTarget as HTMLInputElement;
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    await this.updateFile(file, side);
  };

  private onLeftFileChange = (event: Event) => this.onFileChange(event, 'left');
  private onRightFileChange = (event: Event) => this.onFileChange(event, 'right');

  private onFileDrop = async (event: FileDropEvent, side: ImageSide): Promise<void> => {
    await this.updateFile(event.file, side);
  };

  private onLeftFileDrop = (event: FileDropEvent) => this.onFileDrop(event, 'left');
  private onRightFileDrop = (event: FileDropEvent) => this.onFileDrop(event, 'right');

  private onInvalidDrop = (event: FileDropEvent, side: ImageSide): void => {
    const label = side === 'left' ? 'left' : 'right';
    const name = event.file?.name ? ` "${event.file.name}"` : '';
    this.setState({
      error: `Cannot load${name} into the ${label} pane. Please choose a valid image file.`,
    });
  };

  private onLeftInvalidDrop = (event: FileDropEvent) => this.onInvalidDrop(event, 'left');
  private onRightInvalidDrop = (event: FileDropEvent) => this.onInvalidDrop(event, 'right');

  private onDocumentPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented) return;
    const { file, rejectedFile } = getMatchingFileData(event.clipboardData, 'image/*');
    if (file) {
      event.preventDefault();
      const targetSide: ImageSide = !this.state.left
        ? 'left'
        : !this.state.right
          ? 'right'
          : this.state.activeSide;
      void this.updateFile(file, targetSide);
    } else if (rejectedFile) {
      this.setState({
        error: `Clipboard item "${rejectedFile.name}" is not a supported image.`,
      });
    }
  };

  async updateFile(file: File, side: ImageSide): Promise<void> {
    const token = ++this.loadSequence[side];
    try {
      const decoded = await decodeImageFile(file);
      if (token !== this.loadSequence[side]) {
        decoded.close();
        return;
      }

      const nextName = file.name || `${side}-image`;
      const otherSide: ImageSide = side === 'left' ? 'right' : 'left';
      let previousImage: DecodedImage | undefined;

      this.setState((prevState) => {
        previousImage = prevState[side]?.image;
        return {
          [side]: { image: decoded, name: nextName },
          activeSide: side,
          error: undefined,
          statusMessage: `Loaded ${side} image ${formatImageMeta(nextName, decoded.width, decoded.height)}.`,
        };
      }, () => {
        if (previousImage && previousImage !== decoded) {
          previousImage.close();
        }
        const targetZoom = this.getPinchZoom(side);
        const otherZoom = this.getPinchZoom(otherSide);
        if (targetZoom) {
          if (this.state.syncZoom && this.state[otherSide] && otherZoom) {
            targetZoom.setTransform({
              scale: otherZoom.scale,
              x: otherZoom.x,
              y: otherZoom.y,
              allowChangeEvent: false,
            });
          } else {
            targetZoom.reset(false);
            this.setState({ zoomPercent: 100 });
          }
        }
      });
    } catch (err) {
      if (token !== this.loadSequence[side]) return;
      const reason = err instanceof Error ? err.message : 'Could not decode image file.';
      this.setState({
        error: `Failed to load ${side} image (${file.name || 'file'}): ${reason}`,
      });
    }
  }

  private onPinchZoomChange = (side: ImageSide): void => {
    const source = this.getPinchZoom(side);
    if (!source) return;

    const otherSide: ImageSide = side === 'left' ? 'right' : 'left';
    const target = this.getPinchZoom(otherSide);

    this.setState({
      activeSide: side,
      zoomPercent: Math.round(source.scale * 100),
    });

    if (this.state.syncZoom && !this.isSyncing && target && this.state[otherSide]) {
      this.isSyncing = true;
      try {
        target.setTransform({
          scale: source.scale,
          x: source.x,
          y: source.y,
          allowChangeEvent: false,
        });
      } finally {
        this.isSyncing = false;
      }
    }
  };

  private onLeftPinchZoomChange = () => this.onPinchZoomChange('left');
  private onRightPinchZoomChange = () => this.onPinchZoomChange('right');

  private onFocusPane = (side: ImageSide): void => {
    const controlledSide = this.state[side] ? side : this.getControlledSide();
    const controlledZoom = this.state[controlledSide] ? this.getPinchZoom(controlledSide) : null;
    const nextZoomPercent = controlledZoom ? Math.round(controlledZoom.scale * 100) : 100;

    if (this.state.activeSide !== side || this.state.zoomPercent !== nextZoomPercent) {
      this.setState({ activeSide: side, zoomPercent: nextZoomPercent });
    }
  };

  private onFocusLeft = () => this.onFocusPane('left');
  private onFocusRight = () => this.onFocusPane('right');

  private onToggleSyncZoom = (): void => {
    this.setState((prev) => {
      const nextSync = !prev.syncZoom;
      return {
        syncZoom: nextSync,
        statusMessage: nextSync ? 'Synchronized zoom and pan enabled.' : 'Synchronized zoom and pan disabled.',
      };
    }, () => {
      if (this.state.syncZoom && this.state.left && this.state.right) {
        this.onPinchZoomChange(this.state.activeSide);
      }
    });
  };

  private onTogglePixelated = (): void => {
    this.setState((prev) => ({
      pixelated: !prev.pixelated,
      statusMessage: !prev.pixelated ? 'Crisp pixel rendering enabled.' : 'Smooth image rendering enabled.',
    }));
  };

  private getControlledSide(): ImageSide {
    if (this.state[this.state.activeSide]) return this.state.activeSide;
    return this.state.left ? 'left' : 'right';
  }

  private onZoomIn = (): void => {
    const side = this.getControlledSide();
    this.getPinchZoom(side)?.zoomBy(1.25, true);
  };

  private onZoomOut = (): void => {
    const side = this.getControlledSide();
    this.getPinchZoom(side)?.zoomBy(0.8, true);
  };

  private onResetZoom = (): void => {
    this.pinchZoomLeft?.reset(false);
    this.pinchZoomRight?.reset(false);
    this.setState({ zoomPercent: 100, statusMessage: 'Zoom reset to 100%.' });
  };

  private onSwapImages = (): void => {
    const leftSnapshot = this.pinchZoomLeft
      ? { scale: this.pinchZoomLeft.scale, x: this.pinchZoomLeft.x, y: this.pinchZoomLeft.y }
      : undefined;
    const rightSnapshot = this.pinchZoomRight
      ? { scale: this.pinchZoomRight.scale, x: this.pinchZoomRight.x, y: this.pinchZoomRight.y }
      : undefined;

    this.setState((prev) => ({
      left: prev.right,
      right: prev.left,
      activeSide: prev.activeSide === 'left' ? 'right' : 'left',
      error: undefined,
      statusMessage: 'Swapped left and right images.',
    }), () => {
      if (this.pinchZoomLeft && rightSnapshot) {
        this.pinchZoomLeft.setTransform({ ...rightSnapshot, allowChangeEvent: false });
      }
      if (this.pinchZoomRight && leftSnapshot) {
        this.pinchZoomRight.setTransform({ ...leftSnapshot, allowChangeEvent: false });
      }
      const controlled = this.getControlledSide();
      const controlledZoom = this.state[controlled] ? this.getPinchZoom(controlled) : null;
      const nextZoomPercent = controlledZoom ? Math.round(controlledZoom.scale * 100) : 100;
      if (this.state.zoomPercent !== nextZoomPercent) {
        this.setState({ zoomPercent: nextZoomPercent });
      }
    });
  };

  private onClearPane = (side: ImageSide, event?: Event): void => {
    event?.stopPropagation();
    this.loadSequence[side] += 1;
    const input = this.getInput(side);
    if (input) input.value = '';
    this.getPinchZoom(side)?.reset(false);

    const otherSide: ImageSide = side === 'left' ? 'right' : 'left';
    const otherScale = this.getPinchZoom(otherSide)?.scale ?? 1;
    let clearedImage: DecodedImage | undefined;
    this.setState((prev) => {
      clearedImage = prev[side]?.image;
      return {
        [side]: undefined,
        activeSide: prev[otherSide] ? otherSide : 'left',
        zoomPercent: prev[otherSide] ? Math.round(otherScale * 100) : 100,
        statusMessage: `Cleared ${side} image.`,
      };
    }, () => {
      clearedImage?.close();
    });
  };

  private onClearLeft = (event: Event) => this.onClearPane('left', event);
  private onClearRight = (event: Event) => this.onClearPane('right', event);

  private onReplaceLeft = () => this.inputLeft?.click();
  private onReplaceRight = () => this.inputRight?.click();

  private onDismissError = (): void => {
    this.setState({ error: undefined });
  };

  private onExportPng = async (): Promise<void> => {
    try {
      const exportCanvas = renderSideBySideCanvas(this.state.left?.image, this.state.right?.image);
      const blob = await canvasToPngBlob(exportCanvas);
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'side-by-side.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      this.setState({ error: undefined, statusMessage: 'Exported side-by-side PNG.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed.';
      this.setState({ error: message });
    }
  };

  private renderPane(side: ImageSide) {
    const isLeft = side === 'left';
    const paneData = isLeft ? this.state.left : this.state.right;
    const loaded = Boolean(paneData);
    const label = isLeft ? 'Left' : 'Right';
    const inputId = `file-input-${side}`;

    const canvasWidth = paneData?.image.width ?? 300;
    const canvasHeight = paneData?.image.height ?? 200;

    return (
      <file-drop
        class={style.pane}
        accept="image/*"
        onfiledrop={isLeft ? this.onLeftFileDrop : this.onRightFileDrop}
        onfiledropinvalid={isLeft ? this.onLeftInvalidDrop : this.onRightInvalidDrop}
        onClick={isLeft ? this.onFocusLeft : this.onFocusRight}
      >
        {!loaded && (
          <div class={style.emptyState}>
            <h2 class={style.paneHeading}>{label} image</h2>
            <p class={style.hint}>Drop an image here, paste from clipboard, or choose a file.</p>
            <label class={style.fileLabel} for={inputId}>
              Select {label.toLowerCase()} image
            </label>
            <input
              ref={isLeft ? this.setInputLeftRef : this.setInputRightRef}
              id={inputId}
              class={style.fileInput}
              type="file"
              accept="image/*"
              onChange={isLeft ? this.onLeftFileChange : this.onRightFileChange}
            />
          </div>
        )}

        {loaded && (
          <input
            ref={isLeft ? this.setInputLeftRef : this.setInputRightRef}
            id={inputId}
            class={style.hiddenInput}
            type="file"
            accept="image/*"
            aria-label={`Replace ${label.toLowerCase()} image`}
            onChange={isLeft ? this.onLeftFileChange : this.onRightFileChange}
          />
        )}

        <pinch-zoom
          ref={isLeft ? this.setPinchZoomLeftRef : this.setPinchZoomRightRef}
          class={`${style.viewport} ${loaded ? '' : style.viewportHidden}`}
          tabIndex={loaded ? 0 : -1}
          aria-hidden={loaded ? undefined : true}
          aria-label={`${label} image comparison viewport. Drag or use arrow keys to pan, scroll or press plus and minus to zoom, zero to reset.`}
          onchange={isLeft ? this.onLeftPinchZoomChange : this.onRightPinchZoomChange}
          onFocus={isLeft ? this.onFocusLeft : this.onFocusRight}
        >
          <canvas
            ref={isLeft ? this.setCanvasLeftRef : this.setCanvasRightRef}
            class={`${style.canvas} ${this.state.pixelated ? style.canvasPixelated : ''}`}
            width={canvasWidth}
            height={canvasHeight}
          />
        </pinch-zoom>

        {paneData && (
          <div class={style.paneFooter}>
            <span class={style.metaText} title={formatImageMeta(paneData.name, paneData.image.width, paneData.image.height)}>
              {formatImageMeta(paneData.name, paneData.image.width, paneData.image.height)}
            </span>
            <div class={style.paneActions}>
              <button
                type="button"
                class={style.overlayButton}
                aria-label={`Replace ${label.toLowerCase()} image`}
                onClick={isLeft ? this.onReplaceLeft : this.onReplaceRight}
              >
                Replace
              </button>
              <button
                type="button"
                class={style.overlayButton}
                aria-label={`Clear ${label.toLowerCase()} image`}
                onClick={isLeft ? this.onClearLeft : this.onClearRight}
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </file-drop>
    );
  }

  render(_props: Props, state: State) {
    const hasAnyImage = Boolean(state.left || state.right);

    return (
      <Fragment>
        <div class={style.app}>
          <header class={style.toolbar}>
            <h1 class={style.title}>Image Side by Side</h1>
            <div class={style.controls} role="toolbar" aria-label="Comparison controls">
              <button
                type="button"
                class={style.button}
                aria-pressed={state.syncZoom}
                onClick={this.onToggleSyncZoom}
              >
                Sync zoom
              </button>
              <button
                type="button"
                class={style.button}
                aria-pressed={state.pixelated}
                onClick={this.onTogglePixelated}
              >
                Crisp pixels
              </button>
              <div class={style.controlGroup}>
                <button
                  type="button"
                  class={style.button}
                  aria-label="Zoom out"
                  disabled={!hasAnyImage}
                  onClick={this.onZoomOut}
                >
                  −
                </button>
                <button
                  type="button"
                  class={style.button}
                  aria-label={`Reset zoom (currently ${state.zoomPercent}%)`}
                  disabled={!hasAnyImage}
                  onClick={this.onResetZoom}
                >
                  {state.zoomPercent}%
                </button>
                <button
                  type="button"
                  class={style.button}
                  aria-label="Zoom in"
                  disabled={!hasAnyImage}
                  onClick={this.onZoomIn}
                >
                  +
                </button>
              </div>
              <button
                type="button"
                class={style.button}
                disabled={!hasAnyImage}
                onClick={this.onSwapImages}
              >
                Swap
              </button>
              <button
                type="button"
                class={`${style.button} ${style.primaryButton}`}
                disabled={!hasAnyImage}
                onClick={this.onExportPng}
              >
                Export PNG
              </button>
            </div>
          </header>

          {state.error && (
            <div role="alert" class={style.errorBanner}>
              <span>{state.error}</span>
              <button type="button" class={style.button} onClick={this.onDismissError}>
                Dismiss
              </button>
            </div>
          )}

          <main class={style.workspace} aria-label="Side-by-side image workspace">
            {this.renderPane('left')}
            {this.renderPane('right')}
          </main>
        </div>

        <div class={style.srOnly} aria-live="polite">
          {state.statusMessage}
        </div>
      </Fragment>
    );
  }
}
