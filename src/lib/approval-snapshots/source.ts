// Server-only (service role): đọc trạng thái duyệt THẬT của phiếu từ CSDL ⇒ sự kiện dấu bảo chứng + approval_key.
// Dùng chung cho server action (sinh bản cứng) và API công khai /api/public/snapshot-verify (tính "còn hiện hành").
import { createHash } from "crypto"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import type { ApprovalEvent, ApprovalSnapshotKind } from "@/lib/approval-snapshots/types"
import { loadF07Lots } from "@/lib/dryer/f07-server"
import { loadGradeConfigServer } from "@/lib/product-grade-server"
import type { F05Row, F13Row } from "@/lib/dryer/pacing"
import { toDryerConfig } from "@/lib/dryer/config"
import { followShifts } from "@/lib/dryer/product-follow"
import { DRYER_SHEETS, dryerFormOfKind, isLatexTwin, parseDryerSheetId } from "@/lib/dryer/sheet-doc"

export type ApprovalSourceState = {
  /** Phiếu tồn tại và thuộc nhà máy. */
  exists: boolean
  /** Đủ điều kiện lưu bản cứng. */
  eligible: boolean
  events: ApprovalEvent[]
  maPhieu: string | null
  ngay: string | null
  /** Dấu vân tay NỘI DUNG phiếu — sửa phiếu sau khi duyệt (vd KL điều xe ghi ngược) ⇒ bản cứng cũ hết hiện hành. */
  version: string
}

const EMPTY: ApprovalSourceState = { exists: false, eligible: false, events: [], maPhieu: null, ngay: null, version: "" }

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex").slice(0, 32)
}

const INVENTORY_TYPE: Record<string, "import" | "export" | "transfer"> = {
  inventory_receipt: "import",
  inventory_issue: "export",
  inventory_transfer: "transfer",
}

function toIsoDate(raw: string | null | undefined): string | null {
  const s = String(raw || "").trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  return null
}

async function profileName(id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const { data } = await getSupabaseAdmin().from("profiles").select("full_name, username").eq("id", id).maybeSingle()
  return (data?.full_name as string) || (data?.username as string) || null
}

/** Mã phiếu điều xe DX-ddmmyy/N — N = thứ tự created_at trong ngày (y hệt màn Điều xe). */
async function dispatchCode(factoryId: string, entryId: string, isoDay: string): Promise<string> {
  const [y, m, d] = isoDay.split("-")
  const { data } = await getSupabaseAdmin()
    .from("dispatch_entries")
    .select("id, created_at")
    .eq("factory_id", factoryId)
    .in("ngay", [isoDay, `${d}/${m}/${y}`])
  const group = [...(data || [])].sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
  const seq = Math.max(1, group.findIndex((x) => x.id === entryId) + 1)
  return `DX-${d}${m}${y.slice(-2)}/${seq}`
}

export async function loadApprovalSourceState(
  loai: ApprovalSnapshotKind,
  factoryId: string,
  nguonId: string,
): Promise<ApprovalSourceState> {
  const sb = getSupabaseAdmin()

  if (loai === "dispatch") {
    const { data, error } = await sb
      .from("dispatch_entries")
      .select("id, factory_id, ngay, trang_thai_duyet, nguoi_duyet_ten, duyet_luc, chung_nhan, day_chuyen, rows")
      .eq("id", nguonId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data || data.factory_id !== factoryId) return EMPTY
    const ngay = toIsoDate(data.ngay as string)
    const approved = data.trang_thai_duyet === "da_duyet" && !!data.duyet_luc
    return {
      exists: true,
      eligible: approved,
      events: approved ? [{ kind: "duyet", ten: (data.nguoi_duyet_ten as string) || "Người duyệt", luc: data.duyet_luc as string }] : [],
      maPhieu: ngay ? await dispatchCode(factoryId, nguonId, ngay) : null,
      ngay,
      version: fingerprint([data.ngay, data.chung_nhan, data.day_chuyen, data.rows]),
    }
  }

  if (loai === "output_day") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nguonId)) return EMPTY
    const { data, error } = await sb
      .from("output_day_approvals")
      .select("nguoi_duyet_ten, duyet_luc")
      .eq("factory_id", factoryId)
      .eq("ngay", nguonId)
      .eq("trang_thai", "da_duyet")
      .maybeSingle()
    if (error) throw new Error(error.message)
    const [y, m, d] = nguonId.split("-")
    return {
      exists: true,
      eligible: !!data,
      events: data ? [{ kind: "duyet", ten: (data.nguoi_duyet_ten as string) || "Người duyệt", luc: data.duyet_luc as string }] : [],
      maPhieu: `SL-${d}${m}${y.slice(-2)}`,
      ngay: nguonId,
      // Ngày đã duyệt bị khoá sửa ở CSDL ⇒ nội dung cố định theo lần duyệt.
      version: "",
    }
  }

  if (loai === "latex_f04") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nguonId)) return EMPTY
    const [{ data: appr, error: apprErr }, { data: tankRows, error: tankErr }] = await Promise.all([
      sb
        .from("latex_day_approvals")
        .select("trang_thai, tiep_nhan_ten, tiep_nhan_luc, can_doi_ten, can_doi_luc")
        .eq("factory_id", factoryId)
        .eq("ngay", nguonId)
        .maybeSingle(),
      sb
        .from("latex_tanks")
        .select("id, ngan_id, ma_ho, csr_du_kien, nguon_goc, the_tich_lit, drc_ho_pct, c_formic_pct, ph_dau, ph_co_has, mooney_test_nhanh, thoi_gian_say, so_muong, ghi_chu, updated_at")
        .eq("factory_id", factoryId)
        .eq("ngay_danh_dong", nguonId)
        .order("id"),
    ])
    if (tankErr) throw new Error(tankErr.message)
    if (apprErr && !/latex_day_approvals|does not exist/i.test(apprErr.message)) throw new Error(apprErr.message)
    const tanks = (tankRows || []) as { id: string; ngan_id: string }[]
    const tankIds = tanks.map((t) => t.id)
    const nganIds = tanks.map((t) => t.ngan_id)
    const [chemRes, lpRes, txRes] = tankIds.length > 0
      ? await Promise.all([
          sb.from("latex_tank_chemicals").select("tank_id, slot_code, item_id, c_pct, su_dung_kg, do_ho_kg, lo_hc").in("tank_id", tankIds).order("id"),
          sb.from("latex_tank_lp152").select("tank_id, chem_code, lp152_g_per_tan").in("tank_id", tankIds).order("tank_id"),
          sb.from("lot_transactions").select("ngan_id, lot_id, so_kg").in("ngan_id", nganIds).order("id"),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }]
    const events: ApprovalEvent[] = []
    if (appr?.tiep_nhan_luc) {
      events.push({ kind: "duyet_tiep_nhan", ten: (appr.tiep_nhan_ten as string) || "Người duyệt", luc: appr.tiep_nhan_luc as string })
    }
    if (appr?.can_doi_luc) {
      events.push({ kind: "chot_can_doi", ten: (appr.can_doi_ten as string) || "Người duyệt", luc: appr.can_doi_luc as string })
    }
    const [y, m, d] = nguonId.split("-")
    return {
      exists: tanks.length > 0 || events.length > 0,
      eligible: events.length > 0,
      events,
      maPhieu: `F04-${d}${m}${y.slice(-2)}`,
      ngay: nguonId,
      // Sửa hồ / hóa chất / phát sinh thành phẩm sau duyệt ⇒ dấu vân tay đổi ⇒ báo tạo bản cứng mới / duyệt lại.
      version: fingerprint([tanks, chemRes.data || [], lpRes.data || [], txRes.data || []]),
    }
  }

  // Phiếu lò sấy: 1 phiếu / dây chuyền / ngày SX gom mọi ca. Duyệt = mọi ca đã chốt ở lò trong ngày đều được phê duyệt ở Thành phẩm và lò không
  // còn chạy ca nào của ngày đó; dấu duyệt = lần phê duyệt sau cùng.
  const form = dryerFormOfKind(loai)
  if (form) {
    const sheet = DRYER_SHEETS[form]
    const id = parseDryerSheetId(nguonId)
    if (!id) return EMPTY
    const [shifts, locks, open, cfg] = await Promise.all([
      sb.from("dryer_shifts").select("id, session_id, shift_idx, ca, f05, f13").eq("factory_id", factoryId).eq("day_chuyen", sheet.line)
        .eq("ngay_sx", id.ngay).order("closed_at").order("id"),
      sb.from("product_shift_locks").select("ca, locked_by, locked_at").eq("factory_id", factoryId)
        .eq("ngay_sx", id.ngay).eq("is_active", true).order("locked_at"),
      sb.from("dryer_sessions").select("id").eq("factory_id", factoryId).eq("day_chuyen", sheet.line)
        .eq("trang_thai", "dang_chay").or(`ngay_sx.eq.${id.ngay},state->pend->>ngaySx.eq.${id.ngay}`).limit(1),
      sb.from("dryer_line_configs").select("*").eq("factory_id", factoryId).eq("day_chuyen", sheet.line).maybeSingle(),
    ])
    for (const r of [shifts, locks, open, cfg]) if (r.error) throw new Error(r.error.message)
    if (!shifts.data?.length) return EMPTY
    // Ngày chưa có lô tròn, hoặc trước khi có mục cân ép ⇒ không có phiếu F07
    const f07 = sheet.loai === "F07" ? await loadF07Lots(sb, factoryId, id.ngay, sheet.line, await loadGradeConfigServer(factoryId)) : null
    if (f07 && !f07.length) return EMPTY
    const cas = new Set(shifts.data.map((x) => x.ca as string))
    const own = (locks.data ?? []).filter((l) => cas.has(l.ca as string))
    const last = own[own.length - 1]
    const eligible = id.oldCa === null && !open.data?.length && own.length === cas.size
    const [y, m, d] = id.ngay.split("-")
    return {
      exists: true,
      eligible,
      events: eligible
        ? [{ kind: "duyet", ten: (await profileName(last.locked_by as string)) || "Người duyệt", luc: last.locked_at as string }]
        : [],
      maPhieu: `${sheet.loai}${isLatexTwin(form) ? "MN" : ""}-${d}${m}${y.slice(-2)}`,
      ngay: id.ngay,
      // Số bành sửa ở Thành phẩm sau chốt làm phiếu đổi theo ⇒ cũng phải ra bản cứng mới
      version: f07 ? fingerprint([f07, own]) : fingerprint([
        (await followShifts(sb, factoryId, shifts.data as { id: string; session_id: string; shift_idx: number; ca: string; f05: F05Row[]; f13: F13Row[] }[], toDryerConfig(cfg.data, sheet.line)))
          .map(({ id, ca, f05, f13 }) => ({ id, ca, f05, f13 })),
        own,
      ]),
    }
  }

  if (loai === "export_order") {
    const { data, error } = await sb
      .from("export_orders")
      .select("*")
      .eq("id", nguonId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data || data.factory_id !== factoryId) return EMPTY
    const approved = data.trang_thai === "da_phe_duyet" && !!data.approved_at
    const ten = approved ? ((data.approved_by_name as string) || (await profileName(data.approved_by as string)) || "Người duyệt") : ""
    return {
      exists: true,
      eligible: approved,
      events: approved ? [{ kind: "duyet", ten, luc: data.approved_at as string }] : [],
      maPhieu: (data.ma_don as string) || null,
      ngay: toIsoDate(data.ngay as string),
      version: fingerprint([
        data.ma_don, data.ngay, data.customer_id, data.so_thong_bao, data.so_hoa_don, data.so_hop_dong, data.chung_loai,
        data.loai_pallet, data.xuat_nap, data.loai_banh, data.loai_boc, data.vehicles, data.assignments, data.tong_banh,
      ]),
    }
  }

  // Kho vật tư
  const docType = INVENTORY_TYPE[loai]
  const { data, error } = await sb
    .from("inventory_documents")
    .select("*")
    .eq("id", nguonId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data || data.factory_id !== factoryId || data.document_type !== docType) return EMPTY
  const posted = data.status === "posted" && !!data.posted_at
  const events: ApprovalEvent[] = []
  if (posted) {
    events.push({ kind: "ghi_so", ten: (await profileName(data.posted_by as string)) || "Người ghi sổ", luc: data.posted_at as string })
    if (docType !== "transfer" && data.approved_at) {
      events.push({ kind: "duyet", ten: (data.approved_by_name as string) || (await profileName(data.approved_by as string)) || "Người duyệt", luc: data.approved_at as string })
    }
  }
  const eligible = posted && (docType === "transfer" || !!data.approved_at)
  return {
    exists: true,
    eligible,
    events,
    maPhieu: (data.document_code as string) || null,
    ngay: toIsoDate(data.document_date as string),
    // Phiếu đã ghi sổ không sửa được (chỉ huỷ) ⇒ nội dung cố định.
    version: "",
  }
}

/** Băm các sự kiện hiện hành — đổi người / giờ duyệt (huỷ duyệt rồi duyệt lại) ⇒ key đổi. */
export function computeApprovalKey(state: Pick<ApprovalSourceState, "events" | "version">, loai: ApprovalSnapshotKind, nguonId: string): string {
  const body = [loai, nguonId, state.version, ...state.events.map((e) => `${e.kind}:${new Date(e.luc).toISOString()}:${e.ten}`)].join("|")
  return createHash("sha256").update(body).digest("hex")
}
