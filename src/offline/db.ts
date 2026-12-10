export interface OutboxItem {
  id: string;
  idempotencyKey: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body: any;
  tempId?: string;
  resource?: string;
  optimisticRecord?: any;
  createdAt: string;
  status: 'pending' | 'conflict';
  errorMessage?: string;
}

export interface CacheEntry {
  key: string;
  data: any;
  updatedAt: number;
}

export interface IdMapEntry {
  tempId: string;
  serverId: string;
  createdAt: number;
}

const DB_VERSION = 1;

export class OfflineDatabase {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly dbName: string;

  constructor(dbName: string) {
    this.dbName = dbName;
  }

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }

      const request = indexedDB.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('api_cache')) {
          db.createObjectStore('api_cache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('id_map')) {
          db.createObjectStore('id_map', { keyPath: 'tempId' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return this.dbPromise;
  }

  private async withStore<T>(
    storeName: string,
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = run(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async getCache(key: string): Promise<CacheEntry | undefined> {
    try {
      return await this.withStore<CacheEntry | undefined>('api_cache', 'readonly', (s) => s.get(key));
    } catch {
      return undefined;
    }
  }

  async setCache(key: string, data: any): Promise<void> {
    try {
      await this.withStore('api_cache', 'readwrite', (s) =>
        s.put({ key, data, updatedAt: Date.now() })
      );
    } catch {
      // Abaikan jika storage penuh / mode privat
    }
  }

  async getAllCache(): Promise<CacheEntry[]> {
    try {
      return await this.withStore<CacheEntry[]>('api_cache', 'readonly', (s) => s.getAll());
    } catch {
      return [];
    }
  }

  async getOutbox(): Promise<OutboxItem[]> {
    try {
      const items = await this.withStore<OutboxItem[]>('outbox', 'readonly', (s) => s.getAll());
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch {
      return [];
    }
  }

  async putOutbox(item: OutboxItem): Promise<void> {
    await this.withStore('outbox', 'readwrite', (s) => s.put(item));
  }

  async deleteOutbox(id: string): Promise<void> {
    await this.withStore('outbox', 'readwrite', (s) => s.delete(id));
  }

  async getIdMap(): Promise<Record<string, string>> {
    try {
      const entries = await this.withStore<IdMapEntry[]>('id_map', 'readonly', (s) => s.getAll());
      const map: Record<string, string> = {};
      for (const entry of entries) {
        map[entry.tempId] = entry.serverId;
      }
      return map;
    } catch {
      return {};
    }
  }

  async putIdMap(tempId: string, serverId: string): Promise<void> {
    try {
      await this.withStore('id_map', 'readwrite', (s) =>
        s.put({ tempId, serverId, createdAt: Date.now() })
      );
    } catch {
      // Abaikan
    }
  }
}
