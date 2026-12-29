// Xác thực CÔNG KHAI bản cứng có dấu bảo chứng (2026-12-06, migration 20261247) — đích của link trên dấu
// "✓ Phiếu được xác nhận nhập kho bởi …" (F09) và "✓ Phiếu đã được duyệt bởi …" (F01/F02). Không cần đăng nhập
// (như /sign-verify). Chỉ trả thông tin xác thực: loại phiếu, ngày, người xác nhận, thời điểm, SHA-256, còn hiệu lực.
// Mã = uuid ngẫu nhiên 122 bit ⇒ không dò được; có giới hạn tần suất chống spam.
import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { checkPublicRateLimit } from "@/lib/public-rate-limit"
import { computeDayLocks, sameIds } from "@/app/dashboard/product/confirm/report-snapshots-core"
import { F01_DOC_CODE } from "@/lib/attendance/f01-model"
import { DRYER_DOC_CODE } from "@/lib/dryer/sheet-doc"
import { computeApprovalKey, loadApprovalSourceState } from "@/lib/approval-snapshots/source"
import {
  APPROVAL_SNAPSHOT_LABEL,
  isApprovalSnapshotKind,
  type ApprovalEvent,
  type ApprovalSnapshotKind,
} from "@/lib/approval-snapshots/types"

const MA_TAI_LIEU: Partial<Record<ApprovalSnapshotKind, string>> = {
  latex_f04: "NMCB-QT01-F04",
  dryer_f05: DRYER_DOC_CODE.F05,
  dryer_f13: DRYER_DOC_CODE.F13,
  dryer_f06: DRYER_DOC_CODE.F06,
  dryer_f13_mn: DRYER_DOC_CODE.F13,
  dryer_f07: DRYER_DOC_CODE.F07,
  dryer_f07_mn: DRYER_DOC_CODE.F07,
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type SnapshotVerifyResponse = {
  loai: "F09" | "F01" | "F02" | ApprovalSnapshotKind
  tenPhieu: string
  maTaiLieu: string
  nhaMay: string
  ngay: string
  maPhieu: string | null
  xacNhanNhan: string
  nguoiXacNhan: string | null
  xacNhanLuc: string | null
  luuLuc: string
  sha256: string
  sizeBytes: number | null
  hieuLuc: boolean
  ghiChuHieuLuc: string
  /** Các thao tác được bảo chứng (ghi sổ / duyệt) — chỉ phiếu có bản cứng loại mới (migration 20261249). */
  suKien?: ApprovalEvent[]
}

async function profileName(id: string | null): Promise<string | null> {
  if (!id) return null
  const { data } = await getSupabaseAdmin().from("profiles").select("full_name, username").eq("id", id).maybeSingle()
  return (data?.full_name as string) || (data?.username as string) || null
}

async function factoryName(id: string): Promise<string> {
  const { data } = await getSupabaseAdmin().from("factories").select("name").eq("id", id).maybeSingle()
  return (data?.name as string) || ""
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!(await checkPublicRateLimit("snapshot-verify", req.headers, 60))) {
    return NextResponse.json({ error: "Truy cập quá nhiều, thử lại sau 1 phút." }, { status: 429 })
  }
  if (!UUID_RE.test(token || "")) return NextResponse.json({ error: "Mã xác thực không hợp lệ." }, { status: 404 })
  const sb = getSupabaseAdmin()

  // 1. F09 — phiếu nhập kho thành phẩm
  const { data: prod } = await sb
    .from("product_shift_report_snapshots")
    .select("id, factory_id, ngay_sx, loai, lock_ids, sha256, size_bytes, created_at")
    .eq("verify_token", token)
    .maybeSingle()
  if (prod) {
    const lockIds = (prod.lock_ids as string[] | null) || []
    const { data: locks } = lockIds.length
      ? await sb.from("product_shift_locks").select("locked_by, locked_at").in("id", lockIds)
      : { data: [] as Array<{ locked_by: string | null; locked_at: string | null }> }
    const last = [...(locks || [])].sort((a, b) => String(b.locked_at || "").localeCompare(String(a.locked_at || "")))[0]
    let hieuLuc = false
    try {
      const day = await computeDayLocks(prod.factory_id as string, prod.ngay_sx as string)
      const { data: latest } = await sb
        .from("product_shift_report_snapshots")
        .select("id")
        .eq("factory_id", prod.factory_id)
        .eq("ngay_sx", prod.ngay_sx)
        .eq("loai", "F09")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      hieuLuc = day.fullyLocked && sameIds(lockIds, day.lockIds) && latest?.id === prod.id
    } catch {
      hieuLuc = false
    }
    const body: SnapshotVerifyResponse = {
      loai: "F09",
      tenPhieu: "Phiếu báo thành phẩm (nhập kho)",
      maTaiLieu: "NMCB-QT01-F09",
      nhaMay: await factoryName(prod.factory_id as string),
      ngay: prod.ngay_sx as string,
      maPhieu: null,
      xacNhanNhan: "Phiếu được xác nhận nhập kho bởi",
      nguoiXacNhan: await profileName(last?.locked_by ?? null),
      xacNhanLuc: last?.locked_at ?? null,
      luuLuc: prod.created_at as string,
      sha256: prod.sha256 as string,
      sizeBytes: (prod.size_bytes as number | null) ?? null,
      hieuLuc,
      ghiChuHieuLuc: hieuLuc
        ? "Đây là bản cứng hiện hành của ngày."
        : "Ngày này đã được hủy phê duyệt ca hoặc đã có bản cứng mới hơn — bản này không còn hiện hành.",
    }
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } })
  }

  // 2. F01 / F02 — phiếu triển khai sản xuất (điểm danh)
  const { data: att } = await sb
    .from("attendance_sheet_snapshots")
    .select("id, factory_id, sheet_id, sha256, size_bytes, created_at, duyet_ten, duyet_luc")
    .eq("verify_token", token)
    .maybeSingle()
  if (att) {
    const { data: sheet } = await sb
      .from("attendance_daily_sheets")
      .select("ngay, day_chuyen, ma_phieu")
      .eq("id", att.sheet_id)
      .maybeSingle()
    const { data: latest } = await sb
      .from("attendance_sheet_snapshots")
      .select("id")
      .eq("sheet_id", att.sheet_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    const form: "F01" | "F02" = sheet?.day_chuyen === "Mủ nước" ? "F02" : "F01"
    const hieuLuc = !!sheet && latest?.id === att.id
    const body: SnapshotVerifyResponse = {
      loai: form,
      tenPhieu: form === "F01" ? "Phiếu triển khai sản xuất mủ tạp" : "Phiếu triển khai sản xuất mủ nước",
      maTaiLieu: F01_DOC_CODE[form].split(" ")[0],
      nhaMay: await factoryName(att.factory_id as string),
      ngay: (sheet?.ngay as string) || "",
      maPhieu: (sheet?.ma_phieu as string) || null,
      xacNhanNhan: "Phiếu đã được duyệt bởi",
      nguoiXacNhan: (att.duyet_ten as string) || null,
      xacNhanLuc: (att.duyet_luc as string) || null,
      luuLuc: att.created_at as string,
      sha256: att.sha256 as string,
      sizeBytes: (att.size_bytes as number | null) ?? null,
      hieuLuc,
      ghiChuHieuLuc: hieuLuc
        ? "Đây là bản cứng hiện hành của phiếu."
        : "Phiếu đã được mở lại / duyệt lại và có bản cứng mới hơn — bản này không còn hiện hành.",
    }
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } })
  }

  // 3. Phiếu đã duyệt / ghi sổ: Điều xe, Sản lượng ngày, Xuất hàng, Kho vật tư (migration 20261249)
  const { data: apr, error: aprErr } = await sb
    .from("approval_snapshots")
    .select("id, factory_id, loai, nguon_id, ma_phieu, ngay, approval_key, su_kien, sha256, size_bytes, created_at")
    .eq("verify_token", token)
    .maybeSingle()
  if (apr && !aprErr && isApprovalSnapshotKind(apr.loai)) {
    const loai = apr.loai
    const events = (Array.isArray(apr.su_kien) ? apr.su_kien : []) as ApprovalEvent[]
    let hieuLuc = false
    try {
      const src = await loadApprovalSourceState(loai, apr.factory_id as string, apr.nguon_id as string)
      const { data: latest } = await sb
        .from("approval_snapshots")
        .select("id")
        .eq("factory_id", apr.factory_id)
        .eq("loai", loai)
        .eq("nguon_id", apr.nguon_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      hieuLuc =
        src.eligible &&
        computeApprovalKey(src, loai, apr.nguon_id as string) === apr.approval_key &&
        latest?.id === apr.id
    } catch {
      hieuLuc = false
    }
    const last = events.find((e) => e.kind === "chot_can_doi") || events.find((e) => e.kind === "duyet") || events[events.length - 1] || null
    const body: SnapshotVerifyResponse = {
      loai,
      tenPhieu: APPROVAL_SNAPSHOT_LABEL[loai],
      maTaiLieu: MA_TAI_LIEU[loai] ?? "—",
      nhaMay: await factoryName(apr.factory_id as string),
      ngay: (apr.ngay as string) || "",
      maPhieu: (apr.ma_phieu as string) || null,
      xacNhanNhan:
        last?.kind === "ghi_so"
          ? "Phiếu được ghi sổ bởi"
          : last?.kind === "chot_can_doi"
            ? "Chốt cân đối bởi"
            : last?.kind === "duyet_tiep_nhan"
              ? "Duyệt tiếp nhận bởi"
              : "Phiếu được duyệt bởi",
      nguoiXacNhan: last?.ten ?? null,
      xacNhanLuc: last?.luc ?? null,
      luuLuc: apr.created_at as string,
      sha256: apr.sha256 as string,
      sizeBytes: (apr.size_bytes as number | null) ?? null,
      hieuLuc,
      ghiChuHieuLuc: hieuLuc
        ? "Đây là bản cứng hiện hành của phiếu."
        : "Phiếu đã được huỷ duyệt, huỷ phiếu hoặc sửa nội dung sau khi duyệt (đã có bản cứng mới hơn) — bản này không còn hiện hành.",
      suKien: events,
    }
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } })
  }

  return NextResponse.json({ error: "Không tìm thấy bản cứng ứng với mã xác thực này." }, { status: 404 })
}
