"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { IsoShell } from "@/app/dashboard/iso/_components/iso-shell"

/**
 * Kho của tôi đã hợp nhất vào tab "Phân phối" (có bộ lọc nhanh "Phân phối cho tôi") của Tài liệu ISO
 * để đồng bộ kiến trúc hiển thị với Văn bản nội bộ. Giữ route cũ redirect mềm để không hỏng link trong
 * email / thông báo Telegram trước đây.
 */
export default function KhoRedirectPage() {
  const router = useRouter()

  useEffect(() => {
    router.replace("/dashboard/iso/documents?tab=distribution&mine=1")
  }, [router])

  return (
    <IsoShell>
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
        <Loader2 size={16} className="animate-spin" />
        Đang chuyển tới mục Phân phối tài liệu ISO...
      </div>
    </IsoShell>
  )
}
