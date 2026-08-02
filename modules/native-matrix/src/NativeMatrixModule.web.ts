import { registerWebModule, NativeModule } from 'expo';

import type { NativeMatrixModuleEvents } from './NativeMatrix.types';

// Web has no native crypto target. This stub keeps `expo start --web` building;
// `ping` works so a smoke test can run, everything else rejects.
class NativeMatrixModule extends NativeModule<NativeMatrixModuleEvents> {
  async call(method: string, _paramsJson: string): Promise<string> {
    if (method === 'ping') return '{"pong":true}';
    throw new Error(`native-matrix: no web implementation for '${method}'`);
  }
}

export default registerWebModule(NativeMatrixModule, 'NativeMatrixModule');
