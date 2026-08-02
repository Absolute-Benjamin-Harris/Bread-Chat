import { NativeModule, requireNativeModule } from 'expo';

import type { NativeMatrixModuleEvents } from './NativeMatrix.types';

declare class NativeMatrixModule extends NativeModule<NativeMatrixModuleEvents> {
  /**
   * Generic JSON-RPC entry point. Resolves with a JSON-encoded result ('' = no
   * result), rejects when the native handler throws. See NATIVE_CRYPTO_PLAN.md.
   */
  call(method: string, paramsJson: string): Promise<string>;
}

export default requireNativeModule<NativeMatrixModule>('NativeMatrix');
