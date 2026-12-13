/** Ограничение частоты: не больше limit событий за windowMs на ключ (скользящее окно). */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private limit: number;
  private windowMs: number;
  private maxKeys: number;
  constructor(limit: number, windowMs: number, maxKeys = 10_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }
  take(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    // delete + set переносит ключ в конец: в начале Map остаются самые давние — их и вытесняем
    this.hits.delete(key);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) this.evict();
    return true;
  }
  /** Убирает самых давно активных: сброс всех ключей разом обнулил бы лимит и для атакующего */
  private evict() {
    for (const k of this.hits.keys()) {
      if (this.hits.size <= this.maxKeys * 0.9) break;
      this.hits.delete(k);
    }
  }
  get size() {
    return this.hits.size;
  }
}
