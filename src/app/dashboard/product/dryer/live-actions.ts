"use server";

// Màn xem Lò sấy (điện thoại + máy tính) — CHỈ ĐỌC, xem `live-server.ts`.

import { assertProductAccess } from "@/app/dashboard/product/confirm/report-access";
import { readDryerLive, type DryerLive } from "@/lib/dryer/live-server";

export type DryerLiveResult = { ok: true; data: DryerLive } | { ok: false; error: string };

export async function loadDryerLive(token: string | null, factoryId: string): Promise<DryerLiveResult> {
  try {
    await assertProductAccess(token, factoryId, ["product.view"], "xem lò sấy");
    return { ok: true, data: await readDryerLive(factoryId) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Không tải được lò sấy." };
  }
}
