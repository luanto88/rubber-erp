"use server"

// Dữ liệu phiếu triển khai sản xuất F01 / F02 của 1 phiếu điểm danh ngày (GĐ3 mục 4, rule 31).
// Service role + tự xác thực access token (không tin factory/user client gửi). Đọc cả lot_transactions /
// đơn xuất nên KHÔNG dựa RLS của người xem (nhân viên chấm công có thể không có quyền Thành phẩm).

import { createHash, randomUUID } from "crypto"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { mintSignedUrlForPath } from "@/lib/secure-file-url"
import { fetchAllPaginated } from "@/lib/supabase-helpers"
import { loadGradeConfigServer } from "@/lib/product-grade-server"
import { dayChuyenForCsr } from "@/lib/product-lot-config"
import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access"
import { registerGeneratedRecord } from "@/lib/iso/generated-records"
import {
  f01FormOf,
  pushPerson,
  type F01Block,
  type F01JobGroup,
  type F01JobRow,
  type F01Model,
  type F01Person,
  type F01Production,
  type F01ReasonCode,
} from "@/lib/attendance/f01-model"
import { assignToProductionCa, workHoursLabel, type KhungMode } from "@/lib/attendance/shift"
import {
  isEmptyOpenSection,
  isSectionApproved,
  sectionStatusShort,
  lineJobIds as jobIds,
  linePerson,
  slotHolderText,
  type SectionSlot as Slot,
} from "@/lib/attendance/section-people"

const ATTENDANCE_REPORT_VIEW_PERMISSIONS = [
  "attendance.view",
  "attendance.approve",
  "attendance.mark_all",
  "attendance.shift_check",
]

type SectionRow = {
  id: string
  loai: string
  ca: string | null
  ca_truong_ten: string | null
  to_truong_staff_id: string | null
  to_pho_staff_id: string | null
  bat_dau_luc: string | null
  ket_thuc_luc: string | null
  trang_thai: string
  duyet_luc: string | null
  duyet_boi: string | null
  vi_tri: { truong?: Slot; pho?: Slot } | null
  /** 20261235 — báo nghỉ. */
  nghi_ly_do?: string | null
  nghi_boi?: string | null
}
type LineRow = {
  id: string
  section_id: string
  stt: number
  staff_id: string
  cong_viec_id: string | null
  cong_viec_ids: string[] | null
  xep_loai: string | null
  diem_danh: "co" | "vang"
  vang_loai: "co_phep" | "khong_phep" | null
  ly_do: string | null
  thay_the_staff_id: string | null
  thay_the_ten: string | null
  /** A2 (20261219/20261220) — giờ giao việc (tổ thường ⇒ xếp vào Ca A/B) + giờ làm (tổ ghi giờ). */
  giao_luc?: string | null
  gio_bd?: string | null
  gio_kt?: string | null
  /** A4 (20261222) — tổ phân ca: mã Ca hoặc CA_NGAY. */
  ca_phan_cong?: string | null
}
type UnitRow = {
  code: string
  ten: string
  ten_khmer: string | null
  loai: string
  to_nhom: string | null
  sort_order: number
  is_active?: boolean | null
  day_chuyen?: string | null
  khung_mac_dinh?: KhungMode | null
  phan_ca?: boolean | null
}
type JobRow = { id: string; ten: string; ten_khmer: string | null; to_nhom: string; sort_order: number; an_diem_danh: boolean | null; day_chuyen: string | null; unit_code?: string | null; is_active?: boolean | null }
type StaffRow = {
  id: string
  ten: string
  to_vai_tro: string | null
  to_pham_vi: string | null
  ca_mac_dinh: string | null
  day_chuyen_mac_dinh: string | null
  active: boolean | null
  ngay_vao_lam: string | null
  ngay_nghi_viec: string | null
}

const fmtHm = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : ""

type ApprovalSection = { id: string; ca?: string | null; trang_thai: string; duyet_luc: string | null; duyet_boi: string | null }

/**
 * Có kiện thành phẩm của (ngày, ca, dây chuyền của phiếu) quét SAU mốc `luc` không? Giờ kiện = quet_luc (giờ quét thật,
 * migration 20261213) hoặc created_at. Dây chuyền kiện = lots.day_chuyen, thiếu thì suy theo CSR (cấu hình chủng loại).
 * Lỗi truy vấn ⇒ ném lỗi (không lặng lẽ đóng dấu).
 */
async function hasScanAfter(factoryId: string, ngay: string, dayChuyen: string, ca: string, luc: string): Promise<boolean> {
  type Row = { id: string; lots: { day_chuyen: string | null; loai_csr: string | null } | null }
  const { data, error } = await getSupabaseAdmin()
    .from("lot_transactions")
    .select("id, lots!inner(factory_id, day_chuyen, loai_csr)")
    .eq("lots.factory_id", factoryId)
    .eq("ngay_nhap", ngay)
    .eq("ca", ca)
    .or(`quet_luc.gt.${luc},and(quet_luc.is.null,created_at.gt.${luc})`)
    .limit(500)
  if (error) throw new Error(error.message)
  const rows = (data || []) as unknown as Row[]
  if (rows.length === 0) return false
  const grade = await loadGradeConfigServer(factoryId)
  return rows.some((r) => (r.lots?.day_chuyen || (r.lots?.loai_csr ? dayChuyenForCsr(r.lots.loai_csr, grade) : "")) === dayChuyen)
}

type ApprovalCtx = {
  factoryId: string
  ngay: string
  dayChuyen: string
  unitLoai: Map<string, string>
  unitTen: Map<string, string>
  /** Tổ phân ca: section_id → các mã ca có dòng (ca_phan_cong) trong phiếu đó. */
  phanCaBySection: Map<string, Set<string>>
}
type ApprovalResult = {
  approved: boolean
  approval: { ten: string; luc: string } | null
  approvalKey: string
  warning: string | null
  reasonCode: F01ReasonCode | null
  unapprovedDetails: string[]
}

/**
 * Đủ duyệt = mọi phần Ca/Tổ (≥ 1, bỏ phần trống) đã duyệt — kể cả phần "Báo nghỉ" đã duyệt xác nhận — VÀ không có kiện
 * thành phẩm của ca nào quét SAU giờ duyệt phần chịu trách nhiệm ca đó (phiếu Ca; Ca không có phiếu thì phiếu Tổ phân ca
 * có dòng ca đó). Người duyệt = duyet_boi của phần duyệt muộn nhất.
 */
async function approvalOf(sections: ApprovalSection[], ctx: ApprovalCtx): Promise<ApprovalResult> {
  const fail = (reasonCode: F01ReasonCode, unapprovedDetails: string[] = [], warning: string | null = null): ApprovalResult => ({
    approved: false,
    approval: null,
    approvalKey: "",
    warning,
    reasonCode,
    unapprovedDetails,
  })
  if (sections.length === 0) return fail("no_sections")
  const pending = sections.filter((s) => !isSectionApproved(s))
  if (pending.length > 0) {
    return fail(
      "pending_sections",
      pending.map((s) => `${ctx.unitTen.get(s.ca || "") || `Ca ${s.ca || ""}`} (${sectionStatusShort(s)})`),
    )
  }
  // Mốc duyệt chịu trách nhiệm từng ca sản xuất.
  const caLuc = new Map<string, string>()
  for (const s of sections) {
    if (s.ca && (ctx.unitLoai.get(s.ca) || "ca") === "ca" && s.duyet_luc) caLuc.set(s.ca, s.duyet_luc)
  }
  for (const s of sections) {
    const cas = ctx.phanCaBySection.get(s.id)
    if (!cas || !s.duyet_luc) continue
    for (const c of cas) if (!caLuc.has(c) && (ctx.unitLoai.get(c) || "") === "ca") caLuc.set(c, s.duyet_luc)
  }
  for (const [ca, luc] of caLuc) {
    if (await hasScanAfter(ctx.factoryId, ctx.ngay, ctx.dayChuyen, ca, luc)) {
      return fail(
        "scan_after_approve",
        [ctx.unitTen.get(ca) || `Ca ${ca}`],
        `Có kiện thành phẩm ${ctx.unitTen.get(ca) || `Ca ${ca}`} quét sau giờ duyệt điểm danh — quản trị viên mở lại phiếu và duyệt lại để in dấu duyệt.`,
      )
    }
  }
  const last = [...sections].sort((a, b) => (b.duyet_luc || "").localeCompare(a.duyet_luc || ""))[0]
  let ten = "—"
  if (last.duyet_boi) {
    const { data: p } = await getSupabaseAdmin().from("profiles").select("full_name, username").eq("id", last.duyet_boi).maybeSingle()
    ten = (p?.full_name || p?.username || "—") as string
  }
  const approvalKey = createHash("sha256")
    .update(sections.map((s) => `${s.id}:${s.duyet_luc}`).sort().join("|"))
    .digest("hex")
  return {
    approved: true,
    approval: { ten, luc: last.duyet_luc as string },
    approvalKey,
    warning: null,
    reasonCode: null,
    unapprovedDetails: [],
  }
}

/** section_id → các mã ca (khác CA_NGAY) có dòng ca_phan_cong trong phiếu đó. */
function phanCaMap(lines: { section_id: string; ca_phan_cong?: string | null }[]): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>()
  for (const l of lines) {
    if (!l.ca_phan_cong || l.ca_phan_cong === "CA_NGAY" || l.ca_phan_cong === "HANH_CHINH") continue
    const s = m.get(l.section_id) || new Set<string>()
    s.add(l.ca_phan_cong)
    m.set(l.section_id, s)
  }
  return m
}

async function sheetApproval(factoryId: string, sheetId: string) {
  const sb = getSupabaseAdmin()
  const { data: sheet, error } = await sb
    .from("attendance_daily_sheets")
    .select("id, factory_id, ngay, day_chuyen")
    .eq("id", sheetId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!sheet || sheet.factory_id !== factoryId) throw new Error("Không tìm thấy phiếu điểm danh.")
  const [{ data, error: e2 }, { data: ln, error: e3 }, { data: un, error: e4 }] = await Promise.all([
    sb.from("attendance_sheet_sections").select("id, loai, ca, trang_thai, duyet_luc, duyet_boi").eq("sheet_id", sheetId),
    sb.from("attendance_sheet_lines").select("section_id, ca_phan_cong").eq("sheet_id", sheetId).range(0, 9999),
    sb.from("attendance_units").select("code, loai, ten").eq("factory_id", factoryId),
  ])
  for (const e of [e2, e3, e4]) if (e) throw new Error(e.message)
  const lineRows = (ln || []) as { section_id: string; ca_phan_cong: string | null }[]
  const withLines = new Set(lineRows.map((l) => l.section_id))
  const secs = ((data || []) as (ApprovalSection & { loai: string; ca: string | null })[]).filter(
    (s) => s.loai === "ca_san_xuat" && !isEmptyOpenSection(s, withLines),
  )
  const units = (un || []) as { code: string; loai: string; ten: string }[]
  return approvalOf(secs, {
    factoryId,
    ngay: sheet.ngay as string,
    dayChuyen: sheet.day_chuyen as string,
    unitLoai: new Map(units.map((u) => [u.code, u.loai])),
    unitTen: new Map(units.map((u) => [u.code, u.ten])),
    phanCaBySection: phanCaMap(lineRows),
  })
}

// ── Bản cứng F01/F02 (mục 5, mirror product/confirm/report-snapshots.ts) ──
const SNAP_BUCKET = "attendance-sheet-reports"
const SNAP_TABLE = "attendance_sheet_snapshots"

export type SheetSnapshotInfo = { id: string; fileName: string; createdAt: string; duyetTen: string | null; duyetLuc: string | null }
export type SheetSnapshotState = { unavailable: boolean; approved: boolean; current: SheetSnapshotInfo | null }

function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return err.code === "42P01" || err.code === "PGRST205" || /does not exist|schema cache/i.test(err.message || "")
}

async function currentSnapshot(sheetId: string, approvalKey: string) {
  const { data, error } = await getSupabaseAdmin()
    .from(SNAP_TABLE)
    .select("id, file_name, created_at, duyet_ten, duyet_luc, storage_path")
    .eq("sheet_id", sheetId)
    .eq("approval_key", approvalKey)
    .order("created_at", { ascending: false })
    .limit(1)
  if (error) {
    if (isMissingRelation(error)) return { missing: true as const, row: null }
    throw new Error(error.message)
  }
  return { missing: false as const, row: (data || [])[0] as { id: string; file_name: string; created_at: string; duyet_ten: string | null; duyet_luc: string | null; storage_path: string } | undefined }
}

/** Trạng thái bản cứng hiện hành của phiếu ngày. */
export async function loadSheetSnapshotState(accessToken: string | null, factoryId: string, sheetId: string): Promise<SheetSnapshotState> {
  await assertProductAccess(accessToken, factoryId, ATTENDANCE_REPORT_VIEW_PERMISSIONS, "xem phiếu điểm danh")
  const ap = await sheetApproval(factoryId, sheetId)
  if (!ap.approved) return { unavailable: false, approved: false, current: null }
  const { missing, row } = await currentSnapshot(sheetId, ap.approvalKey)
  if (missing) return { unavailable: true, approved: true, current: null }
  return {
    unavailable: false,
    approved: true,
    current: row ? { id: row.id, fileName: row.file_name, createdAt: row.created_at, duyetTen: row.duyet_ten, duyetLuc: row.duyet_luc } : null,
  }
}

async function assertCanCreateSnapshot(accessToken: string | null, factoryId: string, sheetId: string) {
  const userId = await assertProductAccess(accessToken, factoryId, ATTENDANCE_REPORT_VIEW_PERMISSIONS, "tạo bản cứng phiếu điểm danh")
  const ap = await sheetApproval(factoryId, sheetId)
  if (!ap.approved || !ap.approval) throw new Error("Phiếu chưa duyệt đủ các ca — chưa tạo bản cứng.")
  const { missing, row } = await currentSnapshot(sheetId, ap.approvalKey)
  if (missing) throw new Error("Chưa cấu hình lưu bản cứng (migration 20261207 chưa chạy).")
  if (row) throw new Error("Phiếu này đã có bản cứng.")
  return { userId, ap }
}

/** Bước 1: kiểm quyền + phát signed upload URL. */
export async function prepareSheetSnapshotUpload(accessToken: string | null, factoryId: string, sheetId: string): Promise<{ path: string; token: string }> {
  await assertCanCreateSnapshot(accessToken, factoryId, sheetId)
  const path = `${factoryId}/${sheetId}/${randomUUID()}.pdf`
  const { data, error } = await getSupabaseAdmin().storage.from(SNAP_BUCKET).createSignedUploadUrl(path)
  if (error || !data?.token) throw new Error(error?.message || "Không tạo được đường dẫn tải lên.")
  return { path, token: data.token }
}

/** Bước 2: tải lại object, tự tính sha256, ghi bản cứng. */
export async function finalizeSheetSnapshot(
  accessToken: string | null,
  factoryId: string,
  sheetId: string,
  path: string,
  fileName: string,
  verifyToken?: string | null,
): Promise<SheetSnapshotInfo> {
  const { userId, ap } = await assertCanCreateSnapshot(accessToken, factoryId, sheetId)
  if (!path.startsWith(`${factoryId}/${sheetId}/`) || !path.endsWith(".pdf") || path.includes("..")) {
    throw new Error("Đường dẫn bản cứng không hợp lệ.")
  }
  const sb = getSupabaseAdmin()
  const { data: blob, error: dlErr } = await sb.storage.from(SNAP_BUCKET).download(path)
  if (dlErr || !blob) throw new Error(dlErr?.message || "Không đọc lại được file vừa tải lên.")
  const bytes = Buffer.from(await blob.arrayBuffer())
  if (bytes.length === 0 || bytes.subarray(0, 4).toString("latin1") !== "%PDF") throw new Error("File tải lên không phải PDF.")
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  const payload: Record<string, unknown> = {
    factory_id: factoryId,
    sheet_id: sheetId,
    approval_key: ap.approvalKey,
    storage_path: path,
    file_name: (fileName || "phieu-diem-danh.pdf").slice(0, 200),
    sha256,
    size_bytes: bytes.length,
    duyet_ten: ap.approval?.ten || null,
    duyet_luc: ap.approval?.luc || null,
    created_by: userId,
  }
  // Mã xác thực công khai in trên link dấu bảo chứng (migration 20261247). Cột chưa có ⇒ ghi như cũ.
  const validToken = verifyToken && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(verifyToken) ? verifyToken : null
  const cols = "id, file_name, created_at, duyet_ten, duyet_luc"
  let { data: row, error } = await sb.from(SNAP_TABLE).insert(validToken ? { ...payload, verify_token: validToken } : payload).select(cols).single()
  if (error && validToken && (error.code === "42703" || /verify_token/.test(error.message || ""))) {
    ;({ data: row, error } = await sb.from(SNAP_TABLE).insert(payload).select(cols).single())
  }
  if (error || !row) throw new Error(error?.message || "Không ghi được bản cứng.")
  // GĐ5: đẩy sang Thực hiện hồ sơ ISO (phiếu hệ thống TKSXMT / TKSXMN). Lỗi chỉ log, không chặn.
  const { data: sheet } = await sb.from("attendance_daily_sheets").select("ngay, day_chuyen").eq("id", sheetId).maybeSingle()
  if (sheet?.ngay) {
    await registerGeneratedRecord({
      factoryId,
      modun: "attendance",
      loai: f01FormOf(sheet.day_chuyen as string),
      ngay: sheet.ngay as string,
      dayChuyen: (sheet.day_chuyen as string) || null,
      nguonTable: SNAP_TABLE,
      nguonId: row.id,
      bucket: SNAP_BUCKET,
      path,
      fileName: row.file_name,
      sha256,
      verifyToken: validToken,
      nguoiLapId: userId,
      trangThai: "da_phe_duyet",
      pheDuyetTen: row.duyet_ten,
      pheDuyetLuc: row.duyet_luc,
    })
  }
  return { id: row.id, fileName: row.file_name, createdAt: row.created_at, duyetTen: row.duyet_ten, duyetLuc: row.duyet_luc }
}

/** Signed URL ngắn hạn (120 s) để mở/tải bản cứng. */
export async function getSheetSnapshotUrl(accessToken: string | null, factoryId: string, snapshotId: string, download = false): Promise<string> {
  await assertProductAccess(accessToken, factoryId, ATTENDANCE_REPORT_VIEW_PERMISSIONS, "xem bản cứng")
  const { data, error } = await getSupabaseAdmin().from(SNAP_TABLE).select("storage_path, file_name, factory_id").eq("id", snapshotId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data || data.factory_id !== factoryId) throw new Error("Không tìm thấy bản cứng.")
  const url = await mintSignedUrlForPath(data.storage_path, { bucket: SNAP_BUCKET, downloadName: download ? data.file_name : undefined })
  if (!url) throw new Error("Không tạo được đường dẫn xem bản cứng.")
  return url
}

export async function loadF01Model(accessToken: string | null, factoryId: string, sheetId: string): Promise<F01Model> {
  await assertProductAccess(accessToken, factoryId, ATTENDANCE_REPORT_VIEW_PERMISSIONS, "xem phiếu điểm danh")
  const sb = getSupabaseAdmin()

  const { data: sheet, error: shErr } = await sb
    .from("attendance_daily_sheets")
    .select("id, ngay, day_chuyen, ma_phieu, factory_id")
    .eq("id", sheetId)
    .maybeSingle()
  if (shErr) throw new Error(shErr.message)
  if (!sheet || sheet.factory_id !== factoryId) throw new Error("Không tìm thấy phiếu điểm danh.")
  const ngay = sheet.ngay as string
  const dayChuyen = sheet.day_chuyen as string

  const [secRes, lineRes, jobRes, staffRows, facRes, grade, unitRes] = await Promise.all([
    sb
      .from("attendance_sheet_sections")
      // "*" để vẫn chạy khi migration 20261235 (cột nghi_*) chưa chạy.
      .select("*")
      .eq("sheet_id", sheetId),
    sb
      .from("attendance_sheet_lines")
      .select("id, section_id, stt, staff_id, cong_viec_id, cong_viec_ids, xep_loai, diem_danh, vang_loai, ly_do, thay_the_staff_id, thay_the_ten, giao_luc, gio_bd, gio_kt, ca_phan_cong")
      .eq("sheet_id", sheetId)
      .order("stt")
      .range(0, 9999),
    sb.from("attendance_job_types").select("*").eq("factory_id", factoryId),
    fetchAllPaginated<StaffRow>((from, to) =>
      sb
        .from("maintenance_staff")
        .select("id, ten, to_vai_tro, to_pham_vi, ca_mac_dinh, day_chuyen_mac_dinh, active, ngay_vao_lam, ngay_nghi_viec")
        .eq("factory_id", factoryId)
        .order("ten")
        .order("id")
        .range(from, to),
    ),
    sb.from("factories").select("name, ten_khmer").eq("id", factoryId).maybeSingle(),
    loadGradeConfigServer(factoryId),
    sb.from("attendance_units").select("code, ten, ten_khmer, loai, to_nhom, sort_order, is_active, day_chuyen, khung_mac_dinh, phan_ca").eq("factory_id", factoryId),
  ])
  for (const r of [secRes, lineRes, jobRes, facRes, unitRes]) if (r.error) throw new Error(r.error.message)

  const unitMap = new Map(((unitRes.data || []) as UnitRow[]).map((u) => [u.code, u]))
  const unitOrder = (code: string | null) => unitMap.get(code || "")?.sort_order ?? 9999
  const lines = (lineRes.data || []) as LineRow[]
  const withLines = new Set(lines.map((l) => l.section_id))
  const sections = ((secRes.data || []) as SectionRow[])
    .filter((s) => s.loai === "ca_san_xuat" && !isEmptyOpenSection(s, withLines))
    .sort((a, b) => unitOrder(a.ca) - unitOrder(b.ca) || (a.ca || "").localeCompare(b.ca || ""))
  const jobs = ((jobRes.data || []) as JobRow[]).sort((a, b) => a.sort_order - b.sort_order)
  const jobById = new Map(jobs.map((j) => [j.id, j]))
  const staffById = new Map(staffRows.map((s) => [s.id, s]))
  const name = (id: string | null | undefined) => (id ? staffById.get(id)?.ten || "" : "")

  // ── Vị trí phụ trách (trưởng / phó của chính ca/tổ) ──
  const holderText = (slot: Slot | undefined): string => slotHolderText(slot, name)
  const working = (s: StaffRow) =>
    s.active !== false && (!s.ngay_vao_lam || ngay >= s.ngay_vao_lam) && (!s.ngay_nghi_viec || ngay <= s.ngay_nghi_viec)
  /** Phiếu chưa lưu vị trí ⇒ người có vai trò trưởng/phó của ca/tổ trong hồ sơ; không có ⇒ trống. */
  const profileHolder = (unitCode: string | null, vaiTro: "to_truong" | "to_pho") =>
    staffRows.find(
      (s) =>
        s.to_vai_tro === vaiTro &&
        s.ca_mac_dinh === unitCode &&
        working(s) &&
        (!s.day_chuyen_mac_dinh || s.day_chuyen_mac_dinh === dayChuyen),
    )?.ten || ""

  // ── Dòng theo việc ──
  const personOf = (l: LineRow): F01Person | null => {
    const p = linePerson(l, name)
    if (!p) return null
    // GĐ3 — tên tạm (gõ tay) in nghiêng + gạch dưới ⇒ bỏ hậu tố "(tạm)" của linePerson.
    const out: F01Person = { ten: p.tam ? (l.thay_the_ten || "").trim() || p.ten : p.ten, xepLoai: p.xepLoai }
    if (p.thayCho !== undefined) out.thayCho = p.thayCho
    if (p.tam) out.tam = true
    return out
  }
  /** Việc của Ca/Tổ (20261211): tổ ⇒ unit_code; ca ⇒ việc ca sản xuất của dây chuyền. Việc khác có người ⇒ thêm cuối. */
  const isJobOfUnit = (j: JobRow, unit: UnitRow | undefined) =>
    unit?.loai === "to" ? j.unit_code === unit.code : !j.unit_code && j.to_nhom === "ca_san_xuat" && j.day_chuyen === dayChuyen
  const buildRows = (unit: UnitRow | undefined, ls: LineRow[]): F01JobRow[] => {
    const base = jobs.filter((j) => isJobOfUnit(j, unit))
    const rows: F01JobRow[] = base.map((j) => ({ ten: j.ten, tenKm: j.ten_khmer, people: [] }))
    const rowByJob = new Map<string, F01JobRow>()
    base.forEach((j, i) => rowByJob.set(j.id, rows[i]))
    for (const l of ls) {
      const person = personOf(l)
      if (!person) continue
      for (const jid of jobIds(l)) {
        let row = rowByJob.get(jid)
        if (!row) {
          const j = jobById.get(jid)
          if (!j) continue
          row = { ten: j.ten, tenKm: j.ten_khmer, people: [] }
          rowByJob.set(jid, row)
          rows.push(row)
        }
        pushPerson(row, person)
      }
    }
    return rows
  }

  // ── Trực xuất hàng từ đơn xuất đã duyệt cùng ngày, CSR thuộc dây chuyền ──
  const { data: orders, error: ordErr } = await sb
    .from("export_orders")
    .select("chung_loai, trang_thai, nguoi_xuat_hang_ids")
    .eq("factory_id", factoryId)
    .eq("ngay", ngay)
  if (ordErr) throw new Error(ordErr.message)
  const exportStaff = new Set<string>()
  for (const o of (orders || []) as { chung_loai: string | null; trang_thai: string | null; nguoi_xuat_hang_ids: string[] | null }[]) {
    if (o.trang_thai && o.trang_thai !== "da_phe_duyet") continue
    if (!o.chung_loai || dayChuyenForCsr(o.chung_loai, grade) !== dayChuyen) continue
    for (const id of o.nguoi_xuat_hang_ids || []) exportStaff.add(id)
  }

  // ── Giao dịch thành phẩm trong ngày (chỉ thị, ngăn, sản xuất theo ca) ──
  type TxRow = {
    ca: string | null
    so_banh: number | null
    boc: string | null
    chi_thi: string | null
    ngan_id: string | null
    created_at: string | null
    /** Giờ quét thật (migration 20261213); thiếu cột / NULL ⇒ dùng created_at. */
    quet_luc?: string | null
    lots: { loai_csr: string | null; loai_banh: number | null } | null
  }
  const txs = (await fetchAllPaginated<TxRow>((from, to) =>
    // lots!inner là quan hệ nhiều-1 ⇒ trả 1 object (kiểu sinh sẵn của supabase-js báo mảng).
    // "*" để vẫn chạy khi migration 20261213 (cột quet_luc) chưa chạy.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sb as any)
      .from("lot_transactions")
      .select("*, lots!inner(factory_id, loai_csr, loai_banh)")
      .eq("lots.factory_id", factoryId)
      .eq("ngay_nhap", ngay)
      .order("id", { ascending: true })
      .range(from, to),
  )).filter((t) => t.lots?.loai_csr && dayChuyenForCsr(t.lots.loai_csr, grade) === dayChuyen)

  const chiThi = Array.from(new Set(txs.map((t) => (t.chi_thi || "").trim()).filter(Boolean))).join("; ")
  let ngan = ""
  const nganIds = Array.from(new Set(txs.map((t) => t.ngan_id).filter((x): x is string => !!x)))
  if (nganIds.length > 0) {
    const { data: ng, error: ngErr } = await sb.from("ngans").select("id, ten_ngan, ma_ngan").eq("factory_id", factoryId).in("id", nganIds.slice(0, 200))
    if (ngErr) throw new Error(ngErr.message)
    ngan = ((ng || []) as { ten_ngan: string | null; ma_ngan: string | null }[])
      .map((n) => n.ma_ngan || n.ten_ngan || "")
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "vi", { numeric: true }))
      .join(", ")
  }
  const productionOf = (ca: string | null): F01Production[] => {
    const map = new Map<string, F01Production>()
    for (const t of txs) {
      if ((t.ca || "") !== (ca || "")) continue
      const csr = t.lots?.loai_csr || ""
      const loaiBanh = t.lots?.loai_banh ?? null
      const boc = (t.boc || "").trim()
      const key = `${csr}|${loaiBanh}|${boc}`
      const cur = map.get(key) || { csr, banh: 0, loaiBanh, boc }
      cur.banh += Number(t.so_banh || 0)
      map.set(key, cur)
    }
    return Array.from(map.values()).sort((a, b) => a.csr.localeCompare(b.csr) || a.boc.localeCompare(b.boc))
  }
  /** Giờ kết thúc ca sản xuất = giờ quét kiện cuối của ca (dây chuyền của phiếu); không có kiện ⇒ giờ bấm "Kết thúc ca". */
  const lastScanOf = (ca: string | null): string | null => {
    let max: string | null = null
    for (const t of txs) {
      if ((t.ca || "") !== (ca || "")) continue
      const at = t.quet_luc || t.created_at
      if (at && (!max || new Date(at).getTime() > new Date(max).getTime())) max = at
    }
    return max
  }
  /** Giờ bắt đầu ca sản xuất = sớm hơn giữa kiện quét đầu của ca và lúc mở phiếu (phiếu có thể mở sau khi đã quét). */
  const startOf = (ca: string | null, openedAt: string | null): string | null => {
    let min: string | null = openedAt
    for (const t of txs) {
      if ((t.ca || "") !== (ca || "")) continue
      const at = t.quet_luc || t.created_at
      if (at && (!min || new Date(at).getTime() < new Date(min).getTime())) min = at
    }
    return min
  }

  // ── Mỗi Ca/Tổ 1 mục ──
  // ── A2: nhóm con của khối tổ ──
  // Khung giờ thật của từng ca sản xuất trong ngày (kiện quét đầu → cuối, cùng dây chuyền).
  const prodWindows: { ca: string; start: string; end: string }[] = []
  for (const sec of sections) {
    if (unitMap.get(sec.ca || "")?.loai === "to" || !sec.ca) continue
    const end = lastScanOf(sec.ca)
    const start = end ? startOf(sec.ca, null) : null
    if (start && end) prodWindows.push({ ca: sec.ca, start, end })
  }
  prodWindows.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
  const prodCaLabel = (ca: string) => {
    const sec = sections.find((x) => x.ca === ca)
    const vt = sec?.vi_tri || {}
    const truong = sec ? (Object.keys(vt).length > 0 ? holderText(vt.truong) : profileHolder(ca, "to_truong")) : ""
    const ten = unitMap.get(ca)?.ten || `Ca ${ca}`
    return truong ? `${ten} (${truong})` : ten
  }
  /** Tổ theo khung ⇒ nhóm theo khung giờ; tổ khác ⇒ nhóm theo ca sản xuất (giờ giao việc). undefined = in phẳng như cũ. */
  const groupsOf = (sec: SectionRow, unit: UnitRow | undefined, ls: LineRow[]): F01JobGroup[] | undefined => {
    if (unit?.loai !== "to") return undefined
    const clean = (rows: F01JobRow[]) => rows.filter((r) => r.people.length > 0)
    if (unit.phan_ca && ls.some((l) => l.ca_phan_cong)) {
      // A4 — tổ phân ca: mỗi Ca 1 nhóm theo thứ tự đơn vị, rồi "Cả ngày (24h)"; dòng cũ chưa có ca ⇒ theo giờ giao việc.
      const byKey = new Map<string, LineRow[]>()
      for (const l of ls) {
        const key = l.ca_phan_cong || assignToProductionCa(l.giao_luc, prodWindows) || ""
        byKey.set(key, [...(byKey.get(key) || []), l])
      }
      const caCodes = Array.from(unitMap.values())
        .filter((u) => u.loai === "ca")
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((u) => u.code)
      const out: F01JobGroup[] = []
      // 2026-12-12: "Hành chính" (việc giờ cố định, vd Bảo dưỡng máy móc định kỳ) — nhóm riêng đứng đầu, ghi giờ thật.
      const hc = byKey.get("HANH_CHINH") || []
      const hcRows = clean(buildRows(unit, hc))
      if (hcRows.length > 0) {
        const gio = workHoursLabel(hc.find((l) => l.gio_bd && l.gio_kt)?.gio_bd, hc.find((l) => l.gio_bd && l.gio_kt)?.gio_kt)
        out.push({ label: `Hành chính${gio ? ` (${gio})` : ""}`, rows: hcRows })
      }
      for (const code of [...caCodes, "CA_NGAY"]) {
        const rows = clean(buildRows(unit, byKey.get(code) || []))
        if (rows.length > 0) out.push({ label: code === "CA_NGAY" ? "Cả ngày (24h)" : prodCaLabel(code), rows })
      }
      const rest = clean(
        buildRows(
          unit,
          Array.from(byKey.entries())
            .filter(([k]) => k !== "CA_NGAY" && k !== "HANH_CHINH" && !caCodes.includes(k))
            .flatMap(([, v]) => v),
        ),
      )
      if (rest.length > 0) out.push({ label: "", rows: rest })
      return out.length > 0 ? out : undefined
    }
    if (unit.khung_mac_dinh) {
      // Tổ ghi giờ làm: mỗi khung giờ (bd–kt) 1 nhóm, sắp theo giờ bắt đầu; dòng thiếu giờ ⇒ nhóm không tiêu đề cuối.
      const byGio = new Map<string, LineRow[]>()
      const noGio: LineRow[] = []
      for (const l of ls) {
        const label = workHoursLabel(l.gio_bd, l.gio_kt)
        if (!label) noGio.push(l)
        else byGio.set(label, [...(byGio.get(label) || []), l])
      }
      const out: F01JobGroup[] = []
      for (const label of Array.from(byGio.keys()).sort()) {
        const rows = clean(buildRows(unit, byGio.get(label) || []))
        if (rows.length > 0) out.push({ label: `Giờ làm ${label}`, rows })
      }
      const rest = clean(buildRows(unit, noGio))
      if (rest.length > 0) out.push({ label: "", rows: rest })
      return out.length > 0 ? out : undefined
    }
    if (prodWindows.length === 0) return undefined
    const byCa = new Map<string, LineRow[]>()
    const none: LineRow[] = []
    for (const l of ls) {
      const ca = assignToProductionCa(l.giao_luc, prodWindows)
      if (!ca) none.push(l)
      else byCa.set(ca, [...(byCa.get(ca) || []), l])
    }
    if (byCa.size === 0) return undefined
    const out: F01JobGroup[] = []
    for (const w of prodWindows) {
      const rows = clean(buildRows(unit, byCa.get(w.ca) || []))
      if (rows.length > 0) out.push({ label: prodCaLabel(w.ca), rows })
    }
    const rest = clean(buildRows(unit, none))
    if (rest.length > 0) out.push({ label: "", rows: rest })
    return out
  }

  // Người báo nghỉ (tên hiển thị).
  const offByIds = Array.from(new Set(sections.map((s) => s.nghi_boi).filter((x): x is string => !!x)))
  const offByName = new Map<string, string>()
  if (offByIds.length > 0) {
    const { data: pr, error: prErr } = await sb.from("profiles").select("id, full_name, username").in("id", offByIds)
    if (prErr) throw new Error(prErr.message)
    for (const p of (pr || []) as { id: string; full_name: string | null; username: string | null }[]) {
      offByName.set(p.id, p.full_name || p.username || "")
    }
  }

  const blocks: F01Block[] = sections.map((sec) => {
    const unit = unitMap.get(sec.ca || "")
    const loai: "ca" | "to" = unit?.loai === "to" ? "to" : "ca"
    if (sec.trang_thai === "nghi") {
      return {
        code: sec.ca || "",
        ten: unit?.ten || `Ca ${sec.ca || ""}`,
        tenKm: unit?.ten_khmer || null,
        loai,
        truong: "",
        pho: "",
        coViTri: false,
        gioBatDau: "",
        gioKetThuc: "",
        sanXuat: [],
        rows: [],
        isOff: true,
        offReason: sec.nghi_ly_do || "",
        offByName: sec.nghi_boi ? offByName.get(sec.nghi_boi) || "" : "",
        offApproved: !!sec.duyet_luc,
      }
    }
    // Ca sản xuất không quét kiện nào ⇒ để trống giờ ca (người dùng chốt 2026-11-25; giờ mở phiếu không phải giờ làm thật).
    const caCoKien = loai === "ca" && lastScanOf(sec.ca) !== null
    const ls = lines.filter((l) => l.section_id === sec.id)
    const vt = sec.vi_tri || {}
    const stored = Object.keys(vt).length > 0
    return {
      code: sec.ca || "",
      ten: unit?.ten || `Ca ${sec.ca || ""}`,
      tenKm: unit?.ten_khmer || null,
      loai,
      truong: stored ? holderText(vt.truong) : profileHolder(sec.ca, "to_truong"),
      pho: stored ? holderText(vt.pho) : profileHolder(sec.ca, "to_pho"),
      coViTri: true,
      gioBatDau: loai === "ca" ? (caCoKien ? fmtHm(startOf(sec.ca, sec.bat_dau_luc)) : "") : fmtHm(sec.bat_dau_luc),
      gioKetThuc: loai === "ca" ? (caCoKien ? fmtHm(lastScanOf(sec.ca)) : "") : fmtHm(sec.ket_thuc_luc),
      sanXuat: loai === "ca" ? productionOf(sec.ca) : [],
      rows: buildRows(unit, ls).filter((r) => r.people.length > 0),
      groups: groupsOf(sec, unit, ls),
    }
  })

  // Trực xuất hàng: vào mục tổ cơ điện đầu tiên; không có ⇒ 1 mục riêng.
  const xhJob =
    jobs.find((j) => j.an_diem_danh && j.is_active !== false && (!j.day_chuyen || j.day_chuyen === dayChuyen)) ||
    jobs.find((j) => j.an_diem_danh && (!j.day_chuyen || j.day_chuyen === dayChuyen))
  if (xhJob && exportStaff.size > 0) {
    let target =
      (xhJob.unit_code ? blocks.find((b) => b.code === xhJob.unit_code && !b.isOff) : undefined) ||
      blocks.find((b) => unitMap.get(b.code)?.to_nhom === "co_dien" && !b.isOff)
    if (!target) {
      target = { code: "_XH", ten: xhJob.ten, tenKm: xhJob.ten_khmer, loai: "to", truong: "", pho: "", coViTri: false, gioBatDau: "", gioKetThuc: "", sanXuat: [], rows: [] }
      blocks.push(target)
    }
    let row = target.rows.find((r) => r.ten === xhJob.ten)
    if (!row) {
      row = { ten: xhJob.ten, tenKm: xhJob.ten_khmer, people: [] }
      target.rows.push(row)
    }
    // Khối đang in theo nhóm (A2) ⇒ trực xuất hàng vào nhóm không tiêu đề cuối khối.
    if (target.groups && !target.groups.some((g) => g.rows.includes(row as F01JobRow))) {
      let tail = target.groups.find((g) => g.label === "")
      if (!tail) {
        tail = { label: "", rows: [] }
        target.groups.push(tail)
      }
      tail.rows.push(row)
    }
    for (const id of exportStaff) pushPerson(row, { ten: name(id), xepLoai: "" })
  }

  // ── Duyệt ──
  const unitRows = (unitRes.data || []) as UnitRow[]
  const { approved, approval, approvalKey, warning: approvalWarning, reasonCode, unapprovedDetails } = await approvalOf(sections, {
    factoryId,
    ngay,
    dayChuyen,
    unitLoai: new Map(unitRows.map((u) => [u.code, u.loai])),
    unitTen: new Map(unitRows.map((u) => [u.code, u.ten])),
    phanCaBySection: phanCaMap(lines),
  })

  return {
    form: f01FormOf(dayChuyen),
    sheetId,
    maPhieu: sheet.ma_phieu as string,
    ngay,
    dayChuyen,
    factoryName: (facRes.data?.name as string) || "",
    factoryKhmer: (facRes.data?.ten_khmer as string | null) || null,
    chiThi,
    ngan,
    blocks,
    approved,
    approval,
    approvalKey,
    approvalWarning,
    reasonCode,
    unapprovedDetails,
  }
}
