import { createHash, randomUUID } from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { syncGeneratedRecordForF14 } from "@/lib/iso/generated-records"
import type { SnapshotSignBoxes } from "@/lib/system-report-sign/registry"
import { F14_DOC_CODE, f14PdfFileName } from "@/lib/latex/f14-model"
import {
  F14_SNAPSHOT_BUCKET,
  F14_SNAPSHOT_TABLE,
  isMissingF14Table,
  requireF14ManageAccess,
  requireF14ViewAccess,
  type F14SnapshotRow,
} from "@/lib/latex/f14-sign-server"

export const dynamic = "force-dynamic"

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

// GET — Danh sách lịch sử các kỳ Sổ theo dõi hóa chất đánh đông F14 đã lập / gửi ký.
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireF14ViewAccess(actor)
    const sb = getSupabaseAdmin()

    const { data, error } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .select("*")
      .eq("factory_id", actor.factoryId)
      .order("created_at", { ascending: false })
      .limit(100)

    if (error) {
      if (isMissingF14Table(error)) {
        return NextResponse.json({ rows: [], unavailable: true })
      }
      throw new Error(error.message)
    }

    const rows = (data || []) as F14SnapshotRow[]
    const userIds = [
      ...new Set(
        rows.flatMap((r) => [r.nguoi_lap_id, r.giam_doc_id, r.created_by]).filter((v): v is string => !!v),
      ),
    ]
    const ycIds = rows.map((r) => r.yeu_cau_ky_id).filter((v): v is string => !!v)

    const [profRes, kyRes, ycRes] = await Promise.all([
      userIds.length
        ? sb.from("profiles").select("id,full_name,username").in("id", userIds)
        : Promise.resolve({ data: [] as { id: string; full_name: string | null; username: string | null }[] }),
      ycIds.length
        ? sb.from("nguoi_ky").select("yeu_cau_id,user_id,thu_tu,trang_thai").in("yeu_cau_id", ycIds)
        : Promise.resolve({ data: [] as { yeu_cau_id: string; user_id: string; thu_tu: number; trang_thai: string }[] }),
      ycIds.length
        ? sb.from("yeu_cau_ky").select("id,trang_thai,tra_ve_ly_do").in("id", ycIds)
        : Promise.resolve({ data: [] as { id: string; trang_thai: string; tra_ve_ly_do: string | null }[] }),
    ])

    const nameMap = new Map<string, string>()
    for (const p of (profRes.data || []) as { id: string; full_name: string | null; username: string | null }[]) {
      nameMap.set(p.id, (p.full_name || p.username || "—").trim())
    }

    const byYc = new Map<string, { user_id: string; thu_tu: number; trang_thai: string }[]>()
    for (const k of (kyRes.data || []) as { yeu_cau_id: string; user_id: string; thu_tu: number; trang_thai: string }[]) {
      const arr = byYc.get(k.yeu_cau_id) || []
      arr.push(k)
      byYc.set(k.yeu_cau_id, arr)
    }

    const ycMap = new Map<string, { trang_thai: string; tra_ve_ly_do: string | null }>()
    for (const y of (ycRes.data || []) as { id: string; trang_thai: string; tra_ve_ly_do: string | null }[]) {
      ycMap.set(y.id, y)
    }

    const myTurn = new Set<string>()
    for (const [ycId, ks] of byYc) {
      const yc = ycMap.get(ycId)
      if (!yc || yc.trang_thai !== "dang_luan_chuyen") continue
      const mine = ks.find((k) => k.user_id === actor.userId && k.trang_thai !== "da_ky")
      if (mine && !ks.some((k) => k.thu_tu < mine.thu_tu && k.trang_thai !== "da_ky")) {
        myTurn.add(ycId)
      }
    }

    const decorated = rows.map((r) => ({
      ...r,
      nguoi_lap_ten: r.nguoi_lap_id ? nameMap.get(r.nguoi_lap_id) || null : r.created_by ? nameMap.get(r.created_by) || null : null,
      giam_doc_ten: r.giam_doc_id ? nameMap.get(r.giam_doc_id) || null : null,
      tra_ve_ly_do: r.yeu_cau_ky_id ? ycMap.get(r.yeu_cau_ky_id)?.tra_ve_ly_do || null : null,
      toi_luot_ky: !!r.yeu_cau_ky_id && myTurn.has(r.yeu_cau_ky_id),
    }))

    return NextResponse.json({ rows: decorated, unavailable: false })
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    const customStatus = (err as { status?: number })?.status
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: customStatus || (auth !== 500 ? auth : 500) },
    )
  }
}

type CreateBody = {
  tuNgay: string
  denNgay: string
  boLoc?: Record<string, unknown>
  tongHo: number
  tongQkKg: number
  fileName?: string
  pdfBase64: string
  signBoxes: SnapshotSignBoxes | null
}

// POST — Lưu bản cứng PDF F14 lên bucket `iso-documents` và ghi bảng `latex_chem_report_snapshots`.
export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    await requireF14ManageAccess(actor)
    const body = (await req.json()) as CreateBody

    if (!ISO_DAY.test(body.tuNgay || "") || !ISO_DAY.test(body.denNgay || "")) {
      return NextResponse.json({ error: "Khoảng ngày không hợp lệ." }, { status: 400 })
    }
    if (body.denNgay < body.tuNgay) {
      return NextResponse.json({ error: "Đến ngày không được nhỏ hơn Từ ngày." }, { status: 400 })
    }
    if (!body.pdfBase64 || typeof body.pdfBase64 !== "string") {
      return NextResponse.json({ error: "Thiếu dữ liệu PDF bản cứng." }, { status: 400 })
    }

    const pdfBytes = Buffer.from(body.pdfBase64, "base64")
    if (pdfBytes.length < 100 || pdfBytes.length > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "Dung lượng file PDF không hợp lệ." }, { status: 400 })
    }

    const sb = getSupabaseAdmin()
    const snapshotId = randomUUID()
    const fileName = (body.fileName || f14PdfFileName(body.tuNgay, body.denNgay)).trim()
    const storagePath = `latex-f14/${actor.factoryId}/${body.tuNgay}_${body.denNgay}/${snapshotId}.pdf`
    const sha256 = createHash("sha256").update(pdfBytes).digest("hex")

    const { error: upErr } = await sb.storage
      .from(F14_SNAPSHOT_BUCKET)
      .upload(storagePath, pdfBytes, { contentType: "application/pdf", upsert: false })
    if (upErr) {
      throw new Error(`Không tải được bản cứng PDF lên Storage: ${upErr.message}`)
    }

    const { data: inserted, error: insErr } = await sb
      .from(F14_SNAPSHOT_TABLE)
      .insert({
        id: snapshotId,
        factory_id: actor.factoryId,
        ma_tai_lieu: F14_DOC_CODE,
        tu_ngay: body.tuNgay,
        den_ngay: body.denNgay,
        bo_loc: body.boLoc || {},
        tong_ho: Math.max(0, Math.round(Number(body.tongHo || 0))),
        tong_qk_kg: Math.round(Number(body.tongQkKg || 0) * 100) / 100,
        storage_bucket: F14_SNAPSHOT_BUCKET,
        storage_path: storagePath,
        file_name: fileName,
        sha256,
        sign_boxes: body.signBoxes || null,
        trang_thai: "chua_gui_ky",
        created_by: actor.userId,
      })
      .select("*")
      .single()

    if (insErr) {
      await sb.storage.from(F14_SNAPSHOT_BUCKET).remove([storagePath])
      if (isMissingF14Table(insErr)) {
        return NextResponse.json(
          { error: "Chưa chạy migration 20261262_latex_chem_report_f14.sql trên Supabase." },
          { status: 400 },
        )
      }
      throw new Error(insErr.message)
    }

    await syncGeneratedRecordForF14(snapshotId)
    return NextResponse.json({ snapshot: inserted })
  } catch (err) {
    const auth = isoAuthErrorStatus(err)
    const customStatus = (err as { status?: number })?.status
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: customStatus || (auth !== 500 ? auth : 400) },
    )
  }
}
