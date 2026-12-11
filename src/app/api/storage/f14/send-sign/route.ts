import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadReportApprovers } from "@/app/api/_lib/report-approvers"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { cancelSigningRequest, createSigningRequest, type SigningFieldInput } from "@/lib/signing/requests"
import { scheduleSigningNotify } from "@/lib/signing/notify"
import { jsPdfBoxToPt } from "@/lib/signing/coords"
import { SYSTEM_REPORTS } from "@/lib/system-report-sign/registry"
import { syncGeneratedRecordForF14 } from "@/lib/iso/generated-records"
import {
  F14_SIGN_LOAI,
  F14_SIGN_MODUN,
  F14_SNAPSHOT_TABLE,
  isMissingF14Table,
  nextF14MaHoSo,
  requireF14ManageAccess,
  type F14SnapshotRow,
} from "@/lib/latex/f14-sign-server"

export const dynamic = "force-dynamic"

// POST — Gửi ký số 2 cấp Sổ theo dõi hóa chất đánh đông F14 (NMCB-QT01-F14):
// Bước 10: Người lập (ký) → Bước 20: Ban giám đốc (phê duyệt).
// Toạ độ khung ký lấy tự động từ `sign_boxes` lưu kèm snapshot (không cần kéo-thả vị trí).

type SendSignBody = {
  snapshotId: string
  nguoiLapId: string
  giamDocId: string
}

export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireF14ManageAccess(actor)
    const body = (await req.json()) as SendSignBody

    if (!body.snapshotId || !/^[0-9a-f-]{36}$/i.test(body.snapshotId)) {
      return NextResponse.json({ error: "Mã bản cứng F14 không hợp lệ." }, { status: 400 })
    }
    if (!body.nguoiLapId || !body.giamDocId) {
      return NextResponse.json({ error: "Vui lòng chọn đầy đủ Người lập và Ban giám đốc." }, { status: 400 })
    }
    if (body.nguoiLapId === body.giamDocId) {
      return NextResponse.json({ error: "Người lập và Ban giám đốc phải là 2 người khác nhau." }, { status: 400 })
    }

    const ap = await loadReportApprovers(actor, "storage.create", { nguoiLapScope: "nmcb_staff" })
    if (!ap.nguoiLap.some((p) => p.id === body.nguoiLapId)) {
      return NextResponse.json(
        { error: "Người lập được chọn không thuộc nhân viên Nhà máy chế biến (hoặc tài khoản đã khoá)." },
        { status: 400 },
      )
    }
    if (!ap.bgd.some((p) => p.id === body.giamDocId)) {
      return NextResponse.json({ error: "Người phê duyệt được chọn không thuộc Ban giám đốc." }, { status: 400 })
    }

    const sb = getSupabaseAdmin()
    const { data, error: snapErr } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .select("*")
      .eq("id", body.snapshotId)
      .eq("factory_id", actor.factoryId)
      .maybeSingle()

    if (snapErr) {
      if (isMissingF14Table(snapErr)) {
        return NextResponse.json(
          { error: "Chưa chạy migration 20261262_latex_chem_report_f14.sql." },
          { status: 400 },
        )
      }
      throw new Error(snapErr.message)
    }

    const snap = data as F14SnapshotRow | null
    if (!snap) {
      return NextResponse.json({ error: "Không tìm thấy bản cứng F14." }, { status: 404 })
    }
    if (snap.trang_thai === "da_phe_duyet") {
      return NextResponse.json({ error: "Bản cứng F14 này đã ký phê duyệt hoàn tất." }, { status: 409 })
    }
    if (snap.trang_thai === "cho_ky") {
      return NextResponse.json({ error: "Bản cứng F14 này đang trong luồng ký." }, { status: 409 })
    }
    if (!snap.sign_boxes?.roles) {
      return NextResponse.json(
        { error: "Bản cứng F14 thiếu toạ độ khung ký (`sign_boxes`) — vui lòng lập lại bản mới." },
        { status: 409 },
      )
    }

    // Nếu trước đó bị trả về ⇒ huỷ yêu cầu ký cũ đang luân chuyển trước khi tạo luồng mới
    if (snap.yeu_cau_ky_id) {
      const { data: oldYc } = await sb
        .from("yeu_cau_ky")
        .select("trang_thai")
        .eq("id", snap.yeu_cau_ky_id)
        .maybeSingle()
      if (oldYc?.trang_thai === "dang_luan_chuyen") {
        await cancelSigningRequest({ yeuCauId: snap.yeu_cau_ky_id, userId: actor.userId, isAdmin: true })
      }
    }

    const { data: blob, error: dlErr } = await sb.storage
      .from(snap.storage_bucket || "iso-documents")
      .download(snap.storage_path)
    if (dlErr || !blob) {
      throw new Error(dlErr?.message || "Không đọc được file PDF bản cứng từ Storage.")
    }
    const fileBytes = Buffer.from(await blob.arrayBuffer())

    const cfg = SYSTEM_REPORTS.latex_f14
    const userByRole: Record<string, string> = {
      nguoi_lap: body.nguoiLapId,
      giam_doc: body.giamDocId,
    }
    const signers = cfg.roles.map((role) => {
      const b = snap.sign_boxes!.roles[role.key]
      if (!b) throw new Error(`Bản cứng thiếu khung ký "${role.nhanChon}".`)
      const fields: SigningFieldInput[] = [
        { page: b.page, ...jsPdfBoxToPt(snap.sign_boxes!.pageHeightMm, b.chuKyBox), loai: "chu_ky", nhan: role.nhanChon },
        { page: b.page, ...jsPdfBoxToPt(snap.sign_boxes!.pageHeightMm, b.tenBox), loai: "ten", nhan: role.nhanChon },
      ]
      return { userId: userByRole[role.key], thuTu: role.thuTu, vaiTro: role.vaiTro, fields }
    })

    const maHoSo = await nextF14MaHoSo(actor.factoryId, snap.tu_ngay, snap.den_ngay)
    const { yeuCauId, notifyPlan } = await createSigningRequest({
      factoryId: actor.factoryId,
      modun: F14_SIGN_MODUN,
      loaiTaiLieu: F14_SIGN_LOAI,
      banGhiId: snap.id,
      maHoSo,
      nguoiTaoId: actor.userId,
      fileBytes,
      fileExt: "pdf",
      signers,
    })

    const { error: upErr } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .update({
        yeu_cau_ky_id: yeuCauId,
        trang_thai: "cho_ky",
        nguoi_lap_id: body.nguoiLapId,
        giam_doc_id: body.giamDocId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", snap.id)
    if (upErr) throw new Error(upErr.message)

    await syncGeneratedRecordForF14(snap.id)
    scheduleSigningNotify(notifyPlan)

    return NextResponse.json({ yeuCauId, maHoSo })
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    const customStatus = (err as { status?: number })?.status
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: customStatus || (auth !== 500 ? auth : 400) },
    )
  }
}
