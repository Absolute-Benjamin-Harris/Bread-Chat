import { NativeModule, requireNativeModule } from 'expo';

import type { NativeMatrixModuleEvents } from './NativeMatrix.types';

declare class NativeMatrixModule extends NativeModule<NativeMatrixModuleEvents> {
  /**
   * Generic JSON-RPC entry point. Resolves with a JSON-encoded result ('' = no
   * result), rejects when the native handler throws. See NATIVE_CRYPTO_PLAN.md.
   */
  call(method: string, paramsJson: string): Promise<string>;

  /**
   * Present an in-app QuickLook preview of a local file (`file://…` uri or path). Resolves
   * once the preview is on screen; rejects if the file is missing or can't be previewed.
   * iOS only.
   */
  previewDocument(uri: string): Promise<void>;
}

export default requireNativeModule<NativeMatrixModule>('NativeMatrix');
