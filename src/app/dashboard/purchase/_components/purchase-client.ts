// Helper phía trình duyệt cho module Đề nghị mua vật tư.
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import type { PurchaseLineAllocation } from "./allocation-client"
import { buildPurchasePdfForSigning } from "@/lib/purchase-pdf"
import { jsPdfBoxToPt } from "@/lib/signing/coords"
import type { SigningFieldInput } from "@/lib/signing/requests"
import {
  PURCHASE_SIGN_ORDER,
  formatSoPhieuFull, fundingNoteText,
  type PurchaseAdjustmentSummary, type PurchaseApprover, type PurchaseInsightSnapshot, type PurchaseEffectiveLine, type PurchaseLineRow,
  type PurchaseReceiptRow, type PurchaseRequestRow, type PurchaseServiceCompletionRow, type PurchaseSigner, type PurchaseSignRole, type PurchaseMaintenanceSource,
  type PurchaseRequestKind, type PurchaseFundingNote,
} from "@/lib/purchase/types"

export type ApproversResponse = {
  giamDoc: PurchaseApprover[]
  keToan: PurchaseApprover[]
  giamDocFallback: boolean
  keToanFallback: boolean
  defaultGiamDocId: string | null
  defaultKeToanId: string | null
  myChucVu: string | null
}

export type PurchaseDetail = {
  request: PurchaseRequestRow & { created_by: string | null; huy_boi: string | null }
  lines: PurchaseLineRow[]
  signers: PurchaseSigner[]
  logs: { hanh_dong: string; noi_dung: string | null; user_id: string | null; created_at: string }[]
  names: Record<string, string>
  fileHienTai: string | null
  traVeLyDo: string | null
  effectiveLines: PurchaseEffectiveLine[]
  receipts: PurchaseReceiptRow[]
  /** Bước 3: các lần xác nhận hoàn thành dịch vụ gia công (không qua kho). */
  serviceCompletions?: PurchaseServiceCompletionRow[]
  /** Id vật tư là dịch vụ (la_dich_vu) trong phiếu. */
  serviceItemIds?: string[]
  /** Loại phiếu suy từ dòng (vật tư / gia công / hỗn hợp). */
  requestKind?: PurchaseRequestKind
  adjustments: PurchaseAdjustmentSummary[]
  pendingAdjustmentId: string | null
  parent: { id: string; so: number; nam: number } | null
  /** GĐ2g: phiếu lập từ biên bản bảo trì. */
  maintenanceSource: PurchaseMaintenanceSource | null
  /** 20261243 — phiếu NMCB lập từ biên bản: phần phòng ban khác chi trả (ghi chú dưới bảng). */
  fundingNotes?: PurchaseFundingNote[]
  /** GĐ3: id biên bản → mã biên bản của các dòng gắn biên bản. */
  lineRecords?: Record<string, string | null>
  /** Phân bổ dòng (lập riêng) cho biên bản bảo trì. */
  allocations?: PurchaseLineAllocation[]

  perms: {
    /** Gắn dòng lập riêng cho biên bản bảo trì (người đề nghị / admin, phiếu đã duyệt trở đi). */
    canAllocate?: boolean
    canEdit: boolean; canSubmit: boolean; canCancel: boolean; isAdmin: boolean
    /** Người NGOÀI nhóm phụ trách biên bản, có purchase.create, chưa là người đề nghị: Lưu = nhận xử lý. */
    canTakeOver?: boolean
    /** Nhóm phụ trách biên bản gửi ký phiếu người khác đứng tên ⇒ qua panel, người gửi thành người đề nghị. */
    claimOnSubmit?: boolean
    /** Người xem là người tạo / NV phụ trách của biên bản liên kết. */
    isRecordTeam?: boolean
    /** Người xem đứng tên người đề nghị nhưng không có purchase.create → chờ người có quyền nhận xử lý. */
    needsBuyer?: boolean
    canReceive: boolean; canAdjust: boolean; canClose: boolean; canEditImages: boolean
    canCompleteService?: boolean
    canEditActualPrice?: boolean
    /** 20261243 — phiếu phòng ban chi trả (không ký, không PDF): Hoàn tất / Mở lại. */
    isDeptFunded?: boolean
    canComplete?: boolean
    canReopen?: boolean
  }
}

export type ReceivePayload = {
  warehouseId: string
  ngay: string
  nhaCungCap: string
  ghiChu: string
  imageUrls: string[]
  lines: { lineId: string; itemId?: string | null; effectiveLineId?: string | null; soLuong: number; donGia: number; lotNo: string | null; expiryDate: string | null; ghiChu: string | null }[]
}

export async function receivePurchase(requestId: string, payload: ReceivePayload) {
  return readJson<{ documentId: string; documentCode: string; status: string }>(await authFetch(`/api/purchase/requests/${requestId}/receive`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }))
}

export type CompleteServicePayload = {
  ngay: string
  nhaCungCap: string
  ghiChu: string
  imageUrls: string[]
  lines: { lineId: string; itemId?: string | null; effectiveLineId?: string | null; soLuong: number; donGia: number; ghiChu: string | null }[]
}

export async function completeService(requestId: string, payload: CompleteServicePayload) {
  return readJson<{ count: number; total: number; status: string }>(await authFetch(`/api/purchase/requests/${requestId}/complete-service`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }))
}

export type AdjustPayload = {
  lyDo: string
  lines: { parentLineId: string; itemId: string; soLuong: number; donGia: number; ghiChu: string | null; lyDoLechGia?: string | null }[]
}

export async function createAdjustment(requestId: string, payload: AdjustPayload): Promise<string> {
  const json = await readJson<{ id: string }>(await authFetch(`/api/purchase/requests/${requestId}/adjust`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }))
  return json.id
}

/** GĐ4 A5 — sửa giá thực tế 1 dòng nhập kho / 1 lần xác nhận gia công (lệch ≤ 10% giá duyệt). */
export async function updateActualPrice(requestId: string, payload: { kind: "receipt" | "service"; targetId: string; donGia: number; lyDo: string }) {
  return readJson<{ ok: boolean }>(await authFetch(`/api/purchase/requests/${requestId}/actual-price`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }))
}

/** GĐ4 A5 — huỷ 1 lần "Xác nhận hoàn thành" dịch vụ gia công. */
export async function cancelServiceCompletion(requestId: string, completionId: string, lyDo: string) {
  return readJson<{ ok: boolean }>(await authFetch(`/api/purchase/requests/${requestId}/service-completions/${completionId}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lyDo }),
  }))
}

export async function closePurchase(requestId: string, lyDo: string) {
  return readJson<{ ok: boolean }>(await authFetch(`/api/purchase/requests/${requestId}/close`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lyDo }),
  }))
}

/** Chỉ đổi Giám đốc / Kế toán (panel "Gửi ký duyệt"); phiếu từ biên bản: đồng thời nhận xử lý. */
export async function savePurchaseApprovers(requestId: string, giamDocUserId: string, keToanUserId: string) {
  return readJson<{ ok: boolean; takeOver: boolean }>(await authFetch(`/api/purchase/requests/${requestId}/approvers`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ giamDocUserId, keToanUserId }),
  }))
}

export async function readJson<T>(res: Response): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error || `Lỗi ${res.status}`)
  return json
}

export async function fetchApprovers(): Promise<ApproversResponse> {
  return readJson<ApproversResponse>(await authFetch("/api/purchase/approvers"))
}

export async function fetchPurchaseDetail(id: string): Promise<PurchaseDetail> {
  return readJson<PurchaseDetail>(await authFetch(`/api/purchase/requests/${id}`))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/**
 * Dựng PDF A5 theo dữ liệu đã lưu trên server (không dùng state form) rồi gửi ký.
 * Trả về yeuCauId để điều hướng sang màn ký.
 */
export async function submitPurchaseForSigning(requestId: string, factoryId: string): Promise<string> {
  const [detail, approvers, { data: factory }] = await Promise.all([
    fetchPurchaseDetail(requestId),
    fetchApprovers(),
    supabase.from("factories").select("name").eq("id", factoryId).maybeSingle(),
  ])
  const req = detail.request
  if (!req.giam_doc_user_id || !req.ke_toan_user_id) throw new Error("Chưa chọn Giám đốc hoặc Kế toán")

  // Chụp số liệu bằng chứng (tồn kho, tiêu hao, lần mua trước) ở server NGAY trước khi dựng PDF —
  // cùng bản chụp được lưu vào DB và in lên phiếu, người duyệt thấy đúng số lúc gửi ký.
  const { snapshots } = await readJson<{ snapshots: Record<string, PurchaseInsightSnapshot> }>(
    await authFetch(`/api/purchase/requests/${requestId}/insight-snapshot`, { method: "POST" }),
  )

  const pdf = await buildPurchasePdfForSigning(
    buildPurchasePdfInput(detail, approvers, (factory?.name as string) || "", (lineId) => snapshots[lineId] ?? null, requestId),
  )

  const fieldsByRole = {} as Record<PurchaseSignRole, SigningFieldInput[]>
  for (const role of Object.keys(PURCHASE_SIGN_ORDER) as PurchaseSignRole[]) {
    const b = pdf.boxesByRole[role]
    const nhan = PURCHASE_SIGN_ORDER[role].label
    fieldsByRole[role] = [
      { page: b.page, ...jsPdfBoxToPt(pdf.pageHeightMm, b.chuKyBox), loai: "chu_ky", nhan },
      { page: b.page, ...jsPdfBoxToPt(pdf.pageHeightMm, b.tenBox), loai: "ten", nhan },
    ]
  }

  const res = await authFetch(`/api/purchase/requests/${requestId}/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileBase64: bytesToBase64(pdf.bytes), fieldsByRole }),
  })
  const json = await readJson<{ yeuCauId: string }>(res)
  return json.yeuCauId
}

/**
 * Bản CHƯA ký để xem nhúng ở trang chi tiết (rule 29 mục G) — cùng bố cục phiếu sẽ gửi ký, dùng
 * bản chụp bằng chứng đã lưu (nếu có); KHÔNG gọi insight-snapshot (route đó ghi DB).
 */
export async function buildPurchaseDraftPdfBytes(detail: PurchaseDetail, factoryId: string): Promise<Uint8Array> {
  const [approvers, { data: factory }] = await Promise.all([
    fetchApprovers(),
    supabase.from("factories").select("name").eq("id", factoryId).maybeSingle(),
  ])
  const byId = new Map(detail.lines.map((l) => [l.id, l.insight_snapshot ?? null]))
  const pdf = await buildPurchasePdfForSigning(
    buildPurchasePdfInput(detail, approvers, (factory?.name as string) || "", (lineId) => byId.get(lineId) ?? null, detail.request.id),
  )
  return pdf.bytes
}

function buildPurchasePdfInput(
  detail: PurchaseDetail,
  approvers: ApproversResponse,
  factoryName: string,
  insightOf: (lineId: string) => PurchaseInsightSnapshot | null,
  requestId: string,
): Parameters<typeof buildPurchasePdfForSigning>[0] {
  const req = detail.request
  const chucVuOf = (list: PurchaseApprover[], id: string | null) => (id ? list.find((a) => a.id === id)?.chuc_vu || null : null)
  return {
    factoryName: factoryName || "Nhà máy chế biến",
    soPhieu: req.so,
    ngay: req.ngay,
    loaiTien: req.loai_tien,
    nguoiDeNghiTen: req.nguoi_de_nghi_ten || detail.names[req.nguoi_de_nghi_id] || "",
    nguoiDeNghiChucVu: approvers.myChucVu,
    boPhan: req.bo_phan ?? null,
    giamDocChucVu: chucVuOf(approvers.giamDoc, req.giam_doc_user_id),
    keToanChucVu: chucVuOf(approvers.keToan, req.ke_toan_user_id),
    ghiChu: req.loai === "dieu_chinh" ? null : req.ghi_chu,
    fundingNotes: req.loai === "dieu_chinh" ? [] : (detail.fundingNotes || []).map(fundingNoteText),
    adjustment: req.loai === "dieu_chinh"
      ? {
          parentSoPhieu: detail.parent ? formatSoPhieuFull(detail.parent.so, detail.parent.nam) : "—",
          lyDo: req.ly_do_dieu_chinh || "",
        }
      : null,
    lines: (() => {
      const splitTotals = new Map<string, number>()
      if (req.loai === "dieu_chinh") {
        for (const l of detail.lines) {
          if (l.parent_line_id) splitTotals.set(l.parent_line_id, (splitTotals.get(l.parent_line_id) || 0) + 1)
        }
      }
      const splitCursor = new Map<string, number>()
      return detail.lines.map((l) => {
        const total = l.parent_line_id ? splitTotals.get(l.parent_line_id) || 0 : 0
        let splitInfo: { index: number; total: number } | null = null
        if (req.loai === "dieu_chinh" && l.parent_line_id && total > 1) {
          const nextIdx = (splitCursor.get(l.parent_line_id) || 0) + 1
          splitCursor.set(l.parent_line_id, nextIdx)
          splitInfo = { index: nextIdx, total }
        }
        return {
          truoc: req.loai === "dieu_chinh"
            ? { item_code: l.truoc_item_code ?? null, item_name: l.truoc_item_name ?? null, so_luong: l.truoc_so_luong ?? null, don_gia: l.truoc_don_gia ?? null }
            : null,
          splitInfo,
          // PDF dựng mới (nháp / gửi ký lại) in mã HIỆN HÀNH; PDF đã ký giữ nguyên bản cũ.
          item_code: l.current_item_code ?? l.item_code,
          item_name: l.item_name,
          unit: l.unit,
          so_luong: Number(l.so_luong),
          don_gia: Number(l.don_gia),
          thanh_tien: Number(l.thanh_tien),
          muc_dich: l.muc_dich,
          ghi_chu: l.ghi_chu,
          la_vat_tu_moi: l.la_vat_tu_moi,
          la_dich_vu: !!l.item_id && (detail.serviceItemIds || []).includes(l.item_id),
          lech_gia_pct: l.lech_gia_pct,
          ly_do_lech_gia: l.ly_do_lech_gia,
          mua_tai: l.mua_tai ?? null,
          ngay_co_hang: l.ngay_co_hang ?? null,
          ngay_can_hang: l.ngay_can_hang ?? null,
          insight: insightOf(l.id),
        }
      })
    })(),
    qrUrl: `${window.location.origin}/dashboard/purchase/${requestId}`,
  }
}

export async function updateLineImages(requestId: string, lineId: string, imageUrls: string[]) {
  return readJson<{ ok: boolean; imageUrls: string[] }>(await authFetch(`/api/purchase/requests/${requestId}/line-images`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lineId, imageUrls }),
  }))
}
