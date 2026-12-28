import type { SupabaseClient } from "@supabase/supabase-js"
import { supabase } from "@/lib/supabase"
import { buildStorageLookupPath } from "@/lib/storage-detail"
import { getLoaiBanhConfig } from "@/lib/product-lot-config"
import { loadGradeConfigWith } from "@/lib/product-grade"

import { normalizeLotStatus } from "@/app/dashboard/product/shared"

export type KienLetter = "A" | "B" | "C" | "D"

export const KIEN_LETTERS: KienLetter[] = ["A", "B", "C", "D"]

/**
 * Đọc QR nhãn kiện (URL ".../product-label?f=&lo=&kien=&csr="). Chỉ lấy phần query, không cần URL tuyệt đối hợp lệ
 * (html5-qrcode có thể trả chuỗi bất kỳ). Không phải nhãn kiện ⇒ null.
 */
export function parseScannedQr(text: string): { lo: string; kien: KienLetter; f?: string; csr?: string } | null {
  const qIndex = text.indexOf("?")
  if (qIndex === -1) return null
  const params = new URLSearchParams(text.substring(qIndex + 1))
  const lo = (params.get("lo") || "").trim()
  if (!lo) return null
  const kienRaw = (params.get("kien") || "A").toUpperCase()
  const kien: KienLetter = (KIEN_LETTERS as string[]).includes(kienRaw) ? (kienRaw as KienLetter) : "A"
  const f = params.get("f") || undefined
  const csr = (params.get("csr") || "").trim() || undefined
  return { lo, kien, f, csr }
}

function normalizeLookupValue(value?: string | null) {
  return (value || "").trim()
}

export function buildProductLabelLookupPath(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  loaiCsr?: string | null,
) {
  const params = new URLSearchParams()
  params.set("f", normalizeLookupValue(factoryId))
  params.set("lo", normalizeLookupValue(maLo))
  params.set("kien", kien)
  const csr = normalizeLookupValue(loaiCsr)
  if (csr) params.set("csr", csr)
  return `/product-label?${params.toString()}`
}

export function buildProductLabelLookupUrl(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  loaiCsr?: string | null,
) {
  const path = buildProductLabelLookupPath(factoryId, maLo, kien, loaiCsr)
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  return origin ? `${origin}${path}` : path
}

// "partial_kien" (2026-07-16): kiện đã có MỘT PHẦN bành (đã bắt đầu sản xuất nhưng chưa đủ
// max_per_kien) — trước đây bị gộp nhầm vào "produced" chỉ vì có >=1 giao dịch >0 (bug đã fix,
// xem resolveProductLabelLookupTarget). Khác "partial" thuần túy (kiện CHƯA có giao dịch nào).
// "exported" (2026-09-02): lô thành phẩm đã chuyển trạng thái "Xuất hàng" hoặc nằm trong đơn xuất hàng.
export type ProductLabelStatus = "predicted" | "produced" | "partial" | "partial_kien" | "exported" | "not_found"

export type ProductLabelLookupResult = {
  status: ProductLabelStatus
  maLo: string
  kien: KienLetter
  loaiCsr: string | null
  loaiBanh: number | null
  boc: string | null
  pallet: string[] | string | null
  nganId: string | null
  nganMa: string | null
  nganTen: string | null
  ngaySx: string | null
  // Giờ sản xuất thực tế (lấy thời điểm gửi kiện từ lot_transactions.created_at)
  gioSx: string | null
  // Ca sản xuất thực tế (A/B/C) của giao dịch ĐÓNG GÓP GẦN NHẤT cho kiện này — có giá trị khi
  // status = "produced" hoặc "partial_kien" hoặc "exported". Với "predicted"/"partial" luôn là null (kiện chưa
  // được nhập liệu thật, UI hiển thị "Chờ nhập liệu" thay vì suy đoán).
  ca: string | null
  realLotId: string | null
  // Kết quả chấm hạng KN mới nhất của lô thật (vd "CSR10", "CSR10RH") — null nếu lô chưa có
  // lô thật hoặc chưa có phiếu KN nào (UI hiển thị "Đang chờ kiểm nghiệm").
  datHang: string | null
  // Tổng số bành đã ghi nhận cho ĐÚNG kiện này (SUM toàn bộ lot_transactions, không phải chỉ 1
  // giao dịch) và số bành tối đa cho phép của kiện — chỉ có giá trị khi status = "produced" hoặc
  // "partial_kien" hoặc "exported". Dùng để hiển thị "Đã sản xuất N bành" và tính số còn thiếu ở UI.
  existingBanh: number
  maxPerKien: number | null
  eudrOrderCode: string | null
  eudrOrderUrl: string | null
}

const KIEN_LOWER: Record<KienLetter, string> = { A: "a", B: "b", C: "c", D: "d" }

// Lấy dat_hang của phiếu KN mới nhất cho 1 lô thật — dedupe theo lan lớn nhất rồi created_at
// mới nhất, mirror đúng logic getRotHangLotCount() trong module-tasks.ts.
async function fetchLatestDatHang(lotId: string, client: SupabaseClient): Promise<string | null> {
  const { data } = await client
    .from("qc_results")
    .select("lan, created_at, dat_hang")
    .eq("lot_id", lotId)
  const rows = (data || []) as { lan: number | null; created_at: string; dat_hang: string | null }[]
  if (rows.length === 0) return null
  let latest = rows[0]
  for (const r of rows) {
    const rLan = r.lan || 1
    const latestLan = latest.lan || 1
    if (rLan > latestLan || (rLan === latestLan && new Date(r.created_at || 0) > new Date(latest.created_at || 0))) {
      latest = r
    }
  }
  return latest.dat_hang || null
}

export async function resolveProductLabelLookupTarget(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  client: SupabaseClient = supabase,
  loaiCsr?: string | null,
): Promise<ProductLabelLookupResult> {
  const normalizedFactoryId = normalizeLookupValue(factoryId)
  const normalizedMaLo = normalizeLookupValue(maLo)
  const normalizedCsr = normalizeLookupValue(loaiCsr)
  const kienKey = KIEN_LOWER[kien]
  // Quy cách chủng loại / loại bành của nhà máy (lỗi / chưa cấu hình ⇒ quy tắc cũ).
  const grade = normalizedFactoryId ? await loadGradeConfigWith(client, normalizedFactoryId) : null

  if (!normalizedFactoryId || !normalizedMaLo) {
    return {
      status: "not_found",
      maLo: normalizedMaLo,
      kien,
      loaiCsr: null,
      loaiBanh: null,
      boc: null,
      pallet: null,
      nganId: null,
      nganMa: null,
      nganTen: null,
      ngaySx: null,
      gioSx: null,
      ca: null,
      realLotId: null,
      datHang: null,
      existingBanh: 0,
      maxPerKien: null,
      eudrOrderCode: null,
      eudrOrderUrl: null,
    }
  }

  // Khi QR cũ không mang &csr= nhưng cùng ma_lo có ở nhiều chủng loại (vd CSR10 đã xong + CSRCV60 đang dự kiến):
  // ưu tiên chủng loại còn hoạt động (dự đoán chưa hoàn thành hoặc lô dở dang).
  let effectiveCsr = normalizedCsr
  if (!effectiveCsr) {
    const [{ data: candidateLots }, { data: candidatePreds }] = await Promise.all([
      client
        .from("lots")
        .select("loai_csr,trang_thai,created_at")
        .eq("factory_id", normalizedFactoryId)
        .eq("ma_lo", normalizedMaLo)
        .order("created_at", { ascending: false }),
      client
        .from("lot_prediction_lots")
        .select("loai_csr,created_at")
        .eq("factory_id", normalizedFactoryId)
        .eq("ma_lo", normalizedMaLo)
        .neq("trang_thai", "Hủy")
        .order("created_at", { ascending: false }),
    ])
    const lotStatusByCsr = new Map<string, string>()
    for (const r of candidateLots || []) {
      const k = String(r.loai_csr || "").trim().toUpperCase()
      if (k && !lotStatusByCsr.has(k)) lotStatusByCsr.set(k, normalizeLotStatus(r.trang_thai))
    }
    const distinctCsrs = new Set<string>()
    for (const r of candidatePreds || []) {
      const k = String(r.loai_csr || "").trim().toUpperCase()
      if (k) distinctCsrs.add(k)
    }
    for (const r of candidateLots || []) {
      const k = String(r.loai_csr || "").trim().toUpperCase()
      if (k) distinctCsrs.add(k)
    }
    if (distinctCsrs.size > 1) {
      const activePred = (candidatePreds || []).find((p) => {
        const k = String(p.loai_csr || "").trim().toUpperCase()
        const st = lotStatusByCsr.get(k)
        return !st || st === "Dở dang"
      })
      if (activePred?.loai_csr) {
        effectiveCsr = String(activePred.loai_csr).trim()
      } else {
        const incompleteLot = (candidateLots || []).find(
          (l) => normalizeLotStatus(l.trang_thai) === "Dở dang" && l.loai_csr,
        )
        if (incompleteLot?.loai_csr) effectiveCsr = String(incompleteLot.loai_csr).trim()
      }
    }
  }

  // Case 1 — lô thật (ưu tiên cao nhất, áp dụng cho mọi lô bất kể có qua dự đoán hay không)
  let lotQuery = client
    .from("lots")
    .select("id,ma_lo,loai_csr,loai_banh,boc,pallet,trang_thai,ngan_id,created_at")
    .eq("factory_id", normalizedFactoryId)
    .eq("ma_lo", normalizedMaLo)
  if (effectiveCsr) lotQuery = lotQuery.eq("loai_csr", effectiveCsr)
  const { data: lot } = await lotQuery.order("created_at", { ascending: false }).limit(1).maybeSingle()

  if (lot) {
    let plannedQuery = client
      .from("lot_prediction_lots")
      .select("kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id")
      .eq("factory_id", normalizedFactoryId)
      .eq("ma_lo", normalizedMaLo)
      .neq("trang_thai", "Hủy")
    if (lot.loai_csr) plannedQuery = plannedQuery.eq("loai_csr", lot.loai_csr)

    const [{ data: txRows }, { data: exportOrders }, { data: plannedRow }] = await Promise.all([
      client
        .from("lot_transactions")
        .select("id,ngan_id,ngay_nhap,ca,kien_a,kien_b,kien_c,kien_d,boc,pallet,created_at")
        .eq("lot_id", lot.id)
        .order("ngay_nhap", { ascending: false })
        .order("created_at", { ascending: false }),
      client
        .from("export_orders")
        .select("id,ma_don,public_token,assignments")
        .eq("factory_id", normalizedFactoryId)
        .order("created_at", { ascending: false })
        .limit(100),
      // Ngăn KẾ HOẠCH của đúng kiện này — kiện chưa có bành thật phải hiện ngăn kế hoạch (kể cả
      // ngăn vừa được "Đổi ngăn"), không phải lots.ngan_id (= ngăn của kiện khác gửi gần nhất).
      plannedQuery.limit(1).maybeSingle(),
    ])
    const plannedNganId = plannedRow
      ? (((plannedRow as Record<string, unknown>)[`kien_${kienKey}_ngan_id`] as string | null) ?? null)
      : null

    const kienField = `kien_${kienKey}`
    const rows = (txRows || []) as Array<{
      id: string
      ngan_id: string
      ngay_nhap: string
      ca: string | null
      boc: string | null
      pallet: string[] | string | null
      created_at?: string | null
    }>

    const existingBanh = rows.reduce(
      (sum, row) => sum + Number((row as unknown as Record<string, unknown>)[kienField] || 0),
      0,
    )
    const lastKienTx = rows.find(
      (row) => Number((row as unknown as Record<string, unknown>)[kienField] || 0) > 0,
    )

    const config = lot.loai_csr ? getLoaiBanhConfig(lot.loai_csr, Number(lot.loai_banh) || undefined, grade) : null
    const maxPerKien = config?.max_per_kien ?? 36

    const datHang = await fetchLatestDatHang(lot.id, client)

    // Tra cứu đơn xuất hàng liên quan (ưu tiên khớp lot_id khi có để không dính nhầm lô cùng ma_lo khác chủng loại)
    const matchedOrder = (exportOrders || []).find((ord) => {
      const assigns = (ord.assignments || []) as Array<{ lot_id?: string; ma_lo?: string }>
      return assigns.some((a) => (a.lot_id ? a.lot_id === lot.id : a.ma_lo === normalizedMaLo))
    })

    let eudrOrderCode: string | null = null
    let eudrOrderUrl: string | null = null
    if (matchedOrder) {
      eudrOrderCode = matchedOrder.ma_don
      if (matchedOrder.public_token) {
        eudrOrderUrl = `/eudr-order?token=${encodeURIComponent(matchedOrder.public_token)}`
      } else {
        eudrOrderUrl = `/dashboard/eudr/lookup?order=${encodeURIComponent(matchedOrder.ma_don)}`
      }
    }

    const isLotExported = normalizeLotStatus(lot.trang_thai) === "Xuất hàng" || Boolean(matchedOrder)

    // Kiện đã có bành thật → ngăn thật (1 kiện chỉ 1 ngăn); chưa có → ngăn kế hoạch → ngăn lô.
    const finalNganId = lastKienTx?.ngan_id || plannedNganId || lot.ngan_id || null
    let nganMa: string | null = null
    let nganTen: string | null = null
    if (finalNganId) {
      const { data: ngan } = await client
        .from("ngans")
        .select("id,ma_ngan,ten_ngan")
        .eq("id", finalNganId)
        .maybeSingle()
      nganMa = ngan?.ma_ngan || null
      nganTen = ngan?.ten_ngan || null
    }

    const resolvedPallet = lastKienTx?.pallet || lot.pallet || null
    const resolvedGioSx = lastKienTx?.created_at || (lot as { created_at?: string | null }).created_at || null

    if (isLotExported) {
      return {
        status: "exported",
        maLo: normalizedMaLo,
        kien,
        loaiCsr: lot.loai_csr,
        loaiBanh: lot.loai_banh,
        boc: lastKienTx?.boc || lot.boc || null,
        pallet: resolvedPallet,
        nganId: finalNganId,
        nganMa,
        nganTen,
        ngaySx: lastKienTx?.ngay_nhap || null,
        gioSx: resolvedGioSx,
        ca: lastKienTx?.ca || null,
        realLotId: lot.id,
        datHang,
        existingBanh,
        maxPerKien: config?.max_per_kien ?? null,
        eudrOrderCode,
        eudrOrderUrl,
      }
    }

    if (lastKienTx && existingBanh >= maxPerKien) {
      return {
        status: "produced",
        maLo: normalizedMaLo,
        kien,
        loaiCsr: lot.loai_csr,
        loaiBanh: lot.loai_banh,
        boc: lastKienTx.boc || lot.boc || null,
        pallet: resolvedPallet,
        nganId: finalNganId,
        nganMa,
        nganTen,
        ngaySx: lastKienTx.ngay_nhap,
        gioSx: resolvedGioSx,
        ca: lastKienTx.ca || null,
        realLotId: lot.id,
        datHang,
        existingBanh,
        maxPerKien: config?.max_per_kien ?? null,
        eudrOrderCode,
        eudrOrderUrl,
      }
    }

    if (lastKienTx && existingBanh > 0) {
      return {
        status: "partial_kien",
        maLo: normalizedMaLo,
        kien,
        loaiCsr: lot.loai_csr,
        loaiBanh: lot.loai_banh,
        boc: lastKienTx.boc || lot.boc || null,
        pallet: resolvedPallet,
        nganId: finalNganId,
        nganMa,
        nganTen,
        ngaySx: lastKienTx.ngay_nhap,
        gioSx: resolvedGioSx,
        ca: lastKienTx.ca || null,
        realLotId: lot.id,
        datHang,
        existingBanh,
        maxPerKien: config?.max_per_kien ?? null,
        eudrOrderCode,
        eudrOrderUrl,
      }
    }

    return {
      status: "partial",
      maLo: normalizedMaLo,
      kien,
      loaiCsr: lot.loai_csr,
      loaiBanh: lot.loai_banh,
      boc: lot.boc,
      pallet: resolvedPallet,
      nganId: finalNganId,
      nganMa,
      nganTen,
      ngaySx: null,
      gioSx: null,
      ca: null,
      realLotId: lot.id,
      datHang,
      existingBanh: 0,
      maxPerKien: config?.max_per_kien ?? null,
      eudrOrderCode,
      eudrOrderUrl,
    }
  }

  // Case 2 — chưa có lô thật, fallback dự đoán
  let predQuery = client
    .from("lot_prediction_lots")
    .select("ma_lo,loai_csr,loai_banh,boc,kien_a_ngan_id,kien_b_ngan_id,kien_c_ngan_id,kien_d_ngan_id")
    .eq("factory_id", normalizedFactoryId)
    .eq("ma_lo", normalizedMaLo)
    .neq("trang_thai", "Hủy")
  if (effectiveCsr) predQuery = predQuery.eq("loai_csr", effectiveCsr)
  const { data: predicted } = await predQuery.order("created_at", { ascending: false }).limit(1).maybeSingle()

  if (predicted) {
    const nganIdField = `kien_${kienKey}_ngan_id`
    const nganId = (predicted as Record<string, unknown>)[nganIdField] as string | null
    let nganMa: string | null = null
    let nganTen: string | null = null
    if (nganId) {
      const { data: ngan } = await client
        .from("ngans")
        .select("ma_ngan,ten_ngan")
        .eq("id", nganId)
        .maybeSingle()
      nganMa = ngan?.ma_ngan || null
      nganTen = ngan?.ten_ngan || null
    }
    const config = predicted.loai_csr
      ? getLoaiBanhConfig(predicted.loai_csr, Number(predicted.loai_banh) || undefined, grade)
      : null
    return {
      status: "predicted",
      maLo: normalizedMaLo,
      kien,
      loaiCsr: predicted.loai_csr,
      loaiBanh: predicted.loai_banh,
      boc: predicted.boc,
      pallet: null,
      nganId,
      nganMa,
      nganTen,
      ngaySx: null,
      gioSx: null,
      ca: null,
      realLotId: null,
      datHang: null,
      existingBanh: 0,
      maxPerKien: config?.max_per_kien ?? null,
      eudrOrderCode: null,
      eudrOrderUrl: null,
    }
  }

  return {
    status: "not_found",
    maLo: normalizedMaLo,
    kien,
    loaiCsr: null,
    loaiBanh: null,
    boc: null,
    pallet: null,
    nganId: null,
    nganMa: null,
    nganTen: null,
    ngaySx: null,
    gioSx: null,
    ca: null,
    realLotId: null,
    datHang: null,
    existingBanh: 0,
    maxPerKien: null,
    eudrOrderCode: null,
    eudrOrderUrl: null,
  }
}

export function buildNganLookupPath(nganId?: string | null, nganMa?: string | null) {
  return buildStorageLookupPath(nganId, nganMa)
}

// Dùng cho trang công khai `/product-label` (`ProductLabelClient`) — khách quét QR nhãn kiện
// chưa đăng nhập không còn đọc thẳng `lots`/`qc_results`/`ngans`/`lot_transactions`/
// `lot_prediction_lots` bằng anon key được nữa sau khi khóa RLS SELECT (2026-08-08). Gọi qua
// route service-role `/api/product-label/lookup` thay vì `resolveProductLabelLookupTarget()`
// trực tiếp.
export async function fetchProductLabelLookupPublic(
  factoryId: string,
  maLo: string,
  kien: KienLetter,
  loaiCsr?: string | null,
): Promise<ProductLabelLookupResult> {
  const search = new URLSearchParams({ f: factoryId, lo: maLo, kien })
  const csr = normalizeLookupValue(loaiCsr)
  if (csr) search.set("csr", csr)
  const res = await fetch(`/api/product-label/lookup?${search.toString()}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(json?.error || "Không tải được thông tin lô/kiện.")
  }
  return json as ProductLabelLookupResult
}
