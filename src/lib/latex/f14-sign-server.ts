// Ký số Sổ theo dõi hóa chất đánh đông F14 (NMCB-QT01-F14) — SERVER-ONLY (service_role).
// Mirror src/lib/product-report-sign/server.ts: đồng bộ trạng thái bảng `latex_chem_report_snapshots`
// và `iso_generated_records` sau khi ký / trả về / huỷ. Lỗi chỉ log, không ném để không làm hỏng lượt ký.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"
import { syncGeneratedRecordForF14 } from "@/lib/iso/generated-records"
import { SYSTEM_REPORTS, type SnapshotSignBoxes } from "@/lib/system-report-sign/registry"
import { f14PeriodLabel, type F14SnapshotStatus } from "./f14-model"

export const F14_SIGN_MODUN = "storage"
export const F14_SIGN_LOAI = "latex_f14" as const
export const F14_SNAPSHOT_TABLE = "latex_chem_report_snapshots"
export const F14_SNAPSHOT_BUCKET = "iso-documents"

export const F14_VIEW_PERMISSIONS = [
  "storage.view",
  "storage.create",
  "storage.edit",
  "storage.latex_f04_approve",
  "iso.view_library",
  "iso.forms.view_all",
]

export const F14_MANAGE_PERMISSIONS = [
  "storage.create",
  "storage.edit",
  "storage.latex_f04_approve",
]

export type F14SnapshotRow = {
  id: string
  factory_id: string
  ma_tai_lieu: string
  tu_ngay: string
  den_ngay: string
  bo_loc: Record<string, unknown>
  tong_ho: number
  tong_qk_kg: number
  storage_bucket: string
  storage_path: string
  file_name: string
  sha256: string | null
  sign_boxes: SnapshotSignBoxes | null
  yeu_cau_ky_id: string | null
  trang_thai: F14SnapshotStatus
  nguoi_lap_id: string | null
  giam_doc_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export function isMissingF14Table(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && (err.code === "42P01" || err.code === "PGRST205" || /latex_chem_report_snapshots/.test(err.message || ""))
}

export async function requireF14ViewAccess(actor: IsoActor): Promise<void> {
  if (actor.isAdmin) return
  if (await isoActorHasPermission(actor, F14_VIEW_PERMISSIONS)) return
  const e = new Error("Bạn không có quyền xem Sổ theo dõi hóa chất đánh đông (F14).")
  ;(e as Error & { status?: number }).status = 403
  throw e
}

export async function requireF14ManageAccess(actor: IsoActor): Promise<void> {
  if (actor.isAdmin) return
  if (await isoActorHasPermission(actor, F14_MANAGE_PERMISSIONS)) return
  const e = new Error("Bạn không có quyền lập hoặc gửi ký Sổ theo dõi hóa chất đánh đông (F14).")
  ;(e as Error & { status?: number }).status = 403
  throw e
}

/** Mã hồ sơ ký số cho F14: F14-0112-111226 (trùng ⇒ thêm /2, /3…). */
export async function nextF14MaHoSo(factoryId: string, from: string, to: string): Promise<string> {
  const [, fm, fd] = from.split("-")
  const [ty, tm, td] = to.split("-")
  const base = from === to ? `F14-${td}${tm}${ty.slice(2)}` : `F14-${fd}${fm}-${td}${tm}${ty.slice(2)}`
  const { data } = await getSupabaseAdmin()
    .from("yeu_cau_ky")
    .select("ma_ho_so")
    .eq("factory_id", factoryId)
    .eq("modun", F14_SIGN_MODUN)
    .eq("loai_tai_lieu", F14_SIGN_LOAI)
    .like("ma_ho_so", `${base}%`)
  const used = new Set((data || []).map((r) => String(r.ma_ho_so)))
  if (!used.has(base)) return base
  for (let i = 2; i < 100; i++) if (!used.has(`${base}/${i}`)) return `${base}/${i}`
  return `${base}/${Date.now()}`
}

/** Đồng bộ trạng thái F14 sau ký / trả về / huỷ yêu cầu ký modun `storage` (`latex_f14`). No-op với loại khác. */
export async function syncLatexF14FromSigning(yeuCauId: string): Promise<void> {
  try {
    const supabase = getSupabaseAdmin()
    const { data: yc } = await supabase
      .from("yeu_cau_ky")
      .select("id,modun,loai_tai_lieu,ban_ghi_id,trang_thai,tra_ve_ly_do")
      .eq("id", yeuCauId)
      .maybeSingle()
    if (!yc || yc.modun !== F14_SIGN_MODUN || yc.loai_tai_lieu !== F14_SIGN_LOAI) return

    const { data: snap } = await supabase
      .from(F14_SNAPSHOT_TABLE)
      .select("id,trang_thai,yeu_cau_ky_id")
      .eq("yeu_cau_ky_id", yeuCauId)
      .maybeSingle()
    if (!snap) return

    let next: F14SnapshotStatus = snap.trang_thai as F14SnapshotStatus
    if (yc.trang_thai === "hoan_tat") {
      next = "da_phe_duyet"
    } else if (yc.trang_thai === "dang_luan_chuyen") {
      next = yc.tra_ve_ly_do ? "tra_ve" : "cho_ky"
    } else if (yc.trang_thai === "huy" && snap.trang_thai !== "da_phe_duyet") {
      next = "huy"
    }

    if (next !== snap.trang_thai) {
      const { error } = await supabase
        .from(F14_SNAPSHOT_TABLE)
        .update({ trang_thai: next, updated_at: new Date().toISOString() })
        .eq("id", snap.id)
      if (error) console.warn("[f14-sign] Không cập nhật được trạng thái F14:", error.message)
    }

    await syncGeneratedRecordForF14(String(snap.id))
  } catch (err) {
    console.error("[f14-sign] Lỗi đồng bộ từ ký số:", err)
  }
}

/** Dòng tóm tắt cho thông báo ký (Telegram / email). */
export async function buildLatexF14Summary(snapshotId: string): Promise<string[]> {
  const { data } = await getSupabaseAdmin()
    .from(F14_SNAPSHOT_TABLE)
    .select("tu_ngay,den_ngay,tong_ho,tong_qk_kg")
    .eq("id", snapshotId)
    .maybeSingle()
  if (!data) return []
  const cfg = SYSTEM_REPORTS.latex_f14
  const period = f14PeriodLabel(String(data.tu_ngay), String(data.den_ngay))
  const qk = Number(data.tong_qk_kg || 0).toLocaleString("vi-VN", { maximumFractionDigits: 0 })
  return [
    `${cfg.maTaiLieu} · ${cfg.tenPhieu}`,
    `Kỳ: ${period} (${data.tong_ho} hồ · ${qk} kg QK)`,
  ]
}
