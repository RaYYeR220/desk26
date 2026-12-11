import type { KV } from "./kv.ts";
import { creditsFor, estimatePaper, MARK_ESTIMATE } from "./estimate.ts";
import { monthOf } from "./util.ts";

export { CREDITS_PER_DOLLAR, creditsFor, estimatePaper, MARK_ESTIMATE, PRICES } from "./estimate.ts";

export interface Usage {
  model: string;
  inTok: number;
  outTok: number;
}

export interface LedgerEntry extends Usage {
  ts: number;
  credits: number;
  purpose: string;
  ref?: string;
  /** True when the call timed out on our side: we can't know if it was billed, so we assume it was. */
  estimated?: boolean;
}

/** Smallest paper worth setting; used to say whether the desk is open at all. */
const MIN_PAPER = estimatePaper([
  { basis: "text", chars: 3000 },
  { basis: "text", chars: 3000 },
  { basis: "text", chars: 3000 },
]);

export class BudgetClosed extends Error {
  constructor() {
    super("closed for the month");
    this.name = "BudgetClosed";
  }
}

const micro = (credits: number) => Math.max(0, Math.ceil(credits * 1e6));
const fromKey = (key: string) => Number(key.slice(key.lastIndexOf("-") + 1)) / 1e6 || 0;
const HOLD_TTL = 30 * 60_000;

/**
 * Append-only spend ledger. Each AI call is its own key whose last segment is its cost in
 * micro-credits, so a month's total is one `list` and no reads. Running jobs hold their
 * estimate until they finish, so two jobs can't both squeeze under the cap.
 */
export class Budget {
  private kv: KV;
  readonly cap: number;
  private reserve: number;
  private now: () => number;
  private seq = 0;

  constructor(kv: KV, opts: { cap: number; reserveForMarking: number; now?: () => number }) {
    this.kv = kv;
    this.cap = opts.cap;
    this.reserve = opts.reserveForMarking;
    this.now = opts.now ?? Date.now;
  }

  private suffix() {
    return `${String(this.now()).padStart(13, "0")}-${(this.seq++ % 46656).toString(36).padStart(3, "0")}${Math.random().toString(36).slice(2, 5)}`;
  }

  async record(usage: Usage, purpose: string, ref?: string, estimated = false): Promise<LedgerEntry> {
    const entry: LedgerEntry = { ts: this.now(), ...usage, credits: creditsFor(usage.model, usage.inTok, usage.outTok), purpose, ref };
    if (estimated) entry.estimated = true;
    await this.kv.set(`ledger/${monthOf(entry.ts)}/${this.suffix()}-${micro(entry.credits)}`, entry);
    return entry;
  }

  /** This month's spend plus what running jobs are holding. */
  async spent(): Promise<number> {
    const month = monthOf(this.now());
    const [ledger, holds] = await Promise.all([this.kv.list(`ledger/${month}/`), this.kv.list(`holds/${month}/`)]);
    const live = holds.filter((k) => this.now() - Number(k.split("/")[2].slice(0, 13)) < HOLD_TTL);
    return [...ledger, ...live].reduce((sum, k) => sum + fromKey(k), 0);
  }

  async status() {
    const spent = await this.spent();
    return {
      spentCredits: Math.round(spent * 1e4) / 1e4,
      capCredits: this.cap,
      open: spent + MIN_PAPER <= this.cap - this.reserve,
      markingOpen: spent + MARK_ESTIMATE <= this.cap,
    };
  }

  /**
   * Reserves `estimate` for a job, or throws BudgetClosed. Setting papers stops short of
   * the cap by a reserve so that sitting papers that already exist keeps working.
   */
  async hold(id: string, estimate: number, kind: "paper" | "mark"): Promise<() => Promise<void>> {
    const limit = kind === "paper" ? this.cap - this.reserve : this.cap;
    if ((await this.spent()) + estimate > limit) throw new BudgetClosed();
    const key = `holds/${monthOf(this.now())}/${String(this.now()).padStart(13, "0")}-${id.replace(/[^\w]/g, "")}-${micro(estimate)}`;
    await this.kv.set(key, { id, estimate, kind });
    return () => this.kv.delete(key);
  }
}
