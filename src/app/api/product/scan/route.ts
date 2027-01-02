import { NextResponse } from "next/server"
import * as A from "@/app/dashboard/product/confirm/actions"
import * as D from "@/app/dashboard/product/confirm/dryer-actions"
import { assertProductAccess, PRODUCT_CREATE_PERMISSIONS } from "@/app/dashboard/product/confirm/report-access"
import type { ScanFns } from "@/app/dashboard/product/confirm/scan-api"

export const maxDuration = 60

/** Hàm chỉ đọc, bản thân không tự xác thực; tham số đầu là nhà máy ⇒ route kiểm quyền */
const OPEN = {
  resolveKienForConfirm: A.resolveKienForConfirm,
  loadActiveNgansForFactory: A.loadActiveNgansForFactory,
  checkOtherIncompleteLotsForCategory: A.checkOtherIncompleteLotsForCategory,
  checkIncompleteLotsForDay: A.checkIncompleteLotsForDay,
  loadShiftLockStatus: A.loadShiftLockStatus,
  loadFactoryShiftNames: A.loadFactoryShiftNames,
  loadUserChucVu: A.loadUserChucVu,
  loadUserShiftAssignment: A.loadUserShiftAssignment,
}
/** Hàm tự kiểm token trong tham số */
const GUARDED = {
  loadShiftHistory: A.loadShiftHistory,
  loadShiftAttendanceStatus: A.loadShiftAttendanceStatus,
  loadDrafts: A.loadDrafts,
  saveDraftKien: A.saveDraftKien,
  updateDraftKien: A.updateDraftKien,
  deleteDraft: A.deleteDraft,
  editShiftHistoryEntry: A.editShiftHistoryEntry,
  deleteShiftHistoryEntry: A.deleteShiftHistoryEntry,
  loadConfirmOfflinePack: A.loadConfirmOfflinePack,
  syncDryer: D.syncDryer,
  runDryerOp: D.runDryerOp,
  startDryer: D.startDryer,
  cancelDryer: D.cancelDryer,
  loadDryerKien: D.loadDryerKien,
  saveDryerKien: D.saveDryerKien,
  deleteLooseDraft: D.deleteLooseDraft,
  sendLooseDraft: D.sendLooseDraft,
  loadDryerBrief: D.loadDryerBrief,
  loadNlKiens: D.loadNlKiens,
  addNlBanh: D.addNlBanh,
}
const FNS: ScanFns = { ...OPEN, ...GUARDED }

/** POST { fn, args } — đường gọi song song cho màn quét thành phẩm và màn Lò sấy (xem scan-api.ts). */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { fn?: string; args?: unknown[] } | null
  const fn = body?.fn ?? ""
  const args = body?.args
  if (!Object.hasOwn(FNS, fn) || !Array.isArray(args)) return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 })
  try {
    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null
    const run = FNS[fn as keyof ScanFns] as (...a: unknown[]) => Promise<unknown>
    const [data] = await Promise.all([
      run(...args),
      Object.hasOwn(OPEN, fn) ? assertProductAccess(token, String(args[0] ?? ""), PRODUCT_CREATE_PERMISSIONS, "quét thành phẩm") : null,
    ])
    return NextResponse.json({ data: data ?? null })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi không xác định." }, { status: 500 })
  }
}
