"use client"

import { useState, type ReactNode } from "react"
import { FileText, PenLine } from "lucide-react"
import { SegmentedTabs } from "./segmented-tabs"
import { MobileSignBar } from "./mobile-sign-bar"
import type { SignAction } from "./sign-action-box"

/**
 * Khung trang chi tiết dùng chung (Doc-UI, GĐ2): cột tài liệu ~70% + bảng điều khiển ~30%.
 * Dưới `lg` chuyển sang tab "Tài liệu / Ký duyệt". Ẩn bằng `hidden`, KHÔNG unmount — giữ
 * nguyên state form/modal của trang.
 */
export function DetailSplitLayout({
  header,
  banners,
  document,
  inspector,
  defaultMobileTab = "info",
  mobileTab,
  onMobileTabChange,
  mobilePrimary,
  mobileDanger,
}: {
  /** Trả về / Từ chối ghim cạnh nút ký ở thanh đáy mobile (dùng `pickReturnAction(danger)`). */
  mobileDanger?: SignAction | null
  /** Nút ký chính nổi ở đáy trên mobile (cả 2 tab) — thường truyền đúng `primary` của SignActionBox. */
  mobilePrimary?: SignAction | null
  header?: ReactNode
  banners?: ReactNode
  document: ReactNode
  inspector: ReactNode
  defaultMobileTab?: "doc" | "info"
  /** Tuỳ chọn: điều khiển tab mobile từ trang (vd để biết khi nào mount khung xem PDF). */
  mobileTab?: "doc" | "info"
  onMobileTabChange?: (tab: "doc" | "info") => void
}) {
  const [innerTab, setInnerTab] = useState<"doc" | "info">(defaultMobileTab)
  const tab = mobileTab ?? innerTab
  const setTab = (t: "doc" | "info") => {
    if (mobileTab === undefined) setInnerTab(t)
    onMobileTabChange?.(t)
  }
  return (
    <div className="font-doc space-y-4">
      {header}
      {banners}
      <div className="lg:hidden">
        <SegmentedTabs
          fullWidth
          ariaLabel="Chuyển giữa tài liệu và ký duyệt"
          value={tab}
          onChange={setTab}
          items={[
            { key: "doc", label: "Tài liệu", icon: FileText },
            { key: "info", label: "Ký duyệt", icon: PenLine },
          ]}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(320px,3fr)] lg:items-start">
        <div className={`min-w-0 space-y-4 ${tab === "doc" ? "" : "hidden"} lg:block`}>{document}</div>
        <aside className={`min-w-0 space-y-4 lg:sticky lg:top-4 ${tab === "info" ? "" : "hidden"} lg:block`}>
          {inspector}
        </aside>
      </div>
      <MobileSignBar action={mobilePrimary} danger={mobileDanger} />
    </div>
  )
}
