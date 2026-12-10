import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoAuthErrorStatus, resolveIsoActor } from "../../../_lib/iso-actor"
import { canActorManageIsoItems } from "@/app/api/iso/distribute/_auth"
import type { IsoDistItemType } from "@/lib/iso-distribution"

export const dynamic = "force-dynamic"

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ recipientId: string }> },
) {
  try {
    const actor = await resolveIsoActor(req)
    const uid = actor.userId
    const actorFactoryId = actor.factoryId

    const { recipientId } = await params
    if (!recipientId) {
      return NextResponse.json({ error: "Thiếu recipientId" }, { status: 400 })
    }

    const sb = getSupabaseAdmin()

    type RecipRow = {
      id: string
      batch_id: string
      iso_document_id: string | null
      iso_form_instance_id: string | null
      iso_generated_record_id?: string | null
      item_type: string | null
      first_viewed_at: string | null
      first_downloaded_at: string | null
      recipient_user_id: string
      factory_id: string
    }
    let recipient: RecipRow | null = null

    const fullRes = await sb
      .from("iso_distribution_recipients")
      .select(
        "id, batch_id, iso_document_id, iso_form_instance_id, iso_generated_record_id, item_type, first_viewed_at, first_downloaded_at, recipient_user_id, factory_id",
      )
      .eq("id", recipientId)
      .maybeSingle()

    if (!fullRes.error) {
      recipient = (fullRes.data as unknown as RecipRow | null) ?? null
    } else {
      const fb = await sb
        .from("iso_distribution_recipients")
        .select(
          "id, batch_id, iso_document_id, iso_form_instance_id, item_type, first_viewed_at, first_downloaded_at, recipient_user_id, factory_id",
        )
        .eq("id", recipientId)
        .maybeSingle()
      recipient = (fb.data as unknown as RecipRow | null) ?? null
    }

    if (!recipient || recipient.factory_id !== actorFactoryId) {
      return NextResponse.json({ error: "Không tìm thấy bản ghi" }, { status: 404 })
    }

    const itemType: IsoDistItemType =
      recipient.item_type === "system" || recipient.iso_generated_record_id
        ? "system"
        : recipient.item_type === "form" || recipient.iso_form_instance_id
          ? "form"
          : "document"
    const itemId =
      itemType === "system"
        ? recipient.iso_generated_record_id
        : itemType === "form"
          ? recipient.iso_form_instance_id
          : recipient.iso_document_id

    const [{ data: batch }, perm] = await Promise.all([
      sb.from("iso_distribution_batches").select("distributed_by").eq("id", recipient.batch_id).maybeSingle(),
      itemId ? canActorManageIsoItems(actor, itemType, [itemId]) : Promise.resolve({ allowed: actor.isAdmin, isGlobalDistributor: actor.isAdmin }),
    ])

    const isDistributor = batch && (batch.distributed_by as string) === uid
    if (!actor.isAdmin && !isDistributor && !perm.allowed) {
      return NextResponse.json({ error: "Không có quyền thu hồi phân phối này" }, { status: 403 })
    }

    // Admin được thu hồi mọi lúc; người khác chỉ thu hồi được nếu chưa xem & chưa tải.
    if (!actor.isAdmin && (recipient.first_viewed_at || recipient.first_downloaded_at)) {
      return NextResponse.json(
        { error: "Không thể thu hồi: người dùng đã xem hoặc đã tải tài liệu này rồi." },
        { status: 409 },
      )
    }

    const { error: deleteErr } = await sb
      .from("iso_distribution_recipients")
      .delete()
      .eq("id", recipientId)
      .eq("factory_id", actorFactoryId)

    if (deleteErr) {
      return NextResponse.json({ error: deleteErr.message }, { status: 500 })
    }

    // Xóa thông báo phân phối của đúng tài liệu/hồ sơ này (vá lỗi cũ xóa toàn bộ thông báo phan_phoi của user).
    if (itemId) {
      await sb
        .from("notifications")
        .delete()
        .eq("user_id", recipient.recipient_user_id)
        .eq("doc_id", itemId)
        .in("type", ["phan_phoi", "iso_nhac_nho"])
        .eq("factory_id", actorFactoryId)
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi server" },
      { status: isoAuthErrorStatus(err) },
    )
  }
}
