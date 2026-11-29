import { getMatchingFileData, getMatchingFilesData } from '../../../../lib/file-matching';
import './styles.css';

interface FileDropEventInit extends EventInit {
  action: FileDropAccept;
  file: File;
  files?: readonly File[];
}

export type FileDropAccept = 'drop' | 'paste';

function fixExtendedEvent(
  instance: Event,
  type: abstract new (...args: never[]) => Event,
) {
  if (!(instance instanceof type)) {
    Object.setPrototypeOf(instance, type.prototype);
  }
}

export class FileDropEvent extends Event {
  private _action: FileDropAccept;
  private _files: readonly File[];

  constructor(typeArg: string, eventInitDict: FileDropEventInit) {
    super(typeArg, { bubbles: true, ...eventInitDict });
    fixExtendedEvent(this, FileDropEvent);
    this._files =
      eventInitDict.files && eventInitDict.files.length > 0
        ? [...eventInitDict.files]
        : [eventInitDict.file];
    this._action = eventInitDict.action;
  }

  get action(): FileDropAccept {
    return this._action;
  }

  get file(): File {
    return this._files[0];
  }

  get files(): readonly File[] {
    return this._files;
  }
}

/**
 * Custom element handling drag-and-drop and clipboard paste for matching files.
 */
export class FileDrop extends HTMLElement {
  private _dragEnterCount = 0;

  constructor() {
    super();
    this.addEventListener('dragover', this._onDragOver);
    this.addEventListener('drop', this._onDrop);
    this.addEventListener('dragenter', this._onDragEnter);
    this.addEventListener('dragend', this._reset);
    this.addEventListener('dragleave', this._onDragLeave);
    this.addEventListener('paste', this._onPaste);
  }

  get accept(): string {
    return this.getAttribute('accept') || '';
  }

  set accept(val: string) {
    this.setAttribute('accept', val);
  }

  private _onDragOver = (event: DragEvent) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  private _onDragEnter = (event: DragEvent) => {
    this._dragEnterCount += 1;
    if (this._dragEnterCount > 1) return;

    const dt = event.dataTransfer;
    const hasItems = Boolean(dt && dt.items && dt.items.length > 0);
    const hasFiles = Boolean(dt && dt.files && dt.files.length > 0);

    // Safari and some drag sources omit item details until drop; treat opaque drags as provisionally valid.
    const validDrop = (!hasItems && !hasFiles) || Boolean(getMatchingFileData(dt, this.accept).file);

    this.classList.toggle('drop-valid', validDrop);
    this.classList.toggle('drop-invalid', !validDrop);
  };

  private _onDragLeave = () => {
    this._dragEnterCount = Math.max(0, this._dragEnterCount - 1);
    if (this._dragEnterCount === 0) {
      this._reset();
    }
  };

  private _onDrop = (event: DragEvent) => {
    event.preventDefault();
    this._reset();
    const { files, rejectedFiles } = getMatchingFilesData(event.dataTransfer, this.accept);
    if (files.length > 0) {
      this.dispatchEvent(new FileDropEvent('filedrop', { action: 'drop', file: files[0], files }));
    } else if (rejectedFiles.length > 0) {
      this.dispatchEvent(
        new FileDropEvent('filedropinvalid', {
          action: 'drop',
          file: rejectedFiles[0],
          files: rejectedFiles,
        }),
      );
    }
  };

  private _onPaste = (event: ClipboardEvent) => {
    const { files, rejectedFiles } = getMatchingFilesData(event.clipboardData, this.accept);
    if (files.length > 0) {
      event.preventDefault();
      this.dispatchEvent(new FileDropEvent('filedrop', { action: 'paste', file: files[0], files }));
    } else if (rejectedFiles.length > 0) {
      event.preventDefault();
      this.dispatchEvent(
        new FileDropEvent('filedropinvalid', {
          action: 'paste',
          file: rejectedFiles[0],
          files: rejectedFiles,
        }),
      );
    }
  };

  private _reset = () => {
    this._dragEnterCount = 0;
    this.classList.remove('drop-valid', 'drop-invalid');
  };
}

if (!customElements.get('file-drop')) {
  customElements.define('file-drop', FileDrop);
}
