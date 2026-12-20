// Promise wrapper around the reconstruction worker. Later requests of the same kind supersede earlier ones.
import type { PointColumns } from "./formats";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; kind: string }>();
const latest = new Map<string, number>();
let initPromise: Promise<void> | null = null;

function get(): Worker {
  if (!worker) {
    worker = new Worker(new URL("../workers/recon.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const { id, type } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (type === "error") p.reject(new Error(e.data.error));
      else if (latest.get(p.kind) !== id && p.kind !== "init") p.reject(new Error("superseded"));
      else p.resolve(e.data);
    };
  }
  return worker;
}

function call<T = any>(kind: string, msg: any, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  const prev = latest.get(kind);
  if (prev && kind !== "init") get().postMessage({ type: "cancel", target: prev });
  latest.set(kind, id);
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject, kind });
    get().postMessage({ ...msg, id }, transfer);
  });
}

export function initWorkerPoints(p: PointColumns) {
  const copy = { n: p.n, x: p.x.slice(), y: p.y.slice(), z: p.z.slice(), t: p.t.slice(), mag: p.mag.slice(), flags: p.flags.slice() };
  initPromise = call("init", { type: "init", points: copy }, [copy.x.buffer, copy.y.buffer, copy.z.buffer, copy.t.buffer, copy.mag.buffer, copy.flags.buffer]);
  return initPromise;
}

export async function workerCall<T = any>(kind: "kde" | "rethreshold" | "section", msg: any): Promise<T> {
  if (initPromise) await initPromise;
  return call<T>(kind, { ...msg, type: kind });
}
