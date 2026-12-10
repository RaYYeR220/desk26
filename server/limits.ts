import type { KV } from "./kv.ts";
import { dayOf } from "./util.ts";

/** Per-visitor daily allowances, keyed by a salted hash of the caller's IP (never the IP). */
export class Limits {
  private kv: KV;
  private now: () => number;

  constructor(kv: KV, now: () => number = Date.now) {
    this.kv = kv;
    this.now = now;
  }

  /** Takes one of `max` slots for today; false when they're all used. */
  async take(visitor: string, kind: string, max: number): Promise<boolean> {
    const prefix = `limits/${dayOf(this.now())}/${visitor}/${kind}/`;
    let n = (await this.kv.list(prefix)).length;
    // A concurrent request can take the same slot number; step past it instead of overwriting.
    for (let tries = 0; n < max && tries < 5; tries++, n++) {
      if (await this.kv.setIfNew(`${prefix}${String(n).padStart(4, "0")}`, { at: this.now() })) return true;
    }
    return false;
  }
}
