/** Where the app keeps things on this device: the browser's own database (IndexedDB). */
import { del, get, keys, set } from "idb-keyval";

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export const deviceStore: Store = {
  get: (key) => get(key),
  set: (key, value) => set(key, value),
  delete: (key) => del(key),
  keys: async () => (await keys()).map(String),
};

/** For tests. */
export class MemoryStore implements Store {
  readonly values = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }

  async keys(): Promise<string[]> {
    return [...this.values.keys()];
  }
}
