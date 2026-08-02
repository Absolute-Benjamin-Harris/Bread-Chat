// A pushed bridge event, delivered on the single 'onEvent' channel.
// `dataJson` is the JSON-encoded payload ('' when there is none).
export type NativeMatrixEvent = { name: string; dataJson: string };

export type NativeMatrixModuleEvents = {
  onEvent(event: NativeMatrixEvent): void;
};
