import type { NativeMatrixModuleLike } from '../../src/bridge/NativeMatrixBridge';
import type { NativeMatrixEvent } from './src/NativeMatrix.types';
import NativeMatrix from './src/NativeMatrixModule';

export type { NativeMatrixEvent };

/**
 * Adapts the raw autolinked Expo native module to the transport-agnostic shape
 * `NativeMatrixBridge` consumes. This is the ONE place the app couples to the
 * `expo` native-module API surface — `NativeMatrixBridge` itself stays pure and
 * unit-testable with an injected fake. See src/crypto/NATIVE_CRYPTO_PLAN.md.
 */
export const nativeMatrixModule: NativeMatrixModuleLike = {
  call: (method, paramsJson) => NativeMatrix.call(method, paramsJson),
  addEventListener: (listener: (event: NativeMatrixEvent) => void) =>
    NativeMatrix.addListener('onEvent', listener),
};
