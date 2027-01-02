/**
 * Thao tác của trực ca trên màn Lò sấy. Thuần: điện thoại áp ngay để màn hình phản hồi tức thì (kể cả mất mạng), máy chủ
 * áp lại đúng hàm này trên dữ liệu mới nhất rồi mới ghi DB — kết quả máy chủ là kết quả đúng.
 */
import {
  adjustTime, applyEndShift, closeWait, countShift, handOver, justOut, pushOut, undoHandOver, undoPushOut, canDeleteKien, canGateEarly, canEditQc, baleOf, boxBanh, boxRoom, capOf, changeDry, defaultQc, f05Rows, f13Rows, kiensInBox, kienState, lateStop, latestGates,
  markEdited, previousShift, receiveShift, resume, setBoxCap, setBoxKiens, setKienBanh, setPush, setStopReason, stopNow,
  type BoxQc, type DryerConfig, type DryerGate, type DryerKien, type DryerStopReason, type EarlyReason, type HandOver, type F05Row, type F13Row,
} from "./pacing"
import type { DryerEventKind, DryerSnapshot } from "./commit"
import { hangOf, packMissing, type PackInput } from "./pack"
import { f06Rows, troughError, type DryerTrough } from "./trough"

export type DryerOp =
  | { t: "stop" }
  | { t: "stop_reason"; reason: DryerStopReason; assetId: string | null; assetName: string | null; note: string }
  | { t: "resume" }
  | { t: "late_stop"; box: number }
  /** LƯU tấm Thùng: chỉ gửi phần có đổi. `rest` = `cap` là số mặc định cho cả các thùng sau */
  | { t: "box"; box: number; cap?: number; rest?: boolean; parts?: { id: string; banh: number }[]; qc?: BoxQc }
  /** KT thiết bị + cân ép bao gói. `fix` = sửa lần kiểm đã ghi trong ca này */
  | { t: "gate"; kienId: string; fix?: boolean; gate: Omit<DryerGate, "key" | "lo" | "kien" | "shiftIdx" | "at" | "ep" | "fix"> & { ep?: PackInput } }
  /** Cân ép của lô ngoại lệ / CSR5 vừa đầy (lô này không KT thiết bị); nhập lại = sửa */
  | { t: "pack"; kienId: string; by: string; ep: PackInput }
  | { t: "delete_kien"; id: string }
  /** Kiện lô ngoại lệ vừa quét (id nháp) nhận `banh` bành của thùng */
  | { t: "manual"; id: string; box: number }
  /** `stop` = dừng lò trong lúc chờ ca sau nhận. `nextCa` null = tắt lò; `keep` = đổi ca, mủ còn nằm trong lò (không có = đã ra hết thùng) */
  | { t: "end_shift"; cut: number; banh: number; nextCa: string | null; confirmMissing: boolean; stop?: boolean; keep?: boolean }
  /** Giao lò tại thùng `cut`; kiện cuối + số bành nhập sau bằng `count` */
  | ({ t: "handover" } & HandOver)
  | { t: "undo_handover" }
  /** Ca sau không nhận lò mà nghỉ luôn: lò thật đã ngưng sau thùng cuối của ca trước. `keep` = mủ còn trong lò (đọc lại từ nhật ký) */
  | { t: "close_wait"; keep: true }
  /** Ca vừa giao nhập kiện cuối (`id` null = ca không có kiện nào) + số bành; `ok` = đã xác nhận lệch lớn */
  | { t: "count"; id: string | null; banh: number; ok?: boolean }
  /** Lò thật vừa đẩy thùng ra ngay lúc bấm */
  | { t: "just_out" }
  /** Cho thùng kế ra trước giờ */
  | { t: "push_out"; lyDo: EarlyReason; note?: string }
  | { t: "undo_push"; box: number }
  /** Ca sau vào nhận lò */
  | { t: "receive"; ca: string; halt: "all" | number | null; run: boolean }
  /** Sửa số bành kiện chưa gửi — chỉ máy chủ gọi (đi kèm sửa nháp) */
  | { t: "edit_kien"; id: string; banh: number }
  | { t: "change_dry"; dryMs: number }
  /** Bù giờ từ thùng `box` trở đi, ms âm = ra sớm hơn */
  | { t: "adjust"; box: number; ms: number }
  /** Thời gian xích quay đẩy thùng, từ thùng kế trở đi */
  | { t: "push"; ms: number }
  /** Mủ nước: ghi / sửa (cùng `id`) 1 lần cán mương */
  | { t: "trough"; trough: DryerTrough }
  | { t: "trough_del"; id: string }

export type DryerOpContext = {
  cfg: DryerConfig
  qc: Record<number, BoxQc>
  /** KT thiết bị của ca đang chạy */
  gates: DryerGate[]
  /** Mủ nước: các mương đã cán gần đây. Không có = Mủ tạp */
  troughs?: DryerTrough[]
  /** Máy chủ nạp: nháp chưa vào lò (cho thao tác `manual`) */
  drafts?: Record<string, Pick<DryerKien, "key" | "lo" | "kien" | "banh" | "loaiBanh" | "phan">>
  /** Ca đang chờ nhập số: số bành còn nhận được của từng kiện chưa gửi */
  full?: Record<string, number>
}

export type DryerOpResult =
  | {
      ok: true
      kind: DryerEventKind
      after: DryerSnapshot
      qc: (BoxQc & { box: number })[]
      gates: (DryerGate & { id: string })[]
      shift: { shiftIdx: number; ca: string; base: number; to: number; f05: F05Row[]; f13: F13Row[] } | null
      close: boolean
      /** Tắt lò: kiện quét dư trả về danh sách chưa vào lò (không xoá nháp) */
      free?: string[]
      trough?: DryerTrough
      troughDel?: string
    }
  | { ok: false; error: string }

const no = (error: string): DryerOpResult => ({ ok: false, error })
/** Việc làm được khi ca sau chưa nhận lò */
const WHILE_WAITING = new Set<DryerOp["t"]>(["receive", "stop", "stop_reason", "resume", "change_dry", "just_out", "undo_handover", "count", "close_wait", "pack"])
/** Ca vừa giao vẫn KT thiết bị kiện của mình, sửa kết quả kiểm tra thùng của mình được */
const ofPendCa = (op: DryerOp, s: DryerSnapshot): boolean =>
  !!s.st.pend && ((op.t === "gate" && s.kiens.some((k) => k.id === op.kienId && k.shiftIdx === s.st.pend!.shiftIdx))
    || (op.t === "box" && op.box <= s.st.pend.to && op.cap == null && !op.parts))

export function applyOp(s: DryerSnapshot, op: DryerOp, ctx: DryerOpContext, now: number): DryerOpResult {
  const { st, kiens } = s
  const { cfg } = ctx
  const done = (kind: DryerEventKind, after: Partial<DryerSnapshot>, extra: Partial<Extract<DryerOpResult, { ok: true }>> = {}): DryerOpResult =>
    ({ ok: true, kind, after: { st, kiens, ...after }, qc: [], gates: [], shift: null, close: false, ...extra })

  if (st.pend?.off && op.t !== "pack" && op.t !== "count" && op.t !== "undo_handover" && !ofPendCa(op, s)) return no("Lò đã tắt, chờ nhập kiện cuối và số bành.")
  if (st.wait && !WHILE_WAITING.has(op.t) && !ofPendCa(op, s)) return no(`Ca ${st.ca} chưa nhận lò.`)
  switch (op.t) {
    case "stop": {
      const r = stopNow(st, now)
      return r.ok ? done("stop", { st: r.st }) : r
    }
    case "stop_reason": {
      const r = setStopReason(st, { reason: op.reason, assetId: op.assetId, assetName: op.assetName, note: op.note.trim() })
      return r.ok ? done("stop_reason", { st: r.st }) : r
    }
    case "resume": {
      const r = resume(st, kiens, cfg, now)
      return r.ok ? done("resume", { st: r.st, kiens: r.kiens }) : r
    }
    case "late_stop": {
      const r = lateStop(st, kiens, cfg, op.box, now)
      return r.ok ? done("late_stop", { st: r.st }) : r
    }
    case "box": {
      let cur: DryerSnapshot = s
      if (op.cap != null && (op.rest || op.cap !== boxBanh(op.box, kiens, st, cfg))) {
        const r = setBoxCap(cur.st, cur.kiens, cfg, op.box, op.cap, now, op.rest)
        if (!r.ok) return r
        cur = { ...cur, st: r.st }
      }
      if (op.parts) {
        const r = setBoxKiens(cur.st, cur.kiens, cfg, op.box, op.parts, now)
        if (!r.ok) return r
        cur = { st: r.st, kiens: r.kiens }
      }
      if (op.qc && !canEditQc(op.box, st, now)) return no("Thùng chưa ra lò hoặc thuộc ca đã kết thúc.")
      return done(op.parts ? "set_kiens" : op.cap != null ? "set_cap" : "qc", { ...cur, st: markEdited(cur.st, op.box) }, { qc: op.qc ? [{ ...op.qc, box: op.box }] : [] })
    }
    case "gate": {
      const i = kiens.findIndex((k) => k.id === op.kienId)
      const old = op.fix && i >= 0 ? latestGates(ctx.gates).find((g) => g.key === kiens[i].key && g.shiftIdx === st.shiftIdx) : undefined
      if (op.fix && !old) return no("Lần kiểm này không thuộc ca đang chạy, không sửa được.")
      if (op.gate.ep && packMissing(op.gate.ep)) return no("Chưa nhập đủ số liệu cân ép, bao gói.")
      if (!old && (i < 0 || (kienState(i, kiens, st, cfg, now) !== "gate" && !(ofPendCa(op, s) && !kiens[i].gateAt && !kiens[i].sentAt && !kiens[i].manual) && !canGateEarly(i, kiens, st, cfg, now)))) return no("Kiện này không còn chờ KT thiết bị.")
      const k = kiens[i]
      const { ep, ...g } = op.gate
      const data = {
        ...g, ...(cfg.mc3 ? { loai: baleOf(k, cfg) } : {}),
        ...(ep ? { ep: { ...ep, bocLo: ep.bocLo.trim(), thamLo: ep.thamLo.trim(), csr: hangOf(k.key), loai: baleOf(k, cfg) } } : {}),
      }
      if (old) return done("gate", {}, { gates: [{ ...data, id: k.id, key: old.key, lo: old.lo, kien: old.kien, shiftIdx: old.shiftIdx, at: old.at, fix: now }] })
      return done(
        "gate",
        { st: { ...st, gated: [...new Set([...(st.gated ?? []), k.key])] }, kiens: kiens.map((x) => (x === k ? { ...x, gateAt: now } : x)) },
        { gates: [{ ...data, id: k.id, key: k.key, lo: k.lo, kien: k.kien, shiftIdx: k.shiftIdx, at: now }] },
      )
    }
    case "pack": {
      const k = kiens.find((x) => x.id === op.kienId)
      if (!k?.manual) return no("Không còn kiện này ở lò.")
      if (packMissing(op.ep)) return no("Chưa nhập đủ số liệu cân ép, bao gói.")
      const old = latestGates(ctx.gates).find((g) => g.packOnly && g.key === k.key)
      const ep = { ...op.ep, bocLo: op.ep.bocLo.trim(), thamLo: op.ep.thamLo.trim(), csr: hangOf(k.key), loai: baleOf(k, cfg) }
      const none = { fe: true, nonfe: true, sus: true, kg: 0, t1: 0, t2: 0, refT1: 0, refT2: 0, dryMs: 0 }
      return done("gate", {}, { gates: [{
        ...none, id: k.id, key: k.key, lo: k.lo, kien: old?.kien ?? k.kien, shiftIdx: old?.shiftIdx ?? k.shiftIdx, at: old?.at ?? now, by: op.by, ep, packOnly: true, ...(old ? { fix: now } : {}),
      }] })
    }
    case "delete_kien": {
      const i = kiens.findIndex((k) => k.id === op.id)
      if (i < 0) return no("Kiện không còn ở lò.")
      if (!canDeleteKien(i, kiens, st, cfg, now)) return no("Kiện đã có bành ra lò, không xoá được.")
      const pins = Object.fromEntries(Object.entries(st.pins).map(([b, l]) => [b, l.filter((p) => p.id !== op.id)]))
      return done("delete_kien", { st: { ...st, pins }, kiens: kiens.filter((k) => k.id !== op.id) })
    }
    case "manual": {
      if (kiens.some((k) => k.id === op.id)) return no("Kiện này đã ở lò.")
      const d = ctx.drafts?.[op.id]
      if (!d) return no("Kiện lô khác chưa lưu xong — thử lại.")
      const list: DryerKien[] = [...kiens, { id: op.id, ...d, ca: st.ca, shiftIdx: st.shiftIdx, scanShiftIdx: st.shiftIdx, manual: true }]
      const loai = baleOf(d, cfg)
      const take = Math.min(d.banh, capOf(st, cfg, op.box, loai))
      // Lấy bành từ kiện chính trước (nhiều bành nhất), lô khác đã gán chỉ bớt khi không còn kiện nào khác
      const isManual = (id: string) => Number(!!kiens.find((k) => k.id === id)?.manual)
      const inBox = new Map<string, number>() // 1 kiện có thể nằm 2 phần trong thùng (phần đã ghim + phần tự xếp)
      for (const p of kiensInBox(op.box, list, st, cfg)) if (p.id && p.id !== op.id) inBox.set(p.id, (inBox.get(p.id) ?? 0) + p.banh)
      const parts = [...inBox].map(([id, banh]) => ({ id, banh }))
      const bale = new Map(list.map((k) => [k.id, baleOf(k, cfg)]))
      const others = (skip: string) => parts.filter((p) => p.id !== skip).map((p) => ({ banh: p.banh, loai: bale.get(p.id)! }))
      for (const p of [...parts].sort((a, b) => isManual(a.id) - isManual(b.id) || b.banh - a.banh)) {
        p.banh = Math.min(p.banh, boxRoom(st, cfg, op.box, [{ banh: take, loai }, ...others(p.id)], bale.get(p.id)!))
      }
      const r = setBoxKiens(st, list, cfg, op.box, [...parts.filter((p) => p.banh > 0), { id: op.id, banh: take }], now)
      return r.ok ? done("manual", { st: markEdited(r.st, op.box), kiens: r.kiens }) : r
    }
    case "handover": {
      const r = handOver(st, kiens, cfg, { ...op, now })
      return r.ok ? done("handover", { st: r.st, kiens: r.kiens }) : r
    }
    case "undo_handover": {
      const r = undoHandOver(st, kiens)
      return r.ok ? done("undo_handover", { st: r.st }) : r
    }
    case "count": {
      const r = countShift(st, kiens, cfg, { id: op.id, banh: op.banh, ok: op.ok, full: ctx.full, now })
      if (!r.ok) return r
      const sh = r.st.closed.find((x) => x.shiftIdx === st.pend!.shiftIdx)!
      const f05 = f05Rows(r.st, r.kiens, cfg, ctx.qc, sh, now)
      return done(st.pend!.off ? "close" : "count", { st: r.st, kiens: r.kiens }, {
        close: !!st.pend!.off, free: r.free,
        shift: { ...sh, f05: ctx.troughs ? f06Rows(f05, ctx.troughs) : f05, f13: f13Rows(ctx.gates.filter((g) => g.shiftIdx === sh.shiftIdx), cfg) },
      })
    }
    case "close_wait": {
      const r = closeWait(st, kiens, now)
      return r.ok ? done(r.close ? "close" : "handover", { st: r.st, kiens: r.kiens }, { close: r.close, free: r.free }) : r
    }
    case "just_out":
    case "push_out": {
      const r = op.t === "just_out" ? justOut(st, kiens, cfg, now) : pushOut(st, kiens, cfg, { lyDo: op.lyDo, note: op.note }, now)
      return r.ok ? done(op.t, { st: markEdited(r.st, r.box), kiens: r.kiens }) : r
    }
    case "undo_push": {
      const r = undoPushOut(st, kiens, cfg, op.box, now)
      return r.ok ? done("undo_push", { st: r.st, kiens: r.kiens }) : r
    }
    case "receive": {
      const r = receiveShift(st, kiens, cfg, { ...op, now })
      return r.ok ? done("receive", { st: r.st, kiens: r.kiens }) : r
    }
    case "edit_kien": {
      const r = setKienBanh(st, kiens, cfg, op.id, op.banh)
      return r.ok ? done("edit_kien", { st: r.st, kiens: r.kiens }) : r
    }
    case "end_shift": {
      const r = applyEndShift(st, kiens, cfg, { ...op, now })
      if (!r.ok) return r
      const sh = previousShift(r.st)!
      const f05 = f05Rows(r.st, r.kiens, cfg, ctx.qc, sh, now)
      return done("end_shift", { st: r.st, kiens: r.kiens }, {
        kind: op.nextCa == null ? "close" : "end_shift",
        close: op.nextCa == null,
        shift: { ...sh, f05: ctx.troughs ? f06Rows(f05, ctx.troughs) : f05, f13: f13Rows(ctx.gates.filter((g) => g.shiftIdx === sh.shiftIdx), cfg) },
      })
    }
    case "adjust": {
      const r = adjustTime(st, kiens, cfg, op.box, op.ms, now)
      return r.ok ? done("adjust", { st: markEdited(r.st, op.box), kiens: r.kiens }) : r
    }
    case "push": {
      const r = setPush(st, op.ms, now)
      return r.ok ? done("adjust", { st: r.st }) : r
    }
    case "trough": {
      if (!ctx.troughs) return no("Dây chuyền này không ghi mương.")
      const error = troughError(op.trough, ctx.troughs, st, cfg, now)
      return error ? no(error) : done("trough", {}, { trough: op.trough })
    }
    case "trough_del": {
      const x = ctx.troughs?.find((t) => t.id === op.id)
      return !x ? no("Không còn lần ghi mương này.") : x.khoa ? no("Ca đã chốt, không xoá được mương này.") : done("trough", {}, { troughDel: op.id })
    }
    case "change_dry":
      return op.dryMs > 0 ? done("change_dry", { st: changeDry(st, op.dryMs, now) }) : no("Thời gian sấy không hợp lệ.")
  }
}

export const qcOf = (qc: Record<number, BoxQc>, box: number, cfg: DryerConfig, loai?: number): BoxQc => qc[box] ?? defaultQc(box, cfg, loai)
