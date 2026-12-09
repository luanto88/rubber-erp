import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { loadReportApprovers } from "@/app/api/_lib/report-approvers"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { cancelSigningRequest, createSigningRequest, type SigningFieldInput } from "@/lib/signing/requests"
import { scheduleSigningNotify } from "@/lib/signing/notify"
import { jsPdfBoxToPt } from "@/lib/signing/coords"
import { SYSTEM_REPORTS } from "@/lib/system-report-sign/registry"
import {
  REPORT_SNAPSHOT_BUCKET,
  computeDayLocks,
  loadCurrentSnapshots,
} from "@/app/dashboard/product/confirm/report-snapshots-core"
import {
  PRODUCT_SIGN_MODUN,
  PRODUCT_SIGN_TABLE,
  isMissingProductSignTable,
  loaiTaiLieuOf,
  nextProductMaHoSo,
  type ProductSignRow,
} from "@/lib/product-report-sign/server"
import { PRODUCT_REPORT_SIGN_PERMISSION, errorStatus, isDay, requireReportSign } from "../_access"
import { syncGeneratedRecordForProductSnapshot } from "@/lib/iso/generated-records"

export const dynamic = "force-dynamic"

// POST — Gửi ký F11 / F12 của 1 ngày (GĐ4, 2026-12-06): Người lập (10, ký) → Giám đốc (20, phê duyệt).
// PDF = BẢN CỨNG hiện hành tải từ bucket (không nhận file từ client), khung ký = sign_boxes lưu kèm bản cứng.
// Gửi lại sau Trả về: huỷ yêu cầu cũ, tạo mới.

type Body = { ngay: string; kind: "F11" | "F12"; nguoiLapId: string; giamDocId: string }

export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireReportSign(actor)
    const body = (await req.json()) as Body
    if (!isDay(body.ngay)) return NextResponse.json({ error: "Ngày không hợp lệ" }, { status: 400 })
    if (body.kind !== "F11" && body.kind !== "F12") return NextResponse.json({ error: "Loại phiếu không hợp lệ" }, { status: 400 })
    if (!body.nguoiLapId || !body.giamDocId) return NextResponse.json({ error: "Chưa chọn Người lập hoặc Giám đốc" }, { status: 400 })
    if (body.nguoiLapId === body.giamDocId) return NextResponse.json({ error: "Người lập và Giám đốc phải là 2 người khác nhau" }, { status: 400 })

    const cfg = SYSTEM_REPORTS[loaiTaiLieuOf(body.kind)]
    const fid = actor.factoryId
    const locks = await computeDayLocks(fid, body.ngay)
    if (!locks.fullyLocked) {
      return NextResponse.json({ error: "Ngày này chưa phê duyệt đủ các ca — chưa có bản cứng để ký." }, { status: 409 })
    }
    const { rows } = await loadCurrentSnapshots(fid, body.ngay, locks.lockIds)
    const snap = rows[body.kind]
    if (!snap) {
      return NextResponse.json({ error: `Chưa có bản cứng ${cfg.maTaiLieu} — mở "Báo cáo ngày" để lập trước.` }, { status: 409 })
    }
    if (!snap.sign_boxes?.roles) {
      return NextResponse.json(
        { error: "Bản cứng này tạo trước khi có khung ký — muốn ký, admin hủy phê duyệt 1 ca rồi phê duyệt lại để tạo bản mới." },
        { status: 409 },
      )
    }

    const ap = await loadReportApprovers(actor, PRODUCT_REPORT_SIGN_PERMISSION, { nguoiLapScope: "nmcb_staff" })
    if (!ap.nguoiLap.some((p) => p.id === body.nguoiLapId)) {
      return NextResponse.json({ error: "Người lập được chọn không thuộc nhân viên Nhà máy chế biến (hoặc tài khoản đã khoá)" }, { status: 400 })
    }
    if (!ap.bgd.some((p) => p.id === body.giamDocId)) {
      return NextResponse.json({ error: "Người được chọn không thuộc Ban giám đốc" }, { status: 400 })
    }

    const supabase = getSupabaseAdmin()
    const { data: existing, error: exErr } = await supabase
      .from(PRODUCT_SIGN_TABLE)
      .select("id,trang_thai,yeu_cau_ky_id")
      .eq("snapshot_id", snap.id)
      .in("trang_thai", ["cho_ky", "tra_ve", "da_ky"])
    if (exErr) {
      if (isMissingProductSignTable(exErr)) {
        return NextResponse.json({ error: "Chưa chạy migration 20261246_product_report_signing.sql." }, { status: 400 })
      }
      throw new Error(exErr.message)
    }
    const old = (existing || []) as Pick<ProductSignRow, "id" | "trang_thai" | "yeu_cau_ky_id">[]
    if (old.some((r) => r.trang_thai === "da_ky")) return NextResponse.json({ error: "Phiếu này đã ký xong." }, { status: 409 })
    if (old.some((r) => r.trang_thai === "cho_ky")) return NextResponse.json({ error: "Phiếu này đang trong luồng ký." }, { status: 409 })
    for (const r of old) {
      const { data: yc } = await supabase.from("yeu_cau_ky").select("trang_thai").eq("id", r.yeu_cau_ky_id).maybeSingle()
      if (yc?.trang_thai === "dang_luan_chuyen") {
        await cancelSigningRequest({ yeuCauId: r.yeu_cau_ky_id, userId: actor.userId, isAdmin: true })
      }
      await supabase.from(PRODUCT_SIGN_TABLE).update({ trang_thai: "huy", huy_ly_do: "Gửi ký lại", cap_nhat_luc: new Date().toISOString() }).eq("id", r.id)
    }

    const { data: blob, error: dlErr } = await supabase.storage.from(REPORT_SNAPSHOT_BUCKET).download(snap.storage_path)
    if (dlErr || !blob) throw new Error(dlErr?.message || "Không đọc được bản cứng.")
    const fileBytes = Buffer.from(await blob.arrayBuffer())

    const userByRole: Record<string, string> = { nguoi_lap: body.nguoiLapId, giam_doc: body.giamDocId }
    const signers = cfg.roles.map((role) => {
      const b = snap.sign_boxes!.roles[role.key]
      if (!b) throw new Error(`Bản cứng thiếu khung ký "${role.nhanChon}".`)
      const fields: SigningFieldInput[] = [
        { page: b.page, ...jsPdfBoxToPt(snap.sign_boxes!.pageHeightMm, b.chuKyBox), loai: "chu_ky", nhan: role.nhanChon },
        { page: b.page, ...jsPdfBoxToPt(snap.sign_boxes!.pageHeightMm, b.tenBox), loai: "ten", nhan: role.nhanChon },
      ]
      return { userId: userByRole[role.key], thuTu: role.thuTu, vaiTro: role.vaiTro, fields }
    })

    const maHoSo = await nextProductMaHoSo(fid, body.ngay, body.kind)
    const { yeuCauId, notifyPlan } = await createSigningRequest({
      factoryId: fid,
      modun: PRODUCT_SIGN_MODUN,
      loaiTaiLieu: cfg.loai,
      banGhiId: snap.id,
      maHoSo,
      nguoiTaoId: actor.userId,
      fileBytes,
      fileExt: "pdf",
      signers,
    })
    const { error: insErr } = await supabase.from(PRODUCT_SIGN_TABLE).insert({
      factory_id: fid,
      snapshot_id: snap.id,
      ngay_sx: body.ngay,
      loai: body.kind,
      yeu_cau_ky_id: yeuCauId,
      trang_thai: "cho_ky",
      nguoi_lap_id: body.nguoiLapId,
      giam_doc_id: body.giamDocId,
      gui_ky_boi: actor.userId,
    })
    if (insErr) return NextResponse.json({ error: insErr.message }, { status: 400 })
    await syncGeneratedRecordForProductSnapshot(snap.id)
    scheduleSigningNotify(notifyPlan)
    return NextResponse.json({ yeuCauId })
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: auth !== 500 ? auth : errorStatus(err, 400) })
  }
}
