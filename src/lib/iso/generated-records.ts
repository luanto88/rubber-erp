// GĐ5 (2026-12-07) — Sổ "phiếu hệ thống" hiện trong Thực hiện hồ sơ ISO. CHỈ máy chủ (service role).
// Gọi khi lưu bản cứng (Thành phẩm F09/F11/F12, Chấm công F01/F02) và khi trạng thái ký F11/F12 đổi.
// Mọi lỗi chỉ log — KHÔNG được làm hỏng việc lưu bản cứng hay lượt ký. Bảng chưa có (chưa chạy migration 20261248) ⇒ bỏ qua.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { dryerSheetLine } from "@/lib/dryer/sheet-doc"
import {
  GENERATED_RECORD_TABLE,
  generatedDefaultTitle,
  generatedDocCode,
  phongBanOfCode,
  type GeneratedRecordLoai,
  type GeneratedRecordModun,
  type GeneratedRecordStatus,
} from "@/lib/iso/generated-record-types"

const PRODUCT_SNAPSHOT_TABLE = "product_shift_report_snapshots"

function isMissingTable(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42P01" || err.code === "PGRST205" || /iso_generated_records/.test(err.message || ""))
}

/** Biểu mẫu ĐANG HIỆU LỰC trong kho ISO theo mã (mã hiện hành, kể cả mã mới sau soát xét đổi mã). */
export async function resolveIsoTemplate(
  factoryId: string,
  maTaiLieu: string,
): Promise<{ id: string; ten_tai_lieu: string | null } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("iso_documents")
    .select("id, ten_tai_lieu, ma_tai_lieu, ma_tai_lieu_moi")
    .eq("factory_id", factoryId)
    .eq("trang_thai", "co_hieu_luc")
    .or(`ma_tai_lieu.eq.${maTaiLieu},ma_tai_lieu_moi.eq.${maTaiLieu}`)
    .order("ngay_hieu_luc", { ascending: false, nullsFirst: false })
    .limit(1)
  if (error) return null
  const row = (data || [])[0] as { id: string; ten_tai_lieu: string | null } | undefined
  return row ? { id: row.id, ten_tai_lieu: row.ten_tai_lieu } : null
}

export type RegisterGeneratedRecordInput = {
  factoryId: string
  modun: GeneratedRecordModun
  loai: GeneratedRecordLoai
  ngay: string
  dayChuyen?: string | null
  nguonTable: string
  nguonId: string
  bucket: string
  path: string
  fileName?: string | null
  sha256?: string | null
  verifyToken?: string | null
  nguoiLapId?: string | null
  trangThai: GeneratedRecordStatus
  pheDuyetTen?: string | null
  pheDuyetLuc?: string | null
}

/**
 * Ghi (upsert theo nguồn) 1 phiếu hệ thống. Bản ghi cũ cùng (nhà máy, module, loại, ngày, dây chuyền) chuyển "Hết hiệu lực"
 * (admin hủy phê duyệt ca / mở lại phiếu rồi duyệt lại ⇒ bản cứng mới thay bản cũ).
 */
export async function registerGeneratedRecord(input: RegisterGeneratedRecordInput): Promise<void> {
  try {
    const sb = getSupabaseAdmin()
    const ma = generatedDocCode(input.loai)
    const tpl = await resolveIsoTemplate(input.factoryId, ma)
    const now = new Date().toISOString()

    let expire = sb
      .from(GENERATED_RECORD_TABLE)
      .update({ trang_thai: "het_hieu_luc", updated_at: now })
      .eq("factory_id", input.factoryId)
      .eq("modun", input.modun)
      .eq("loai", input.loai)
      .eq("ngay", input.ngay)
      .neq("nguon_id", input.nguonId)
      .neq("trang_thai", "het_hieu_luc")
    expire = input.dayChuyen ? expire.eq("day_chuyen", input.dayChuyen) : expire.is("day_chuyen", null)
    const { error: expErr } = await expire
    if (expErr) {
      if (isMissingTable(expErr)) return
      console.warn("[iso-generated] Không đánh dấu hết hiệu lực bản cũ:", expErr.message)
    }

    const payload = {
      factory_id: input.factoryId,
      ma_tai_lieu: ma,
      iso_document_id: tpl?.id ?? null,
      phong_ban: phongBanOfCode(ma),
      tieu_de: generatedDefaultTitle(input.loai, input.ngay, input.dayChuyen),
      modun: input.modun,
      loai: input.loai,
      ngay: input.ngay,
      day_chuyen: input.dayChuyen ?? null,
      nguon_table: input.nguonTable,
      nguon_id: input.nguonId,
      storage_bucket: input.bucket,
      storage_path: input.path,
      file_name: input.fileName ?? null,
      sha256: input.sha256 ?? null,
      verify_token: input.verifyToken ?? null,
      trang_thai: input.trangThai,
      nguoi_lap_id: input.nguoiLapId ?? null,
      nguoi_ky_ids: input.nguoiLapId ? [input.nguoiLapId] : [],
      nguoi_phe_duyet_ten: input.pheDuyetTen ?? null,
      phe_duyet_luc: input.pheDuyetLuc ?? null,
      updated_at: now,
    }
    const { error } = await sb.from(GENERATED_RECORD_TABLE).upsert(payload, { onConflict: "nguon_table,nguon_id" })
    if (error && !isMissingTable(error)) console.warn("[iso-generated] Không ghi được phiếu hệ thống:", error.message)
  } catch (err) {
    console.error("[iso-generated] Lỗi ghi phiếu hệ thống:", err)
  }
}

/**
 * Đồng bộ trạng thái ký của phiếu hệ thống F11 / F12 theo bảng nối product_report_sign_requests (yêu cầu gần nhất còn hiệu
 * lực của bản cứng). Gọi sau gửi ký / ký / trả về / huỷ.
 */
export async function syncGeneratedRecordForProductSnapshot(snapshotId: string): Promise<void> {
  try {
    const sb = getSupabaseAdmin()
    const { data: rec, error: recErr } = await sb
      .from(GENERATED_RECORD_TABLE)
      .select("id, trang_thai, nguoi_lap_id")
      .eq("nguon_table", PRODUCT_SNAPSHOT_TABLE)
      .eq("nguon_id", snapshotId)
      .maybeSingle()
    if (recErr || !rec) return
    if (rec.trang_thai === "het_hieu_luc") return

    const { data: reqs } = await sb
      .from("product_report_sign_requests")
      .select("yeu_cau_ky_id, trang_thai, nguoi_lap_id, giam_doc_id, gui_ky_luc")
      .eq("snapshot_id", snapshotId)
      .neq("trang_thai", "huy")
      .order("gui_ky_luc", { ascending: false })
      .limit(1)
    const req = (reqs || [])[0] as
      | { yeu_cau_ky_id: string; trang_thai: string; nguoi_lap_id: string | null; giam_doc_id: string | null }
      | undefined

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (!req) {
      Object.assign(patch, { trang_thai: "chua_gui_ky", yeu_cau_ky_id: null, nguoi_phe_duyet_ten: null, phe_duyet_luc: null })
      patch.nguoi_ky_ids = rec.nguoi_lap_id ? [rec.nguoi_lap_id] : []
    } else {
      const status: GeneratedRecordStatus =
        req.trang_thai === "da_ky" ? "da_phe_duyet" : req.trang_thai === "tra_ve" ? "tra_ve" : "cho_ky"
      const ids = [rec.nguoi_lap_id, req.nguoi_lap_id, req.giam_doc_id].filter((v): v is string => !!v)
      patch.trang_thai = status
      patch.yeu_cau_ky_id = req.yeu_cau_ky_id
      patch.nguoi_ky_ids = [...new Set(ids)]
      if (status === "da_phe_duyet") {
        const { data: kys } = await sb
          .from("nguoi_ky")
          .select("user_id, ky_luc, thu_tu")
          .eq("yeu_cau_id", req.yeu_cau_ky_id)
          .order("thu_tu", { ascending: false })
          .limit(1)
        const last = (kys || [])[0] as { user_id: string; ky_luc: string | null } | undefined
        let ten: string | null = null
        if (last?.user_id) {
          const { data: p } = await sb.from("profiles").select("full_name, username").eq("id", last.user_id).maybeSingle()
          ten = (p?.full_name || p?.username || null) as string | null
        }
        patch.nguoi_phe_duyet_ten = ten
        patch.phe_duyet_luc = last?.ky_luc ?? null
      } else {
        patch.nguoi_phe_duyet_ten = null
        patch.phe_duyet_luc = null
      }
    }
    const { error } = await sb.from(GENERATED_RECORD_TABLE).update(patch).eq("id", rec.id)
    if (error) console.warn("[iso-generated] Không đồng bộ được trạng thái ký:", error.message)
  } catch (err) {
    console.error("[iso-generated] Lỗi đồng bộ trạng thái ký:", err)
  }
}

/** Đồng bộ theo yêu cầu ký (gọi từ syncProductReportFromSigning). */
export async function syncGeneratedRecordForSigningRequest(yeuCauId: string): Promise<void> {
  try {
    const { data } = await getSupabaseAdmin()
      .from("product_report_sign_requests")
      .select("snapshot_id")
      .eq("yeu_cau_ky_id", yeuCauId)
      .maybeSingle()
    if (data?.snapshot_id) await syncGeneratedRecordForProductSnapshot(data.snapshot_id as string)
  } catch (err) {
    console.error("[iso-generated] Lỗi đồng bộ theo yêu cầu ký:", err)
  }
}

/**
 * Admin hủy phê duyệt ca ⇒ bản cứng Thành phẩm của ngày hết hiệu lực ⇒ phiếu hệ thống của ngày đó "Hết hiệu lực"
 * (trừ F11/F12 đã ký xong — bản đã ký vẫn là chứng từ, giữ nguyên). F05/F13 lập theo ca ⇒ chỉ ca `ca` bị hủy.
 */
export async function expireProductDayRecords(factoryId: string, ngay: string, ca?: string): Promise<void> {
  try {
    const sb = getSupabaseAdmin()
    const patch = { trang_thai: "het_hieu_luc", updated_at: new Date().toISOString() }
    const results = await Promise.all([
      // F09: dấu xác nhận nhập kho gắn với bộ khoá ca cũ ⇒ hết hiệu lực.
      sb.from(GENERATED_RECORD_TABLE).update(patch).eq("factory_id", factoryId).eq("modun", "product").eq("ngay", ngay)
        .eq("loai", "F09").neq("trang_thai", "het_hieu_luc"),
      // F11 / F12 chưa ký xong.
      sb.from(GENERATED_RECORD_TABLE).update(patch).eq("factory_id", factoryId).eq("modun", "product").eq("ngay", ngay)
        .in("loai", ["F11", "F12"]).in("trang_thai", ["chua_gui_ky", "cho_ky", "tra_ve"]),
      ...(ca
        ? [sb.from(GENERATED_RECORD_TABLE).update(patch).eq("factory_id", factoryId).eq("modun", "product").eq("ngay", ngay)
            .in("loai", ["F05", "F13"]).eq("day_chuyen", dryerSheetLine(ca)).neq("trang_thai", "het_hieu_luc")]
        : []),
    ])
    for (const r of results) {
      if (r.error && !isMissingTable(r.error)) console.warn("[iso-generated] Không đánh dấu hết hiệu lực:", r.error.message)
    }
  } catch (err) {
    console.error("[iso-generated] Lỗi đánh dấu hết hiệu lực:", err)
  }
}

const F14_SNAPSHOT_TABLE = "latex_chem_report_snapshots"

/**
 * Đồng bộ (upsert) bản cứng Sổ theo dõi hóa chất đánh đông F14 (`NMCB-QT01-F14`) sang `iso_generated_records`
 * để xuất hiện trong Thực hiện hồ sơ ISO và tự cập nhật khi ký xong / trả về / huỷ.
 */
export async function syncGeneratedRecordForF14(snapshotId: string): Promise<void> {
  try {
    const sb = getSupabaseAdmin()
    const { data: snap, error: snapErr } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .select(
        "id,factory_id,ma_tai_lieu,tu_ngay,den_ngay,storage_bucket,storage_path,file_name,sha256,yeu_cau_ky_id,trang_thai,nguoi_lap_id,giam_doc_id,created_by",
      )
      .eq("id", snapshotId)
      .maybeSingle()
    if (snapErr || !snap) return

    const factoryId = String(snap.factory_id)
    const ma = String(snap.ma_tai_lieu || generatedDocCode("F14"))
    const tpl = await resolveIsoTemplate(factoryId, ma)
    const now = new Date().toISOString()

    const fmt = (iso: string) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""))
      return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "")
    }
    const tuNgay = String(snap.tu_ngay)
    const denNgay = String(snap.den_ngay)
    const periodLabel = tuNgay === denNgay ? fmt(tuNgay) : `${fmt(tuNgay)} – ${fmt(denNgay)}`

    const rawStatus = String(snap.trang_thai || "chua_gui_ky")
    const status: GeneratedRecordStatus =
      rawStatus === "da_phe_duyet"
        ? "da_phe_duyet"
        : rawStatus === "cho_ky"
          ? "cho_ky"
          : rawStatus === "tra_ve"
            ? "tra_ve"
            : rawStatus === "huy"
              ? "het_hieu_luc"
              : "chua_gui_ky"

    const nguoiLapId = (snap.nguoi_lap_id as string | null) || (snap.created_by as string | null) || null
    const giamDocId = (snap.giam_doc_id as string | null) || null
    const kyIds = [...new Set([nguoiLapId, giamDocId, snap.created_by as string | null].filter((v): v is string => !!v))]

    let pheDuyetTen: string | null = null
    let pheDuyetLuc: string | null = null
    if (status === "da_phe_duyet" && snap.yeu_cau_ky_id) {
      const { data: kys } = await sb
        .from("nguoi_ky")
        .select("user_id, ky_luc, thu_tu")
        .eq("yeu_cau_id", snap.yeu_cau_ky_id)
        .order("thu_tu", { ascending: false })
        .limit(1)
      const last = (kys || [])[0] as { user_id: string; ky_luc: string | null } | undefined
      if (last?.user_id) {
        const { data: p } = await sb.from("profiles").select("full_name, username").eq("id", last.user_id).maybeSingle()
        pheDuyetTen = (p?.full_name || p?.username || null) as string | null
      }
      pheDuyetLuc = last?.ky_luc ?? now
    }

    const payload = {
      factory_id: factoryId,
      ma_tai_lieu: ma,
      iso_document_id: tpl?.id ?? null,
      phong_ban: phongBanOfCode(ma),
      tieu_de: generatedDefaultTitle("F14", denNgay, periodLabel),
      modun: "storage" as const,
      loai: "F14" as const,
      ngay: denNgay,
      day_chuyen: periodLabel,
      nguon_table: F14_SNAPSHOT_TABLE,
      nguon_id: String(snap.id),
      storage_bucket: String(snap.storage_bucket || "iso-documents"),
      storage_path: String(snap.storage_path),
      file_name: (snap.file_name as string | null) ?? null,
      sha256: (snap.sha256 as string | null) ?? null,
      verify_token: null,
      yeu_cau_ky_id: (snap.yeu_cau_ky_id as string | null) ?? null,
      trang_thai: status,
      nguoi_lap_id: nguoiLapId,
      nguoi_ky_ids: kyIds,
      nguoi_phe_duyet_ten: pheDuyetTen,
      phe_duyet_luc: pheDuyetLuc,
      updated_at: now,
    }

    const { error } = await sb.from(GENERATED_RECORD_TABLE).upsert(payload, { onConflict: "nguon_table,nguon_id" })
    if (error && !isMissingTable(error)) {
      console.warn("[iso-generated] Không đồng bộ được F14:", error.message)
    }
  } catch (err) {
    console.error("[iso-generated] Lỗi đồng bộ F14:", err)
  }
}
