import type { JSX as PreactJSX } from 'preact';
import type { FileDrop, FileDropEvent } from './components/App/custom-els/FileDrop';
import type PinchZoom from './components/App/custom-els/PinchZoom';

declare global {
  interface HTMLElementEventMap {
    filedrop: FileDropEvent;
    filedropinvalid: FileDropEvent;
  }

  namespace preact.JSX {
    interface IntrinsicElements {
      'file-drop': PreactJSX.HTMLAttributes<FileDrop> & {
        accept?: string;
        onfiledrop?: (event: FileDropEvent) => void;
        onfiledropinvalid?: (event: FileDropEvent) => void;
      };
      'pinch-zoom': PreactJSX.HTMLAttributes<PinchZoom> & {
        onchange?: (event: Event) => void;
      };
    }
  }
}
