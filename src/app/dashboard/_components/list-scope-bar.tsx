"use client"

import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"

export type ListScope = "mine" | "all"

/**
 * Thanh phạm vi danh sách "Của tôi | Tất cả" (GĐ9, 2026-11-30). Người có quyền xem tất cả thấy
 * toggle; người không có chỉ thấy dòng chú thích phạm vi. Chỉ lọc ở giao diện.
 */
export function ListScopeBar({
  canViewAll,
  value,
  onChange,
  mineHint,
  allHint,
}: {
  canViewAll: boolean
  value: ListScope
  onChange: (v: ListScope) => void
  /** Câu giải thích "Của tôi" gồm những gì. */
  mineHint: string
  allHint?: string
}) {
  const scope: ListScope = canViewAll ? value : "mine"
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {canViewAll && (
        <SegmentedTabs<ListScope>
          size="sm"
          items={[
            { key: "mine", label: "Của tôi" },
            { key: "all", label: "Tất cả" },
          ]}
          value={scope}
          onChange={onChange}
          ariaLabel="Phạm vi danh sách"
        />
      )}
      <span className="text-[12px] text-slate-500">
        {scope === "mine" ? mineHint : allHint || "Đang hiện tất cả trong nhà máy"}
      </span>
    </div>
  )
}
