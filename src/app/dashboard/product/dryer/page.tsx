"use client";

import { useEffect, useState } from "react";
import { getActiveFactoryId, hasPermission, hydrateActiveSession } from "@/lib/auth";
import { DryerLiveView } from "./_components/live-view";

/** Màn Lò sấy Mủ tạp: chỉ xem, điện thoại phủ kín màn hình nằm ngang. Điều khiển lò ở màn quét QR → Lò sấy. */
export default function DryerLivePage() {
  const [me, setMe] = useState<{ factoryId: string; canScan: boolean } | null>(null);
  useEffect(() => {
    void (async () => {
      const { user } = await hydrateActiveSession();
      const factoryId = await getActiveFactoryId();
      if (!user || !factoryId) return window.location.replace("/login?next=/dashboard/product/dryer");
      if (!hasPermission(user, "product.view")) return window.location.replace("/dashboard");
      setMe({ factoryId, canScan: hasPermission(user, "product.confirm_scan") });
    })();
  }, []);
  return me ? <DryerLiveView {...me} /> : <div className="min-h-dvh bg-[#0b1220]" />;
}
