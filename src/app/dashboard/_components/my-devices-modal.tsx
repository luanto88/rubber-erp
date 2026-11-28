"use client"

// C8 — "Thiết bị của tôi": nhân viên xem nhật ký thiết bị CỦA CHÍNH MÌNH 30 ngày gần nhất (công khai — rule 31 mục C8).

import { useEffect, useState } from "react"
import { MonitorSmartphone } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { getErrorMessage } from "@/lib/error-message"
import { getDeviceId } from "@/lib/device-log-client"
import {
  DEVICE_LOG_NOTICE, describeUserAgent, factoryTime, shortDeviceId, vnDate,
} from "@/lib/attendance/device-audit"
import { ModalShell } from "./modal-shell"

type Row = {
  device_id: string
  ngay: string
  first_at: string
  last_at: string
  so_lan: number
  ip: string | null
  user_agent: string | null
}

export function MyDevicesModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const thisDevice = getDeviceId()

  useEffect(() => {
    let alive = true
    const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)
    void (async () => {
      const { data, error: err } = await supabase
        .from("app_device_sessions")
        .select("device_id, ngay, first_at, last_at, so_lan, ip, user_agent")
        .eq("user_id", userId)
        .gte("ngay", since)
        .order("ngay", { ascending: false })
        .order("first_at", { ascending: false })
        .limit(300)
      if (!alive) return
      if (err) {
        setError(/app_device_sessions/.test(err.message) ? "Tính năng chưa bật (chưa chạy migration 20261227)." : getErrorMessage(err, "Không tải được nhật ký thiết bị."))
        setRows([])
        return
      }
      setRows((data ?? []) as Row[])
    })()
    return () => {
      alive = false
    }
  }, [userId])

  return (
    <ModalShell title={<span className="inline-flex items-center gap-2"><MonitorSmartphone size={18} /> Thiết bị của tôi</span>} onClose={onClose} maxWidth="2xl">
      <p className="mb-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">{DEVICE_LOG_NOTICE}</p>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {rows === null ? (
        <p className="py-6 text-center text-sm text-slate-400">Đang tải...</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">Chưa có nhật ký trong 30 ngày gần nhất.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="enterprise-table dense min-w-[560px]">
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Máy</th>
                <th>Thiết bị</th>
                <th className="text-right">Giờ dùng</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.ngay}-${r.device_id}`}>
                  <td>{vnDate(r.ngay)}</td>
                  <td className="font-code">
                    {shortDeviceId(r.device_id)}
                    {r.device_id === thisDevice && <span className="ml-1 text-[10px] font-bold text-emerald-600">(máy này)</span>}
                  </td>
                  <td>{describeUserAgent(r.user_agent)}</td>
                  <td className="text-right">{factoryTime(r.first_at)} – {factoryTime(r.last_at)}</td>
                  <td className="font-code text-xs">{r.ip || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ModalShell>
  )
}
