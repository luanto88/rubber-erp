"use client"

// Ô "Duyệt sản lượng ngày" (GĐ8b): badge + nút cùng 1 hàng, dòng 2 "✓ Tên giờ". Dùng ở danh sách + trang chi tiết ngày.

import { useState } from "react"
import { Check, CircleCheck, Loader2, Undo2 } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hasPermission, type SessionUser } from "@/lib/auth"
import { approvalStampText, type ApprovalStamp } from "@/lib/pdf-approval-stamp"
import { approveOutputDay, unapproveOutputDay } from "@/lib/output-approval"
import { formatDateDisplay } from "@/lib/date-utils"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"

export function canApproveOutputDay(user: SessionUser | null): boolean {
  return user?.role === "admin" || hasPermission(user, "output.phe_duyet")
}

export function OutputDayApprovalCell({
  ngay,
  approval,
  currentUser,
  onChanged,
  onError,
}: {
  ngay: string
  approval: ApprovalStamp | null
  currentUser: SessionUser | null
  onChanged: () => void
  onError: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [unapproveOpen, setUnapproveOpen] = useState(false)
  const isAdmin = currentUser?.role === "admin"
  const btn = "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11.5px] font-bold transition-colors disabled:opacity-50"

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
      onChanged()
      return true
    } catch (error) {
      onError(error instanceof Error ? error.message : "Không thực hiện được.")
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-nowrap items-center gap-1">
        <StatusBadge tone={approval ? "valid" : "draft"} label={approval ? "Đã duyệt SL" : "Chưa duyệt"} size="xs" />
        {!approval && canApproveOutputDay(currentUser) && (
          <button type="button" disabled={busy} onClick={() => void run(() => approveOutputDay(supabase, ngay))}
            title="Duyệt sản lượng ngày — khoá thêm / sửa / xoá / import và khối lượng phiếu điều xe ngày này"
            className={`${btn} border-brand-600 bg-brand-600 text-white hover:bg-brand-700`}>
            {busy ? <Loader2 size={12} className="animate-spin"/> : <CircleCheck size={12}/>} Duyệt SL
          </button>
        )}
        {approval && isAdmin && (
          <button type="button" disabled={busy} onClick={() => setUnapproveOpen(true)}
            className={`${btn} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}>
            <Undo2 size={12}/> Huỷ duyệt
          </button>
        )}
      </div>
      {approval && (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
          <Check size={12} className="shrink-0 text-emerald-600" strokeWidth={3}/>
          <span className="whitespace-nowrap">{approvalStampText(approval).replace(/^Phiếu được duyệt bởi /, "")}</span>
        </span>
      )}
      {unapproveOpen && (
        <ReasonConfirmDialog
          title="Huỷ duyệt sản lượng ngày"
          subtitle={`Ngày ${formatDateDisplay(ngay) || ngay}`}
          points={["Mở lại thêm / sửa / xoá / import sản lượng ngày này.", "Khối lượng trên phiếu điều xe ngày này lại được ghi ngược.", "Dấu “Phiếu được duyệt bởi …” bị gỡ khỏi PDF."]}
          confirmLabel="Huỷ duyệt"
          busy={busy}
          onCancel={() => setUnapproveOpen(false)}
          onConfirm={(reason) => {
            void run(() => unapproveOutputDay(supabase, ngay, reason)).then((ok) => { if (ok) setUnapproveOpen(false) })
          }}
        />
      )}
    </div>
  )
}
