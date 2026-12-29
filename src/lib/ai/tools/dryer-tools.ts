// Domain Tool: Lò sấy Mủ tạp + Mủ nước (GĐ 5 bổ sung). Chỉ đọc: không đồng bộ, không điều khiển lò.
// Mọi con số lấy từ engine `src/lib/dryer` — cùng nguồn với màn Lò sấy.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { DRYER_LINE, LATEX_LINE, type DryerLine } from "@/lib/dryer/config"
import { dayTotals, kienQueue } from "@/lib/dryer/live"
import { readDryerLive } from "@/lib/dryer/live-server"
import { allocate, boxLabel, currentDryMs, currentShift, exitAt, exitedCount, pendingGates, stripYear, type DryerStop } from "@/lib/dryer/pacing"
import { dayChuyenForCsr } from "@/lib/product-lot-config"
import type { AssistantCardItem } from "@/lib/ai/doc-assistant-types"
import { sanitizeStr, type AssistantActorContext, type ToolExecutionOutput } from "./shared"

const NAME = "query_dryer_status"
export const DRYER_TOOL_NAMES = new Set<string>([NAME])

export function getDryerFunctionDeclarations(ctx: AssistantActorContext): Array<Record<string, unknown>> {
  if (!ctx.canProductView) return []
  return [{
    name: NAME,
    description:
      "Trạng thái lò sấy (Mủ tạp hoặc Mủ nước, mỗi dây chuyền 1 lò riêng) NGAY LÚC NÀY: lò chạy / dừng / chờ ca nào nhận, thùng sắp ra, nhiệt độ T1 T2, số thùng và số bành từng ca hôm nay, các lần ngưng và lý do, lô chưa kiểm tra thiết bị. Cho mã lô (và kiện A-D) để biết kiện đó đang ở thùng nào, mấy giờ ra lò, đã gửi vào Thành phẩm chưa hoặc vì sao chưa vào lò.",
    parameters: {
      type: "OBJECT",
      properties: {
        day_chuyen: { type: "STRING", enum: [DRYER_LINE, LATEX_LINE], description: "Lò của dây chuyền nào. Không nói rõ thì bỏ trống = Mủ tạp; hỏi cả 2 lò thì gọi 2 lần." },
        ma_lo: { type: "STRING", description: "Mã lô cần tìm, có hoặc không có năm (vd: 2413cs, 2413cs/26)." },
        kien: { type: "STRING", enum: ["A", "B", "C", "D"], description: "Kiện của lô." },
      },
    },
  }]
}

const REASON: Record<string, string> = { hu_may: "Hư máy", mat_dien: "Mất điện", cho_nl: "Chờ nguyên liệu", cho_ca: "Chờ giao ca", doi_ca: "Đổi ca", khac: "Khác" }
const HM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
const DM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit" })
const hm = (ms: number) => (Number.isFinite(ms) ? HM.format(ms) : null)
const reasonText = (s: DryerStop) => [REASON[s.reason ?? ""] ?? "Chưa ghi lý do", s.assetName, s.note].filter(Boolean).join(" · ")
const LOT_RE = /^[0-9]{1,6}[a-z]{0,10}$/

type Found = { kien: string; trang_thai: string; thung?: string; gio_ra_lo?: string | null; so_banh: number; ca?: string }

export async function executeDryerTool(ctx: AssistantActorContext, toolName: string, args: Record<string, unknown>): Promise<ToolExecutionOutput> {
  const fail = (error: string): ToolExecutionOutput => ({ toolName, modelResponse: { error }, cards: [], quickActions: [] })
  if (!ctx.canProductView) return fail("Bạn không có quyền xem lò sấy.")
  const lo = stripYear(sanitizeStr(args.ma_lo, 30).toLowerCase().replace(/\s+/g, ""))
  const kien = sanitizeStr(args.kien, 1).toUpperCase()
  if (lo && !LOT_RE.test(lo)) return fail("Mã lô không đúng dạng (vd: 2413cs).")

  const line: DryerLine = args.day_chuyen === LATEX_LINE ? LATEX_LINE : DRYER_LINE
  const href = `/dashboard/product/dryer${line === LATEX_LINE ? `?dc=${encodeURIComponent(line)}` : ""}`
  const { session, cfg, mode, day, serverNow: now } = await readDryerLive(ctx.actor.factoryId, line)
  const total = dayTotals(day, session, cfg, now)
  const st = session?.st
  const open = st?.stops.find((s) => s.to == null) ?? null
  const ex = st ? exitedCount(st, now) : 0
  const cur = st ? currentShift(st, now) : null
  const daChot = (day.shifts ?? []).reduce((n, s) => n + s.banh, 0)
  const status = !st ? "Lò chưa chạy" : st.wait ? `Ca trước đã chốt, chờ Ca ${st.ca} nhận lò` : open ? `Đang dừng: ${reasonText(open)}` : `Ca ${st.ca} đang chạy`

  const found = lo ? await findLot(ctx.actor.factoryId, line, lo, kien, { session, cfg, now, stopped: !!open }) : null
  const queue = session ? kienQueue(session, cfg, now) : []

  const modelResponse: Record<string, unknown> = {
    lo_say: line,
    luc: hm(now),
    trang_thai: status,
    ngay_san_xuat: day.ngaySx,
    ...(st ? {
      thung_ke_tiep: boxLabel(st, ex + 1),
      gio_ra_thung_ke_tiep: open ? "chưa biết, lò đang dừng" : hm(exitAt(st, ex + 1)),
      phut_say_moi_thung: Math.round(currentDryMs(st) / 6000) / 10,
      so_kien_con_o_lo: queue.length,
      kien_sap_ra: queue.slice(0, 8).map((k) => ({ kien: k.name, gio_ra: open && !(k.exit <= now) ? null : hm(k.exit), cho_kiem_thiet_bi: k.red })),
      kien_cho_kiem_tra_thiet_bi: pendingGates(session!.kiens, st).map((i) => `${session!.kiens[i].lo}·${session!.kiens[i].kien}`),
    } : {}),
    nhiet_do: { T1: mode.t1, T2: mode.t2 },
    tung_ca_hom_nay: [
      ...(day.shifts ?? []).map((s) => ({ ca: s.ca, so_thung: s.thung, so_banh: s.banh, da_chot: true })),
      ...(cur ? [{ ca: cur.ca, so_thung: cur.to - cur.base, so_banh: total.banh - daChot, da_chot: false }] : []),
    ],
    tong_hom_nay: { so_banh: total.banh, tan: Math.round(total.tan * 100) / 100, phut_ngung: Math.round(total.stopMs / 60_000) },
    cac_lan_ngung: total.stops.slice(-15).map((s) => ({ tu: hm(s.from), den: s.to ? hm(s.to) : "đang ngưng", phut: Math.round(((s.to ?? now) - s.from) / 60_000), ly_do: reasonText(s) })),
    ...(found ? { ket_qua_tim: found.length ? found : `Không tìm thấy lô ${lo}${kien ? ` kiện ${kien}` : ""} ở lò, ở danh sách kiện đã quét hay trong Thành phẩm.` } : {}),
  }

  const items: AssistantCardItem[] = found
    ? found.map((f, i) => ({
        id: `dryer-${i}`, code: f.kien, title: f.trang_thai,
        subtitle: [f.thung && `Thùng ${f.thung}`, f.gio_ra_lo && `ra ${f.gio_ra_lo}`, `${f.so_banh} bành`, f.ca && `Ca ${f.ca}`].filter(Boolean).join(" · "),
        href,
      }))
    : queue.slice(0, 8).map((k) => ({
        id: k.id, code: k.name, title: open && !(k.exit <= now) ? "Lò đang dừng, chưa biết giờ ra" : `Ra lò ${hm(k.exit) ?? "—"}`,
        subtitle: k.red ? "Chờ kiểm tra thiết bị" : null, href,
      }))
  return {
    toolName,
    modelResponse,
    cards: [{
      id: "dryer-status", title: found ? `Lô ${lo}${kien ? ` kiện ${kien}` : ""}` : `Lò sấy ${line}`, kpiLabel: status,
      totalCount: found ? found.length : queue.length, items, moreHref: href, moreLabel: "Mở màn Lò sấy",
    }],
    quickActions: [{ type: "link", label: "Mở màn Lò sấy", href }],
  }
}

type LiveCtx = Pick<Awaited<ReturnType<typeof readDryerLive>>, "session" | "cfg"> & { now: number; stopped: boolean }

/** Kiện đang ở lò → kiện đã quét chưa vào lò → kiện đã vào Thành phẩm trước đó. */
async function findLot(fid: string, line: DryerLine, lo: string, kien: string, { session, cfg, now, stopped }: LiveCtx): Promise<Found[]> {
  const out: Found[] = []
  const seen = new Set<string>()
  if (session) {
    const { st, kiens } = session
    const ex = exitedCount(st, now)
    const red = new Set(pendingGates(kiens, st))
    allocate(kiens, st, cfg).forEach((sl, i) => {
      const k = kiens[i]
      if (k.shiftIdx !== st.shiftIdx || k.lo.toLowerCase() !== lo || (kien && k.kien !== kien)) return
      const last = sl[sl.length - 1]?.box
      const outAll = last != null && last <= ex
      seen.add(k.kien)
      out.push({
        kien: `${k.lo}·${k.kien}`, so_banh: k.banh, ca: k.ca,
        trang_thai: k.sentAt ? "Đã ra lò, đã gửi vào Thành phẩm"
          : outAll ? (red.has(i) ? "Đã ra lò, chờ kiểm tra thiết bị nên chưa gửi" : "Đã ra lò, sắp tự gửi vào Thành phẩm")
          : stopped ? "Đang trong lò, lò đang dừng nên chưa biết giờ ra" : "Đang trong lò",
        ...(last != null ? { thung: sl[0].box === last ? boxLabel(st, last) : `${boxLabel(st, sl[0].box)} → ${boxLabel(st, last)}` } : {}),
        gio_ra_lo: last == null || (stopped && !outAll) ? null : hm(k.sentExit ?? exitAt(st, last)),
      })
    })
  }

  const db = getSupabaseAdmin()
  const [free, lots] = await Promise.all([
    db.from("product_confirm_drafts").select("ma_lo, kien, so_banh, ca").eq("factory_id", fid).eq("day_chuyen", line)
      .is("dryer_session_id", null).ilike("ma_lo", `${lo}/%`).limit(20),
    db.from("lots").select("ma_lo, loai_csr, day_chuyen, lot_transactions(ca, quet_luc, created_at, kien_a, kien_b, kien_c, kien_d)").eq("factory_id", fid)
      .ilike("ma_lo", `${lo}/%`).order("created_at", { ascending: false }).limit(6),
  ])
  if (free.error) throw new Error(free.error.message)
  if (lots.error) throw new Error(lots.error.message)
  for (const d of (free.data ?? []) as { ma_lo: string; kien: string; so_banh: number; ca: string }[]) {
    if (kien && d.kien !== kien) continue
    seen.add(d.kien)
    out.push({
      kien: `${stripYear(d.ma_lo)}·${d.kien}`, so_banh: Number(d.so_banh), ca: d.ca,
      trang_thai: !session ? "Đã quét, chưa vào lò vì lò chưa chạy"
        : d.ca !== session.st.ca ? `Đã quét cho Ca ${d.ca}, chưa vào lò vì lò đang ở Ca ${session.st.ca}`
        : "Đã quét, đang chờ đưa vào lò (mở màn quét hoặc màn điều khiển lò)",
    })
  }
  type Tx = { ca: string; quet_luc: string | null; created_at: string; kien_a: number; kien_b: number; kien_c: number; kien_d: number }
  for (const l of (lots.data ?? []) as { ma_lo: string; loai_csr: string | null; day_chuyen: string | null; lot_transactions: Tx[] }[]) {
    // Lô cũ có thể thiếu dây chuyền ⇒ suy theo chủng loại
    if ((l.day_chuyen || dayChuyenForCsr(l.loai_csr || "")) !== line) continue
    for (const x of l.lot_transactions) {
      const at = Date.parse(x.quet_luc ?? x.created_at)
      for (const [k, n] of [["A", x.kien_a], ["B", x.kien_b], ["C", x.kien_c], ["D", x.kien_d]] as const) {
        if (!(Number(n) > 0) || seen.has(k) || (kien && k !== kien)) continue
        out.push({ kien: `${stripYear(l.ma_lo)}·${k}`, so_banh: Number(n), ca: x.ca, trang_thai: "Đã ở Thành phẩm", gio_ra_lo: `${hm(at)} ngày ${DM.format(at)}` })
      }
    }
  }
  return out.slice(0, 20)
}
