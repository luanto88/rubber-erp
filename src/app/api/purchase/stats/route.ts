import { NextRequest, NextResponse } from "next/server"
import { resolveIsoActor, isoActorHasPermission, isoAuthErrorStatus } from "@/app/api/iso/_lib/iso-actor"
import { isBoPhan } from "@/lib/bo-phan"
import { normalizeIsoDate, isPurchaseRequestKind, type PurchaseStatus } from "@/lib/purchase/types"
import { STATS_DEFAULT_STATUSES, STATS_STATUS_OPTIONS } from "@/lib/purchase/stats"
import { loadPurchaseStats } from "@/lib/purchase/stats-server"

export const dynamic = "force-dynamic"

// GET /api/purchase/stats?from=&to=&bo_phan=a,b&kind=vat_tu,gia_cong&status=da_duyet,…
// Phạm vi: purchase.view_all / admin ⇒ toàn nhà máy; còn lại phiếu mình liên quan (gồm người lập nháp hộ).
export async function GET(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (!(await isoActorHasPermission(actor, ["purchase.view", "purchase.view_all"]))) {
      return NextResponse.json({ error: "Bạn không có quyền xem đề nghị mua" }, { status: 403 })
    }
    const canAll = actor.isAdmin || (await isoActorHasPermission(actor, ["purchase.view_all"]))
    const sp = req.nextUrl.searchParams
    const list = (k: string) => (sp.get(k) || "").split(",").map((v) => v.trim()).filter(Boolean)
    const statusRaw = list("status").filter((s): s is PurchaseStatus => (STATS_STATUS_OPTIONS as string[]).includes(s))
    const data = await loadPurchaseStats({
      factoryId: actor.factoryId,
      userId: actor.userId,
      scope: canAll ? "all" : "mine",
      from: normalizeIsoDate(sp.get("from")),
      to: normalizeIsoDate(sp.get("to")),
      boPhan: list("bo_phan").filter(isBoPhan),
      // 20261243 — ?nguon=NMCB,PHK; không truyền ⇒ mặc định NMCB (người dùng chốt); truyền rỗng ⇒ mọi nguồn.
      nguon: sp.has("nguon") ? list("nguon").map((v) => v.toUpperCase()) : ["NMCB"],
      kinds: list("kind").filter(isPurchaseRequestKind),
      statuses: sp.has("status") ? statusRaw : STATS_DEFAULT_STATUSES,
    })
    return NextResponse.json(data)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: isoAuthErrorStatus(err) })
  }
}
