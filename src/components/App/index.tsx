import { Component, Fragment, JSX as PreactJSX } from 'preact';
import {
  buildExportFilename,
  ComparisonLayout,
  decodeImageFile,
  DecodedImage,
  drawImageToCanvas,
  exportCanvasToBlob,
  ExportFormat,
  formatByteSize,
  formatImageMeta,
  renderCompositeCanvas,
} from '../../lib/util';
import { getMatchingFilesData } from '../../lib/file-matching';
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
  layout: ComparisonLayout;
  gap: 0 | 4 | 16;
  exportFormat: ExportFormat;
  estimatedBytes: number | null;
  estimatingSize: boolean;
  copiedToClipboard: boolean;
  pageDragValid: boolean | null;
  zoomPercent: number;
  activeSide: ImageSide;
  error?: string;
  statusMessage: string;
}

const FORMAT_LABELS: Record<ExportFormat, string> = {
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/jpeg': 'JPEG',
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as HTMLElement;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  const ce = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null;
  return ce === '' || ce === 'true' || ce === 'plaintext-only';
}

export default class App extends Component<Props, State> {
  state: State = {
    syncZoom: true,
    pixelated: false,
    layout: 'side-by-side',
    gap: 4,
    exportFormat: 'image/png',
    estimatedBytes: null,
    estimatingSize: false,
    copiedToClipboard: false,
    pageDragValid: null,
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
  private pageDragCounter = 0;
  private estimateSequence = 0;
  private estimateTimer: number | undefined;
  private copyResetTimer: number | undefined;
  private unmounted = false;

  componentDidMount(): void {
    document.addEventListener('paste', this.onDocumentPaste);
    document.addEventListener('keydown', this.onDocumentKeyDown);
    document.addEventListener('dragenter', this.onDocumentDragEnter);
    document.addEventListener('dragover', this.onDocumentDragOver);
    document.addEventListener('dragleave', this.onDocumentDragLeave);
    document.addEventListener('drop', this.onDocumentDrop);
    document.addEventListener('dragend', this.onDocumentDragEnd);
  }

  componentWillUnmount(): void {
    this.unmounted = true;
    document.removeEventListener('paste', this.onDocumentPaste);
    document.removeEventListener('keydown', this.onDocumentKeyDown);
    document.removeEventListener('dragenter', this.onDocumentDragEnter);
    document.removeEventListener('dragover', this.onDocumentDragOver);
    document.removeEventListener('dragleave', this.onDocumentDragLeave);
    document.removeEventListener('drop', this.onDocumentDrop);
    document.removeEventListener('dragend', this.onDocumentDragEnd);

    if (this.estimateTimer !== undefined) {
      window.clearTimeout(this.estimateTimer);
    }
    if (this.copyResetTimer !== undefined) {
      window.clearTimeout(this.copyResetTimer);
    }

    this.state.left?.image.close();
    this.state.right?.image.close();
  }

  componentDidUpdate(_prevProps: Props, prevState: State): void {
    this.syncCanvas('left', this.canvasLeft, this.state.left?.image);
    this.syncCanvas('right', this.canvasRight, this.state.right?.image);

    if (
      prevState.left !== this.state.left ||
      prevState.right !== this.state.right ||
      prevState.layout !== this.state.layout ||
      prevState.gap !== this.state.gap ||
      prevState.exportFormat !== this.state.exportFormat
    ) {
      this.scheduleByteSizeEstimate();
    }
  }

  private scheduleByteSizeEstimate(): void {
    if (this.estimateTimer !== undefined) {
      window.clearTimeout(this.estimateTimer);
      this.estimateTimer = undefined;
    }

    const seq = ++this.estimateSequence;
    const { left, right, layout, gap, exportFormat } = this.state;

    if (!left && !right) {
      if (this.state.estimatedBytes !== null || this.state.estimatingSize) {
        this.setState({ estimatedBytes: null, estimatingSize: false });
      }
      return;
    }

    this.setState({ estimatingSize: true });
    this.estimateTimer = window.setTimeout(async () => {
      this.estimateTimer = undefined;
      try {
        const canvas = renderCompositeCanvas(left?.image, right?.image, { layout, gap });
        const blob = await exportCanvasToBlob(canvas, exportFormat);
        if (this.unmounted || seq !== this.estimateSequence) return;
        this.setState({ estimatedBytes: blob.size, estimatingSize: false });
      } catch {
        if (this.unmounted || seq !== this.estimateSequence) return;
        this.setState({ estimatedBytes: null, estimatingSize: false });
      }
    }, 150);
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

  private getNextTargetSide(): ImageSide {
    if (!this.state.left) return 'left';
    if (!this.state.right) return 'right';
    return this.state.activeSide;
  }

  private async loadFiles(files: readonly File[], preferredSide?: ImageSide): Promise<void> {
    if (files.length >= 2) {
      await Promise.all([
        this.updateFile(files[0], 'left'),
        this.updateFile(files[1], 'right'),
      ]);
      return;
    }

    if (files.length === 1) {
      await this.updateFile(files[0], preferredSide ?? this.getNextTargetSide());
    }
  }

  private onFileChange = async (event: Event, side: ImageSide): Promise<void> => {
    const fileInput = event.currentTarget as HTMLInputElement;
    const files = fileInput.files ? Array.from(fileInput.files) : [];
    fileInput.value = '';
    if (files.length === 0) return;
    await this.loadFiles(files, side);
  };

  private onLeftFileChange = (event: Event) => this.onFileChange(event, 'left');
  private onRightFileChange = (event: Event) => this.onFileChange(event, 'right');

  private onFileDrop = async (event: FileDropEvent, side: ImageSide): Promise<void> => {
    const files = event.files && event.files.length > 0 ? event.files : [event.file];
    await this.loadFiles(files, side);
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

  private onDocumentDragEnter = (event: DragEvent): void => {
    this.pageDragCounter += 1;
    if (this.pageDragCounter > 1) return;

    const dt = event.dataTransfer;
    const hasItems = Boolean(dt && dt.items && dt.items.length > 0);
    const hasFiles = Boolean(dt && dt.files && dt.files.length > 0);
    const { files } = getMatchingFilesData(dt, 'image/*');
    const valid = (!hasItems && !hasFiles) || files.length > 0;
    this.setState({ pageDragValid: valid });
  };

  private onDocumentDragOver = (event: DragEvent): void => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  private onDocumentDragLeave = (): void => {
    this.pageDragCounter = Math.max(0, this.pageDragCounter - 1);
    if (this.pageDragCounter === 0 && this.state.pageDragValid !== null) {
      this.setState({ pageDragValid: null });
    }
  };

  private onDocumentDragEnd = (): void => {
    this.pageDragCounter = 0;
    if (this.state.pageDragValid !== null) {
      this.setState({ pageDragValid: null });
    }
  };

  private onDocumentDrop = (event: DragEvent): void => {
    this.pageDragCounter = 0;
    if (this.state.pageDragValid !== null) {
      this.setState({ pageDragValid: null });
    }
    if (event.defaultPrevented) return;

    event.preventDefault();
    const { files, rejectedFiles } = getMatchingFilesData(event.dataTransfer, 'image/*');
    if (files.length > 0) {
      void this.loadFiles(files);
    } else if (rejectedFiles.length > 0) {
      const name = rejectedFiles[0].name ? ` "${rejectedFiles[0].name}"` : '';
      this.setState({
        error: `Cannot load${name}. Please drop a valid image file.`,
      });
    }
  };

  private onDocumentPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    const { files, rejectedFiles } = getMatchingFilesData(event.clipboardData, 'image/*');
    if (files.length > 0) {
      event.preventDefault();
      void this.loadFiles(files);
    } else if (rejectedFiles.length > 0) {
      this.setState({
        error: `Clipboard item "${rejectedFiles[0].name}" is not a supported image.`,
      });
    }
  };

  private onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isEditableTarget(event.target)
    ) {
      return;
    }

    const hasAnyImage = Boolean(this.state.left || this.state.right);
    if (!hasAnyImage) return;

    const panStep = event.shiftKey ? 10 : 1;

    switch (event.key) {
      case 's':
      case 'S':
        event.preventDefault();
        this.onSwapImages();
        break;
      case 'ArrowLeft':
        event.preventDefault();
        this.nudgeActivePane(panStep, 0);
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.nudgeActivePane(-panStep, 0);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.nudgeActivePane(0, panStep);
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.nudgeActivePane(0, -panStep);
        break;
      case '+':
      case '=':
        event.preventDefault();
        this.onZoomIn();
        break;
      case '-':
      case '_':
        event.preventDefault();
        this.onZoomOut();
        break;
      case '0':
        event.preventDefault();
        this.onResetZoom();
        break;
      default:
        break;
    }
  };

  async updateFile(file: File, side: ImageSide): Promise<void> {
    const token = ++this.loadSequence[side];
    try {
      const decoded = await decodeImageFile(file);
      if (token !== this.loadSequence[side] || this.unmounted) {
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
      if (token !== this.loadSequence[side] || this.unmounted) return;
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

  private onLayoutChange = (event: Event): void => {
    const select = event.currentTarget as HTMLSelectElement;
    const layout = select.value === 'stacked' ? 'stacked' : 'side-by-side';
    this.setState({
      layout,
      statusMessage: layout === 'stacked' ? 'Switched to stacked layout.' : 'Switched to side-by-side layout.',
    });
  };

  private onGapChange = (event: Event): void => {
    const select = event.currentTarget as HTMLSelectElement;
    const parsed = Number(select.value);
    const gap: 0 | 4 | 16 = parsed === 0 || parsed === 16 ? parsed : 4;
    this.setState({
      gap,
      statusMessage: `Pane gap set to ${gap}px.`,
    });
  };

  private onExportFormatChange = (event: Event): void => {
    const select = event.currentTarget as HTMLSelectElement;
    const val = select.value;
    const exportFormat: ExportFormat =
      val === 'image/webp' || val === 'image/jpeg' ? val : 'image/png';
    this.setState({
      exportFormat,
      statusMessage: `Export format set to ${FORMAT_LABELS[exportFormat]}.`,
    });
  };

  private getControlledSide(): ImageSide {
    if (this.state[this.state.activeSide]) return this.state.activeSide;
    return this.state.left ? 'left' : 'right';
  }

  private nudgeActivePane(panX: number, panY: number): void {
    const side = this.getControlledSide();
    this.getPinchZoom(side)?.panBy(panX, panY, true);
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

  private onExport = async (): Promise<void> => {
    try {
      const { layout, gap, exportFormat } = this.state;
      const exportCanvas = renderCompositeCanvas(this.state.left?.image, this.state.right?.image, {
        layout,
        gap,
      });
      const blob = await exportCanvasToBlob(exportCanvas, exportFormat);
      const filename = buildExportFilename(exportFormat, layout);
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      this.setState({
        error: undefined,
        statusMessage: `Exported ${filename} (${formatByteSize(blob.size)}).`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed.';
      this.setState({ error: message });
    }
  };

  private onCopyToClipboard = async (): Promise<void> => {
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (!clipboard || typeof clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
        this.setState({
          error: 'Clipboard image copy is not supported in this browser. Use Export instead.',
        });
        return;
      }

      const { layout, gap, exportFormat } = this.state;
      const exportCanvas = renderCompositeCanvas(this.state.left?.image, this.state.right?.image, {
        layout,
        gap,
      });

      let targetFormat: ExportFormat = exportFormat;
      if (typeof ClipboardItem.supports === 'function' && !ClipboardItem.supports(targetFormat)) {
        targetFormat = 'image/png';
      }

      const blob = await exportCanvasToBlob(exportCanvas, targetFormat);
      const mimeType = blob.type || targetFormat;
      await clipboard.write([new ClipboardItem({ [mimeType]: blob })]);

      if (this.copyResetTimer !== undefined) {
        window.clearTimeout(this.copyResetTimer);
      }

      this.setState({
        error: undefined,
        copiedToClipboard: true,
        statusMessage: `Copied composite ${FORMAT_LABELS[targetFormat]} to clipboard.`,
      });

      this.copyResetTimer = window.setTimeout(() => {
        if (!this.unmounted) {
          this.setState({ copiedToClipboard: false });
        }
      }, 2000);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to copy image to clipboard.';
      this.setState({ error: `Clipboard copy failed: ${message}` });
    }
  };

  private renderPane(side: ImageSide) {
    const isLeft = side === 'left';
    const paneData = isLeft ? this.state.left : this.state.right;
    const loaded = Boolean(paneData);
    const label = isLeft ? 'Left' : 'Right';
    const inputId = `file-input-${side}`;
    const isActive = this.state.activeSide === side;

    const canvasWidth = paneData?.image.width ?? 300;
    const canvasHeight = paneData?.image.height ?? 200;

    return (
      <file-drop
        class={`${style.pane} ${isActive ? style.paneActive : ''}`}
        accept="image/*"
        data-side={side}
        data-active={isActive ? 'true' : undefined}
        onfiledrop={isLeft ? this.onLeftFileDrop : this.onRightFileDrop}
        onfiledropinvalid={isLeft ? this.onLeftInvalidDrop : this.onRightInvalidDrop}
        onClick={isLeft ? this.onFocusLeft : this.onFocusRight}
      >
        {!loaded && (
          <div class={style.emptyState}>
            <h2 class={style.paneHeading}>{label} image</h2>
            <p class={style.hint}>Drop 1 or 2 images anywhere, paste (Ctrl/Cmd+V), or choose a file.</p>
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
          aria-label={`${label} image comparison viewport. Drag or use arrow keys to nudge 1px (Shift+Arrow 10px), scroll or press plus and minus to zoom, zero to reset, S to swap.`}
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
    const appClasses = [
      style.app,
      state.pageDragValid === true ? style.appDropValid : '',
      state.pageDragValid === false ? style.appDropInvalid : '',
    ]
      .filter(Boolean)
      .join(' ');

    const sizeLabel = state.estimatingSize
      ? 'Estimating…'
      : state.estimatedBytes !== null
        ? `~${formatByteSize(state.estimatedBytes)}`
        : '';

    return (
      <Fragment>
        <div class={appClasses}>
          <header class={style.toolbar}>
            <div class={style.brandGroup}>
              <h1 class={style.title}>Image Side by Side</h1>
              <span class={style.shortcutHint}>Arrows nudge · S swap · +/−/0 zoom</span>
            </div>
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
                title="Swap left and right images (S)"
                aria-keyshortcuts="S"
                disabled={!hasAnyImage}
                onClick={this.onSwapImages}
              >
                Swap
              </button>

              <span class={style.divider} aria-hidden="true" />

              <select
                class={style.select}
                aria-label="Layout"
                value={state.layout}
                onChange={this.onLayoutChange}
              >
                <option value="side-by-side">Side by side</option>
                <option value="stacked">Stacked</option>
              </select>
              <select
                class={style.select}
                aria-label="Pane gap"
                value={String(state.gap)}
                onChange={this.onGapChange}
              >
                <option value="0">0px gap</option>
                <option value="4">4px gap</option>
                <option value="16">16px gap</option>
              </select>

              <span class={style.divider} aria-hidden="true" />

              <select
                class={style.select}
                aria-label="Export format"
                value={state.exportFormat}
                onChange={this.onExportFormatChange}
              >
                <option value="image/png">PNG</option>
                <option value="image/webp">WebP</option>
                <option value="image/jpeg">JPEG</option>
              </select>
              {hasAnyImage && sizeLabel && (
                <span class={style.sizeBadge} aria-label="Estimated output size">
                  {sizeLabel}
                </span>
              )}
              <button
                type="button"
                class={style.button}
                aria-label="Copy composite image to clipboard"
                disabled={!hasAnyImage}
                onClick={this.onCopyToClipboard}
              >
                {state.copiedToClipboard ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                class={`${style.button} ${style.primaryButton}`}
                disabled={!hasAnyImage}
                onClick={this.onExport}
              >
                {`Export ${FORMAT_LABELS[state.exportFormat]}`}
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

          <main
            class={style.workspace}
            data-layout={state.layout}
            style={{ '--workspace-gap': `${state.gap}px` } as PreactJSX.CSSProperties}
            aria-label="Side-by-side image workspace"
          >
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
