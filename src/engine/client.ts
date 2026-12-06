// Main-thread wrapper around the engine worker: request/response correlation by id, typed results.
import type {
  EngineRequest, EngineResponse, PositionInfo, ResponseOf, SearchParams, SearchSummary,
} from './protocol';

type Pending = { resolve: (r: EngineResponse) => void; reject: (e: Error) => void; onInfo?: (i: SearchSummary) => void };

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;

export class EngineClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly worker: Worker;

  /** Pass your own Worker (e.g. in tests); by default the bundled engine worker is spawned. */
  constructor(worker?: Worker) {
    this.worker = worker ?? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<EngineResponse>) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.failAll(new Error(e.message || 'engine worker error'));
  }

  private onMessage(msg: EngineResponse): void {
    const p = this.pending.get(msg.id);
    if (!p) return;
    if (msg.type === 'info') { p.onInfo?.(msg); return; }
    this.pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else p.resolve(msg);
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private request<T extends EngineResponse['type']>(req: Distribute<EngineRequest>, onInfo?: (i: SearchSummary) => void): Promise<ResponseOf<T>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: EngineResponse) => void, reject, onInfo });
      this.worker.postMessage({ ...req, id } as EngineRequest);
    });
  }

  init(hashMB = 16): Promise<ResponseOf<'ready'>> { return this.request<'ready'>({ type: 'init', hashMB }); }
  newGame(): Promise<ResponseOf<'ok'>> { return this.request<'ok'>({ type: 'newGame' }); }

  /** Resolves with the position description, or rejects with the validation error (bad FEN / illegal move). */
  async setPosition(fen?: string, moves?: string[]): Promise<PositionInfo> {
    const r = await this.request<'position'>({ type: 'setPosition', fen, moves });
    if (!r.ok) throw new Error(r.error);
    return r;
  }

  search(params: SearchParams = {}, onInfo?: (i: SearchSummary) => void): Promise<ResponseOf<'bestmove'>> {
    return this.request<'bestmove'>({ type: 'search', ...params }, onInfo);
  }

  /** The search is synchronous inside the worker and bounded by the hard limit; terminating is the way to cancel. */
  terminate(): void {
    this.worker.terminate();
    this.failAll(new Error('engine worker terminated'));
  }
}
