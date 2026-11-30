"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Undo2 } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { authFetch } from "@/lib/auth-fetch"
import type { SignAction } from "@/app/dashboard/_components/doc-ui/sign-action-box"
import { ReasonConfirmDialog } from "@/app/dashboard/_components/reason-confirm-dialog"

type SignerRow = { user_id: string; thu_tu: number; trang_thai: string }

/**
 * Nút "Trả về" ngay ở trang chi tiết (GĐ7) — không cần mở màn ký `/dashboard/ky/[id]`.
 * Điều kiện mirror ĐÚNG `canReturn` của màn ký (`ky/[id]/page.tsx`): yêu cầu đang luân chuyển,
 * tôi có tên trong luồng, CHƯA ký, và có người ký trước tôi (thu_tu nhỏ hơn) đã ký.
 * Backend `returnSigningRequest` (POST /api/signing/return-request) kiểm lại đủ điều kiện, route đã
 * tự đồng bộ Đề nghị mua / Định mức / Báo cáo kho. RLS `nguoi_ky_select` cho người tham gia đọc mọi dòng.
 */
export function useSigningReturn({
  yeuCauId,
  userId,
  onReturned,
}: {
  yeuCauId: string | null | undefined
  userId: string | null | undefined
  onReturned: () => void
}): { canReturn: boolean; action: SignAction | null; dialog: ReactNode } {
  const [canReturn, setCanReturn] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setCanReturn(false)
    if (!yeuCauId || !userId) return
    void (async () => {
      const [ycRes, nkRes] = await Promise.all([
        supabase.from("yeu_cau_ky").select("trang_thai").eq("id", yeuCauId).maybeSingle(),
        supabase.from("nguoi_ky").select("user_id, thu_tu, trang_thai").eq("yeu_cau_id", yeuCauId),
      ])
      if (!alive || ycRes.error || nkRes.error) return
      if ((ycRes.data as { trang_thai?: string } | null)?.trang_thai !== "dang_luan_chuyen") return
      const rows = (nkRes.data || []) as SignerRow[]
      const mine = rows.find((r) => r.user_id === userId)
      if (!mine || mine.trang_thai === "da_ky") return
      setCanReturn(rows.some((r) => r.thu_tu < mine.thu_tu && r.trang_thai === "da_ky"))
    })()
    return () => {
      alive = false
    }
  }, [yeuCauId, userId, reloadKey])

  const confirm = useCallback(
    async (reason: string) => {
      if (!yeuCauId) return
      const lyDo = reason.trim()
      if (!lyDo) {
        setError("Vui lòng nhập lý do trả về")
        return
      }
      setBusy(true)
      setError("")
      try {
        const res = await authFetch("/api/signing/return-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ yeuCauId, lyDo }),
        })
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) {
          setError(json.error || "Không trả về được, vui lòng thử lại")
          return
        }
        setOpen(false)
        setReloadKey((k) => k + 1)
        onReturned()
      } catch {
        setError("Không thể kết nối máy chủ, vui lòng thử lại")
      } finally {
        setBusy(false)
      }
    },
    [yeuCauId, onReturned],
  )

  const action: SignAction | null = canReturn
    ? {
        key: "tra-ve",
        label: "Trả về",
        icon: <Undo2 size={14} />,
        title: "Trả về cho người ký trước sửa & ký lại",
        onClick: () => {
          setError("")
          setOpen(true)
        },
        disabled: busy,
      }
    : null

  const dialog = open ? (
    <ReasonConfirmDialog
      title="Trả về hồ sơ"
      subtitle="Người ký trước sẽ nhận thông báo kèm lý do để sửa và ký lại."
      points={[
        "Chữ ký của người ký trước bị huỷ, hồ sơ chờ họ ký lại.",
        "Bạn ký sau khi họ đã ký lại.",
        ...(error ? [<span key="err" className="font-bold text-red-600">{error}</span>] : []),
      ]}
      reasonLabel="Lý do trả về"
      reasonPlaceholder="Nêu rõ cần sửa gì…"
      requireReason
      confirmLabel="Trả về"
      busyLabel="Đang trả về..."
      busy={busy}
      onConfirm={(r) => void confirm(r)}
      onCancel={() => {
        if (!busy) setOpen(false)
      }}
    />
  ) : null

  return { canReturn, action, dialog }
}
