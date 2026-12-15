"use client"

import { Inbox } from "lucide-react"
import { IsoShell } from "@/app/dashboard/iso/_components/iso-shell"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { PageBackgroundMotif } from "@/app/dashboard/_components/page-background-motif"
import { MyDistributionsView } from "@/app/dashboard/_components/my-distributions-view"

/**
 * "Được phân phối cho tôi" (2026-12-15) — thay redirect cũ sang tab Phân phối (chỉ chứa tài liệu gốc).
 * Gộp tài liệu ISO, hồ sơ thực hiện, phiếu hệ thống và văn bản nội bộ được giao cho người đăng nhập.
 * Route giữ nguyên để link cũ trong email / Telegram vẫn chạy.
 */
export default function MyDistributionsPage() {
  return (
    <IsoShell>
      <div className="space-y-4">
        <PageBackgroundMotif theme="rubber" />
        <PageHeaderBanner
          title="Được phân phối cho tôi"
          subtitle="Tài liệu ISO, hồ sơ, phiếu hệ thống và văn bản nội bộ được giao cho bạn — kèm người phân phối, vai trò và hạn xử lý"
          theme="rubber"
          icon={Inbox}
          collapsible={true}
          storageKey="banner_collapsed_iso_kho"
        />
        <MyDistributionsView />
      </div>
    </IsoShell>
  )
}
