"use client"

// Hộp "Hủy phiếu" (phiếu NHẬP gắn đề nghị mua): liệt kê vật tư thiếu tồn để huỷ + phiếu xuất / chuyển / biên bản đã dùng.
// Chỉ thông tin — DB vẫn tự chặn huỷ làm âm tồn (inventory_assert_cancel_keeps_stock). Rule 13 / 28.

import { useEffect, useState } from "react"
import Link from "next/link"
import { authFetch } from "@/lib/auth-fetch"
import type { OldItemUsage } from "@/lib/purchase/item-usage"

type Resp = { linked: boolean; items: { itemId: string; code: string; name: string; quantity: number; onHand: number; usage: OldItemUsage }[] }

const fmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 3 })
const fmtDate = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—")

export function PurchaseImportUsageNote({ documentId, documentType }: { documentId: string; documentType: string }) {
  const [data, setData] = useState<Resp | null>(null)
  useEffect(() => {
    if (documentType !== "import") return
    let alive = true
    authFetch(`/api/purchase/import-usage?documentId=${documentId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setData(j as Resp | null) })
      .catch(() => { /* chỉ là thông tin phụ */ })
    return () => { alive = false }
  }, [documentId, documentType])

  if (!data?.linked) return null
  const short = data.items.filter((i) => i.onHand + 1e-9 < i.quantity)
  return (
    <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <p className="font-bold">Phiếu nhập này gắn đề nghị mua — huỷ sẽ trừ lại tồn và giảm &quot;Đã mua&quot; của phiếu đề nghị.</p>
      {short.length === 0 ? (
        <p>Tồn hiện tại đủ để huỷ.</p>
      ) : short.map((i) => (
        <div key={i.itemId}>
          <p className="font-semibold">
            {i.code} — {i.name}: tồn {fmt(i.onHand)} &lt; cần trừ {fmt(i.quantity)} ⇒ chưa huỷ được. Xử lý trước các chứng từ đã dùng:
          </p>
          <ul className="ml-4 list-disc">
            {i.usage.docs.slice(0, 10).map((d) => (
              <li key={d.id}><Link href={d.href} target="_blank" className="font-mono text-sky-700 hover:underline">{d.code}</Link> ({fmtDate(d.date)}, {fmt(d.quantity)})</li>
            ))}
            {i.usage.records.slice(0, 10).map((r) => (
              <li key={r.id}><Link href={r.href} target="_blank" className="font-mono text-sky-700 hover:underline">{r.maBb}</Link> ({fmtDate(r.ngay)}, SL {fmt(r.soLuong)}{r.trangThai === "da_duyet" ? ", đã ký" : ""})</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
