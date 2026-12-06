import { isoActorHasPermission, type IsoActor } from "@/app/api/iso/_lib/iso-actor"

export const PRODUCT_REPORT_SIGN_PERMISSION = "product.report_daily"

class ForbiddenError extends Error {
  status = 403
}

/** Gửi ký F11/F12 = quyền lập báo cáo ngày (product.report_daily) hoặc admin. */
export async function requireReportSign(actor: IsoActor) {
  if (!(await isoActorHasPermission(actor, [PRODUCT_REPORT_SIGN_PERMISSION]))) {
    throw new ForbiddenError("Bạn không có quyền lập / gửi ký báo cáo ngày (product.report_daily).")
  }
}

/** Xem trạng thái ký: xem Thành phẩm hoặc lập báo cáo ngày. */
export async function requireReportView(actor: IsoActor) {
  if (!(await isoActorHasPermission(actor, ["product.view", PRODUCT_REPORT_SIGN_PERMISSION, "product.approve_shift"]))) {
    throw new ForbiddenError("Bạn không có quyền xem Thành phẩm.")
  }
}

export function errorStatus(err: unknown, fallback = 400): number {
  const s = (err as { status?: number } | null)?.status
  return typeof s === "number" ? s : fallback
}

export function isDay(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
}
