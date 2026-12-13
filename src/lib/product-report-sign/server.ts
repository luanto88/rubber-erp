// Ký số F11 / F12 (GĐ4, 2026-12-06) — phần máy chủ (service role). Bảng nối product_report_sign_requests
// (migration 20261246) giữ quan hệ bản cứng ↔ yeu_cau_ky. Lỗi đồng bộ chỉ log, không ném — không được làm hỏng lượt ký.
//
// Quy tắc: chỉ ký BẢN CỨNG hiện hành (ngày đã phê duyệt đủ ca) có `sign_boxes`. Huỷ phê duyệt ca ⇒ bản cứng hết hiệu
// lực ⇒ yêu cầu ký đang luân chuyển bị huỷ (cancelProductReportSigningForDay). Yêu cầu đã hoàn tất giữ nguyên (bất biến).

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { cancelSigningRequest } from "@/lib/signing/requests"
import { computeDayLocks, loadCurrentSnapshots } from "@/app/dashboard/product/confirm/report-snapshots-core"
import { SYSTEM_REPORTS, type SystemReportLoai } from "@/lib/system-report-sign/registry"
import { syncGeneratedRecordForProductSnapshot } from "@/lib/iso/generated-records"

export const PRODUCT_SIGN_MODUN = "product"
export const PRODUCT_SIGN_TABLE = "product_report_sign_requests"

export type ProductSignStatus = "cho_ky" | "tra_ve" | "da_ky" | "huy"

export type ProductSignRow = {
  id: string
  factory_id: string
  snapshot_id: string
  ngay_sx: string
  loai: "F11" | "F12"
  yeu_cau_ky_id: string
  trang_thai: ProductSignStatus
  nguoi_lap_id: string | null
  giam_doc_id: string | null
  gui_ky_luc: string
}

const COLS = "id,factory_id,snapshot_id,ngay_sx,loai,yeu_cau_ky_id,trang_thai,nguoi_lap_id,giam_doc_id,gui_ky_luc"

export function isMissingProductSignTable(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42P01" || err.code === "PGRST205" || /product_report_sign_requests/.test(err.message || ""))
}

export function loaiTaiLieuOf(kind: "F11" | "F12"): SystemReportLoai {
  return kind === "F11" ? "product_f11" : "product_f12"
}

/** Mã hồ sơ: F11-061226; đã có yêu cầu (đang ký / hoàn tất) của bản cứng KHÁC cùng ngày ⇒ thêm "/2", "/3"… */
export async function nextProductMaHoSo(factoryId: string, ngay: string, kind: "F11" | "F12"): Promise<string> {
  const [y, m, d] = ngay.split("-")
  const base = `${kind}-${d}${m}${y.slice(2)}`
  const { data } = await getSupabaseAdmin()
    .from("yeu_cau_ky")
    .select("ma_ho_so")
    .eq("factory_id", factoryId)
    .eq("modun", PRODUCT_SIGN_MODUN)
    .eq("loai_tai_lieu", loaiTaiLieuOf(kind))
    .like("ma_ho_so", `${base}%`)
  const used = new Set((data || []).map((r) => String(r.ma_ho_so)))
  if (!used.has(base)) return base
  for (let i = 2; i < 100; i++) if (!used.has(`${base}/${i}`)) return `${base}/${i}`
  return `${base}/${Date.now()}`
}

/** Trạng thái ký F11 / F12 của 1 ngày (bản cứng hiện hành + yêu cầu gần nhất của chính bản đó). */
export type ProductDaySignInfo = {
  kind: "F11" | "F12"
  maTaiLieu: string
  tenPhieu: string
  snapshotId: string | null
  /** Bản cứng hiện hành có khung ký. */
  signable: boolean
  /** Bản cứng đó đã có yêu cầu ký (trừ huỷ). */
  request: (ProductSignRow & { file_hien_tai: string | null; yc_trang_thai: string | null }) | null
  /** Có yêu cầu ĐÃ KÝ thuộc bản cứng cũ (trước khi huỷ phê duyệt ca). */
  staleSignedYeuCauId: string | null
}

export async function loadProductDaySigning(factoryId: string, ngay: string): Promise<{
  fullyLocked: boolean
  unavailable: boolean
  items: ProductDaySignInfo[]
}> {
  const supabase = getSupabaseAdmin()
  const locks = await computeDayLocks(factoryId, ngay)
  const current: Awaited<ReturnType<typeof loadCurrentSnapshots>> = locks.fullyLocked
    ? await loadCurrentSnapshots(factoryId, ngay, locks.lockIds)
    : { missing: false, rows: {}, f09ByLine: {} }
  const { data: reqs, error } = await supabase
    .from(PRODUCT_SIGN_TABLE)
    .select(COLS)
    .eq("factory_id", factoryId)
    .eq("ngay_sx", ngay)
    .order("gui_ky_luc", { ascending: false })
  if (error && !isMissingProductSignTable(error)) throw new Error(error.message)
  const rows = (reqs || []) as ProductSignRow[]
  const ycIds = rows.map((r) => r.yeu_cau_ky_id)
  const ycMap = new Map<string, { trang_thai: string; file_hien_tai: string | null }>()
  if (ycIds.length) {
    const { data: ycs } = await supabase.from("yeu_cau_ky").select("id,trang_thai,file_hien_tai").in("id", ycIds)
    for (const y of ycs || []) ycMap.set(y.id as string, { trang_thai: y.trang_thai as string, file_hien_tai: (y.file_hien_tai as string) ?? null })
  }
  const items: ProductDaySignInfo[] = (["F11", "F12"] as const).map((kind) => {
    const cfg = SYSTEM_REPORTS[loaiTaiLieuOf(kind)]
    const snap = current.rows[kind] ?? null
    const mine = snap ? rows.find((r) => r.snapshot_id === snap.id && r.trang_thai !== "huy") ?? null : null
    const yc = mine ? ycMap.get(mine.yeu_cau_ky_id) : undefined
    const stale = rows.find((r) => r.loai === kind && r.trang_thai === "da_ky" && r.snapshot_id !== snap?.id) ?? null
    return {
      kind,
      maTaiLieu: cfg.maTaiLieu,
      tenPhieu: cfg.tenPhieu,
      snapshotId: snap?.id ?? null,
      signable: !!snap?.sign_boxes,
      request: mine ? { ...mine, file_hien_tai: yc?.file_hien_tai ?? null, yc_trang_thai: yc?.trang_thai ?? null } : null,
      staleSignedYeuCauId: stale?.yeu_cau_ky_id ?? null,
    }
  })
  return { fullyLocked: locks.fullyLocked, unavailable: !!error, items }
}

/** Sau ký / trả về / huỷ yêu cầu ký modun `product`. No-op với modun khác. */
export async function syncProductReportFromSigning(yeuCauId: string): Promise<void> {
  try {
    const supabase = getSupabaseAdmin()
    const { data: yc } = await supabase.from("yeu_cau_ky").select("id,modun,trang_thai,tra_ve_ly_do").eq("id", yeuCauId).maybeSingle()
    if (!yc || yc.modun !== PRODUCT_SIGN_MODUN) return
    const { data } = await supabase.from(PRODUCT_SIGN_TABLE).select(COLS).eq("yeu_cau_ky_id", yeuCauId).maybeSingle()
    const r = data as ProductSignRow | null
    if (!r || r.trang_thai === "huy") return
    let next: ProductSignStatus = r.trang_thai
    if (yc.trang_thai === "hoan_tat") next = "da_ky"
    else if (yc.trang_thai === "dang_luan_chuyen") next = yc.tra_ve_ly_do ? "tra_ve" : "cho_ky"
    else if (yc.trang_thai === "huy") next = "huy"
    if (next !== r.trang_thai) {
      const { error } = await supabase.from(PRODUCT_SIGN_TABLE).update({ trang_thai: next, cap_nhat_luc: new Date().toISOString() }).eq("id", r.id)
      if (error) console.warn("[product-sign] Không cập nhật được trạng thái ký:", error.message)
    }
    // GĐ5: phiếu hệ thống bên Thực hiện hồ sơ ISO theo trạng thái ký mới.
    await syncGeneratedRecordForProductSnapshot(r.snapshot_id)
  } catch (err) {
    console.error("[product-sign] Lỗi đồng bộ từ ký số:", err)
  }
}

/**
 * Huỷ phê duyệt ca ⇒ bản cứng của ngày hết hiệu lực ⇒ huỷ mọi yêu cầu ký F11/F12 đang luân chuyển của ngày đó
 * (kể cả đã có người ký — dùng `force`, chỉ admin). Yêu cầu đã hoàn tất giữ nguyên (bản đã ký thuộc bản cứng cũ).
 */
export async function cancelProductReportSigningForDay(params: {
  factoryId: string
  ngay: string
  userId: string
  isAdmin: boolean
  lyDo: string
}): Promise<{ cancelled: number; errors: string[] }> {
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from(PRODUCT_SIGN_TABLE)
    .select(COLS)
    .eq("factory_id", params.factoryId)
    .eq("ngay_sx", params.ngay)
    .in("trang_thai", ["cho_ky", "tra_ve"])
  if (error) {
    if (isMissingProductSignTable(error)) return { cancelled: 0, errors: [] }
    throw new Error(error.message)
  }
  let cancelled = 0
  const errors: string[] = []
  for (const r of (data || []) as ProductSignRow[]) {
    try {
      await cancelSigningRequest({
        yeuCauId: r.yeu_cau_ky_id,
        userId: params.userId,
        isAdmin: params.isAdmin,
        force: params.isAdmin,
        lyDo: params.lyDo,
        factoryId: params.factoryId,
      })
      cancelled++
    } catch (err) {
      errors.push(`${r.loai}: ${err instanceof Error ? err.message : String(err)}`)
    }
    await supabase
      .from(PRODUCT_SIGN_TABLE)
      .update({ trang_thai: "huy", huy_ly_do: params.lyDo, cap_nhat_luc: new Date().toISOString() })
      .eq("id", r.id)
  }
  return { cancelled, errors }
}

/** Dòng tóm tắt cho thông báo ký (Telegram / email). */
export async function buildProductReportSummary(snapshotId: string): Promise<string[]> {
  const { data } = await getSupabaseAdmin()
    .from("product_shift_report_snapshots")
    .select("ngay_sx,loai")
    .eq("id", snapshotId)
    .maybeSingle()
  if (!data) return []
  const kind = data.loai === "F12" ? "F12" : "F11"
  const cfg = SYSTEM_REPORTS[loaiTaiLieuOf(kind)]
  const ngay = String(data.ngay_sx).split("-").reverse().join("/")
  return [`${cfg.maTaiLieu} · ${cfg.tenPhieu}`, `Ngày sản xuất: ${ngay}`]
}
