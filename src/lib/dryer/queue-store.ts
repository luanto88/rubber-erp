// Kho trên máy (IndexedDB) cho màn Lò sấy: thao tác chưa gửi được + bản chụp trạng thái gần nhất để mở lại khi mất mạng.
// IndexedDB hỏng / bị chặn ⇒ mọi hàm trả giá trị an toàn, màn lò vẫn chạy (chỉ không giữ được thao tác khi tắt trang).
import type { DryerOp } from "./ops"

export type PendingOp = { id: string; owner: string; sessionId: string; clientAt: number; op: DryerOp; /** Ca đang nhìn lúc bấm */ shiftIdx?: number }

const OPS = "ops"
const SNAP = "snap"

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open("rubber-erp-dryer", 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(OPS, { keyPath: "id" })
        req.result.createObjectStore(SNAP)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

let db: Promise<IDBDatabase | null> | null = null

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const d = await (db ??= open())
  if (!d) return null
  return new Promise((resolve) => {
    try {
      const req = fn(d.transaction(store, mode).objectStore(store))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function loadOps(owner: string): Promise<PendingOp[]> {
  const all = (await run<PendingOp[]>(OPS, "readonly", (s) => s.getAll())) ?? []
  return all.filter((x) => x.owner === owner).sort((a, b) => a.clientAt - b.clientAt)
}
export const putOp = (op: PendingOp) => run(OPS, "readwrite", (s) => s.put(op))
export const removeOp = (id: string) => run(OPS, "readwrite", (s) => s.delete(id))
export const saveSnap = (owner: string, value: unknown) => run(SNAP, "readwrite", (s) => s.put(value, owner))
export const loadSnap = <T>(owner: string) => run(SNAP, "readonly", (s) => s.get(owner) as IDBRequest<T>)
