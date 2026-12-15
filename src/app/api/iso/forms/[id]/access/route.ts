import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import {
  canActorViewFormInstance,
  FORM_INSTANCE_ACCESS_COLS,
  type FormInstanceAccessRow,
} from "@/app/api/iso/_lib/form-instance-access"

export const dynamic = "force-dynamic"

/** GET — người gọi có được xem hồ sơ thực hiện này không (quy tắc thống nhất 2026-12-15). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await resolveIsoActor(req)
    const { id } = await params
    const { data, error } = await getSupabaseAdmin()
      .from("iso_form_instances")
      .select(FORM_INSTANCE_ACCESS_COLS)
      .eq("id", id)
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) return NextResponse.json({ canView: false }, { status: 404 })
    const canView = await canActorViewFormInstance(actor, data as unknown as FormInstanceAccessRow)
    return NextResponse.json({ canView })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
