/// <reference lib="webworker" />
// Web Worker entry point: all engine work happens off the main thread.
import { createEngineHost } from './host';
import type { EngineRequest, EngineResponse } from './protocol';

const handle = createEngineHost((msg: EngineResponse) => self.postMessage(msg));
self.onmessage = (e: MessageEvent<EngineRequest>) => handle(e.data);
