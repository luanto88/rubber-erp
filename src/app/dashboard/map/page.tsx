"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { ArrowLeft, ShieldAlert } from "lucide-react"
import { hasPermission, hydrateActiveSession, readCachedSessionUser } from "@/lib/auth"

const MapClient = dynamic(() => import("./MapClient"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-[calc(100vh-48px)] bg-slate-50">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-sm font-semibold text-slate-600">Đang khởi tạo bản đồ...</p>
        <p className="text-xs text-slate-400 mt-1">Leaflet + GeoJSON</p>
      </div>
    </div>
  ),
})

export default function MapPage() {
  const [status, setStatus] = useState<"checking" | "allowed" | "denied">("checking")

  useEffect(() => {
    let alive = true
    void (async () => {
      const { user } = await hydrateActiveSession().catch(() => ({ user: readCachedSessionUser() }))
      if (!alive) return
      if (user && user.role !== "customer" && hasPermission(user, "map.view")) {
        setStatus("allowed")
      } else {
        setStatus("denied")
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  if (status === "checking") {
    return (
      <div className="flex items-center justify-center h-[calc(100vh-120px)]">
        <div className="w-9 h-9 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (status === "denied") {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <ShieldAlert size={24} />
        </div>
        <h2 className="mt-3 text-base font-extrabold text-slate-800">Không có quyền truy cập Bản đồ lô</h2>
        <p className="mt-1 text-xs text-slate-500">
          Tài khoản của bạn chưa được cấp quyền <strong>xem bản đồ lô</strong> (<code>map.view</code>). Vui lòng liên hệ quản trị viên.
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2f5d52] px-4 py-2 text-xs font-bold text-white hover:bg-[#1c3a32]"
        >
          <ArrowLeft size={14} /> Quay lại trang chính
        </Link>
      </div>
    )
  }

  return <MapClient />
}
