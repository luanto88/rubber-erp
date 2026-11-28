"use client"

// C8 — tab "Phân tích thao tác" (admin | attendance.audit). Rule 31 mục C8.
// Thẻ con "Thao tác" (B2: dồn cuối tháng, nhập trễ) + "Thiết bị & nghi vấn" (B1).

import { useState } from "react"
import { Activity, MonitorSmartphone } from "lucide-react"
import { SegmentedTabs } from "../../_components/doc-ui/segmented-tabs"
import { ActivityOpsView } from "./activity-ops-view"
import { DeviceAuditView } from "./device-audit-view"

export function ActivityAnalysis({ factoryId }: { factoryId: string }) {
  const [sub, setSub] = useState<"ops" | "device">("ops")
  return (
    <div className="space-y-4">
      <SegmentedTabs
        size="sm"
        ariaLabel="Phân tích thao tác"
        value={sub}
        onChange={setSub}
        items={[
          { key: "ops", label: "Thao tác", icon: Activity },
          { key: "device", label: "Thiết bị & nghi vấn", icon: MonitorSmartphone },
        ]}
      />
      {sub === "ops" ? <ActivityOpsView factoryId={factoryId} /> : <DeviceAuditView factoryId={factoryId} />}
    </div>
  )
}
