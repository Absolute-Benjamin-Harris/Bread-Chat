import { NativeMatrixBridge } from './NativeMatrixBridge';

// The process-wide native bridge singleton. The whole app talks to the native Rust
// matrix-sdk through this; App.tsx creates it and threads it down as `bridge`.

let instance: NativeMatrixBridge | null = null;

/** The singleton native bridge (lazily created so the native module isn't loaded until used). */
export function nativeBridge(): NativeMatrixBridge {
  if (!instance) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { nativeMatrixModule } = require('../../modules/native-matrix');
    instance = new NativeMatrixBridge(nativeMatrixModule);
  }
  return instance;
}
