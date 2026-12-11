import type { KV } from "./kv.ts";
import type { Paper, PaperEvent } from "./types.ts";

type Listener = (e: PaperEvent) => void;

/** In-process fan-out so a stream on the same instance sees events the moment they happen. */
export class EventBus {
  private listeners = new Map<string, Set<Listener>>();

  on(paperId: string, fn: Listener): () => void {
    let set = this.listeners.get(paperId);
    if (!set) {
      set = new Set();
      this.listeners.set(paperId, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.listeners.delete(paperId);
    };
  }

  emit(paperId: string, e: PaperEvent) {
    for (const fn of this.listeners.get(paperId) ?? []) fn(e);
  }
}

const seqKey = (seq: number) => String(seq).padStart(6, "0");

/**
 * Papers and their event logs. A paper's record and events have one writer (the job that
 * sets it). While it runs, each event is its own key; when it ends the whole log is sealed
 * into one key so replaying a finished paper is a single read.
 */
export class PaperStore {
  private kv: KV;

  constructor(kv: KV) {
    this.kv = kv;
  }

  async create(paper: Paper): Promise<boolean> {
    return this.kv.setIfNew(`papers/${paper.id}`, paper);
  }

  async put(paper: Paper): Promise<void> {
    await this.kv.set(`papers/${paper.id}`, paper);
  }

  /** By id, or by a public alias such as `netlify-2026`. */
  async get(idOrAlias: string): Promise<Paper | null> {
    if (!/^[\w-]{1,64}$/.test(idOrAlias)) return null;
    const direct = await this.kv.get<Paper>(`papers/${idOrAlias}`);
    if (direct) return direct;
    const alias = await this.kv.get<{ paperId: string }>(`alias/${idOrAlias}`);
    return alias ? this.kv.get<Paper>(`papers/${alias.paperId}`) : null;
  }

  async setAlias(alias: string, paperId: string): Promise<void> {
    await this.kv.set(`alias/${alias}`, { paperId, at: Date.now() });
  }

  async appendEvent(paperId: string, e: PaperEvent): Promise<void> {
    await this.kv.set(`events/${paperId}/${seqKey(e.seq)}`, e);
  }

  async seal(paperId: string, events: PaperEvent[]): Promise<void> {
    await this.kv.set(`eventlog/${paperId}`, events);
  }

  /** Events after `after`, in order. */
  async events(paperId: string, after = 0): Promise<PaperEvent[]> {
    const sealed = await this.kv.get<PaperEvent[]>(`eventlog/${paperId}`);
    if (sealed) return sealed.filter((e) => e.seq > after);
    const keys = (await this.kv.list(`events/${paperId}/`)).filter((k) => Number(k.slice(k.lastIndexOf("/") + 1)) > after);
    const events = await Promise.all(keys.map((k) => this.kv.get<PaperEvent>(k)));
    return events.filter((e): e is PaperEvent => e !== null).sort((a, b) => a.seq - b.seq);
  }
}
