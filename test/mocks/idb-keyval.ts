/**
 * In-memory stand-in for `idb-keyval`, with the object store requests the
 * telegram cache uses. Use it with
 * `vi.mock("idb-keyval", () => import("<path to>/test/mocks/idb-keyval"))`.
 */

/** What the store holds, and switches and counters for tests. */
export const idbMock = {
  entries: new Map<string, any>(),
  /** When set, writes fail the way a full or unavailable IndexedDB does. */
  failWrites: false,
  /** When set, reads wait for it, so a slow cache can be simulated. */
  readGate: null as Promise<void> | null,
  /** Entries written since the last reset. */
  written: 0,
  /** Entries whose value was read since the last reset. */
  valuesRead: 0,
  /** Number of requests that read values since the last reset. */
  reads: 0,
  reset() {
    this.entries.clear();
    this.failWrites = false;
    this.readGate = null;
    this.written = 0;
    this.valuesRead = 0;
    this.reads = 0;
  },
};

class KeyRange {
  constructor(
    private _lower?: string,
    private _upper?: string,
    private _lowerOpen = false,
    private _upperOpen = false,
  ) {}

  static bound = (lower: string, upper: string, lowerOpen?: boolean, upperOpen?: boolean) =>
    new KeyRange(lower, upper, lowerOpen, upperOpen);

  static lowerBound = (lower: string, open?: boolean) => new KeyRange(lower, undefined, open);

  static upperBound = (upper: string, open?: boolean) =>
    new KeyRange(undefined, upper, false, open);

  includes(key: string): boolean {
    if (this._lower !== undefined && (this._lowerOpen ? key <= this._lower : key < this._lower)) {
      return false;
    }
    return this._upper === undefined || (this._upperOpen ? key < this._upper : key <= this._upper);
  }
}
// jsdom has no IndexedDB
(globalThis as any).IDBKeyRange = KeyRange;

const keysIn = (range?: KeyRange | null, count?: number): string[] =>
  Array.from(idbMock.entries.keys())
    .filter((key) => !range || range.includes(key))
    .sort()
    .slice(0, count);

const objectStore = {
  transaction: Promise.resolve(),
  count: async () => idbMock.entries.size,
  getAllKeys: async (range?: KeyRange | null, count?: number) => {
    if (idbMock.readGate) await idbMock.readGate;
    return keysIn(range, count);
  },
  getAll: async (range?: KeyRange | null) => {
    if (idbMock.readGate) await idbMock.readGate;
    const values = keysIn(range).map((key) => idbMock.entries.get(key));
    idbMock.reads++;
    idbMock.valuesRead += values.length;
    return values;
  },
  delete: (range: KeyRange) => {
    for (const key of keysIn(range)) idbMock.entries.delete(key);
  },
};

export const createStore =
  () =>
  async <T>(_mode: string, callback: (store: typeof objectStore) => T | PromiseLike<T>) =>
    callback(objectStore);

export const promisifyRequest = <T>(request: T): T => request;

export const setMany = async (pairs: [string, any][]) => {
  if (idbMock.failWrites) throw new Error("QuotaExceededError");
  for (const [key, value] of pairs) idbMock.entries.set(key, value);
  idbMock.written += pairs.length;
};

export const getMany = async (keys: string[]) => keys.map((key) => idbMock.entries.get(key));

export const delMany = async (keys: string[]) => {
  for (const key of keys) idbMock.entries.delete(key);
};

export const clear = async () => idbMock.entries.clear();
