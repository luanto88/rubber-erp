"use client";

// Màn quét + màn Lò sấy gọi máy chủ qua route /api/product/scan thay cho server action: Next.js chạy các server action của một
// máy NỐI TIẾP nhau, nên tra kiện từng phải đợi mọi lệnh tải lúc mở trang. Ở đây các lệnh chạy song song, và trang mở từ trước khi
// cập nhật app vẫn gọi được (mã server action đổi theo bản build).
import { getFreshAuthSession } from "@/lib/auth";

type Actions = typeof import("@/app/dashboard/product/confirm/actions");
type DryerActions = typeof import("@/app/dashboard/product/confirm/dryer-actions");
/** Phải khớp danh sách ở src/app/api/product/scan/route.ts */
export type ScanFns = Pick<Actions,
  | "resolveKienForConfirm" | "loadActiveNgansForFactory" | "checkOtherIncompleteLotsForCategory" | "checkIncompleteLotsForDay"
  | "loadShiftHistory" | "loadShiftLockStatus" | "loadShiftAttendanceStatus" | "loadFactoryShiftNames" | "loadUserChucVu"
  | "loadUserShiftAssignment" | "loadDrafts" | "loadConfirmOfflinePack"
  | "saveDraftKien" | "updateDraftKien" | "deleteDraft" | "editShiftHistoryEntry" | "deleteShiftHistoryEntry"> &
  Pick<DryerActions,
  | "syncDryer" | "runDryerOp" | "startDryer" | "cancelDryer" | "loadDryerKien" | "saveDryerKien" | "deleteLooseDraft"
  | "sendLooseDraft" | "loadDryerBrief" | "loadNlKiens" | "addNlBanh">;

async function call(fn: string, args: unknown[]): Promise<unknown> {
  const token = (await getFreshAuthSession())?.access_token ?? "";
  const res = await fetch("/api/product/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fn, args }),
  });
  const body = (await res.json()) as { data?: unknown; error?: string };
  if (!res.ok) throw new Error(body.error || "Không tới được máy chủ.");
  return body.data ?? null;
}

/** Không tới được máy chủ ⇒ fetch ném TypeError; máy chủ báo lỗi ⇒ Error kèm lý do. */
export const scanApi = new Proxy({} as ScanFns, {
  get: (_, fn: string) => (...args: unknown[]) => call(fn, args),
});
