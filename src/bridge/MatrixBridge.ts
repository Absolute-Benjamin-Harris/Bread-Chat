// The WebView-backed RPC client is gone — the app talks to the native Rust SDK
// (NativeMatrixBridge) everywhere. `MatrixBridge` is kept only as a type alias for the
// transport-agnostic BridgeClient so the ~30 callers typed `bridge: MatrixBridge` don't
// all need touching; the concrete instance is the native bridge, created in App.tsx.
import { BridgeClient, BridgeEventListener } from './BridgeClient';

export type MatrixBridge = BridgeClient;
export type EventListener = BridgeEventListener;
