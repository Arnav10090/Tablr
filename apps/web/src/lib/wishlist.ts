export interface WishlistStore {
  list(): Promise<string[]>;
  has(outletId: string): Promise<boolean>;
  add(outletId: string): Promise<void>;
  remove(outletId: string): Promise<void>;
  toggle(outletId: string): Promise<boolean>;
}

const STORAGE_KEY = "tablr:favorites";

export class LocalStorageWishlistStore implements WishlistStore {
  private read(): string[] {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [];
    } catch {
      return [];
    }
  }

  private write(ids: string[]): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Storage may be unavailable in restricted browser contexts.
    }
  }

  async list(): Promise<string[]> {
    return this.read();
  }

  async has(outletId: string): Promise<boolean> {
    return this.read().includes(outletId);
  }

  async add(outletId: string): Promise<void> {
    const ids = new Set(this.read());
    ids.add(outletId);
    this.write([...ids]);
  }

  async remove(outletId: string): Promise<void> {
    const ids = this.read().filter((id) => id !== outletId);
    this.write(ids);
  }

  async toggle(outletId: string): Promise<boolean> {
    const ids = new Set(this.read());
    let saved: boolean;
    if (ids.has(outletId)) {
      ids.delete(outletId);
      saved = false;
    } else {
      ids.add(outletId);
      saved = true;
    }
    this.write([...ids]);
    return saved;
  }
}

export const wishlistStore: WishlistStore = new LocalStorageWishlistStore();
