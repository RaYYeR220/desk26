import type { KV } from "./kv.ts";
import type { ClassRow } from "./marking.ts";
import type { Mark, Sitting, Transcript } from "./types.ts";

export interface ResitRecord {
  day: string;
  questionId: string;
  mark: Mark;
}

/**
 * Sittings, their marks and transcripts. A sitting's id is its private capability; marks are
 * claimed once per question, finishing is claimed once per sitting, and class rows are one
 * key per sitting, so nothing here is read-modify-write on shared state.
 */
export class SittingStore {
  private kv: KV;

  constructor(kv: KV) {
    this.kv = kv;
  }

  create(s: Sitting) {
    return this.kv.setIfNew(`sittings/${s.id}`, s);
  }
  get(id: string) {
    return /^[\w-]{10,64}$/.test(id) ? this.kv.get<Sitting>(`sittings/${id}`) : Promise.resolve(null);
  }

  getMark(sid: string, qid: string) {
    return this.kv.get<Mark>(`answers/${sid}/${qid}`);
  }
  saveMark(sid: string, mark: Mark) {
    return this.kv.setIfNew(`answers/${sid}/${mark.questionId}`, mark);
  }
  async marks(sid: string): Promise<Mark[]> {
    const keys = await this.kv.list(`answers/${sid}/`);
    return (await Promise.all(keys.map((k) => this.kv.get<Mark>(k)))).filter((m): m is Mark => m !== null);
  }

  /** Claims the finish for one transcript id; returns the id that won. */
  async claimFinish(sid: string, tid: string): Promise<string> {
    if (await this.kv.setIfNew(`finished/${sid}`, { tid })) return tid;
    return (await this.kv.get<{ tid: string }>(`finished/${sid}`))!.tid;
  }
  async finishedAs(sid: string): Promise<string | null> {
    return (await this.kv.get<{ tid: string }>(`finished/${sid}`))?.tid ?? null;
  }

  putTranscript(t: Transcript) {
    return this.kv.set(`transcripts/${t.id}`, t);
  }
  transcript(tid: string) {
    return /^[\w-]{10,64}$/.test(tid) ? this.kv.get<Transcript>(`transcripts/${tid}`) : Promise.resolve(null);
  }

  addClassRow(paperId: string, row: ClassRow) {
    return this.kv.set(`class/${paperId}/${row.sittingId}`, row);
  }
  async classRows(paperId: string): Promise<ClassRow[]> {
    const keys = await this.kv.list(`class/${paperId}/`);
    return (await Promise.all(keys.map((k) => this.kv.get<ClassRow>(k)))).filter((r): r is ClassRow => r !== null);
  }

  getResit(sid: string, day: string) {
    return this.kv.get<ResitRecord>(`resits/${sid}/${day}`);
  }
  saveResit(sid: string, r: ResitRecord) {
    return this.kv.setIfNew(`resits/${sid}/${r.day}`, r);
  }
}
