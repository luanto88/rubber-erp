"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  Mail,
  RotateCcw,
  Send,
  ShieldAlert,
} from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_MODULES,
  broadcastNotificationSettingsChange,
  hasAnyNotificationMuted,
  isNotificationChannelMuted,
  normalizeNotificationSettings,
  summarizeMutedNotificationState,
  type NotificationChannel,
  type NotificationModuleKey,
  type NotificationModuleMeta,
  type NotificationMuteSettings,
} from "@/lib/notification-settings"

type Props = {
  factoryId: string | null
  canManage: boolean
}

type ConfigResponse = {
  settings?: unknown
  columnReady?: boolean
  canManage?: boolean
  error?: string
}

const CHANNEL_META: Array<{
  key: NotificationChannel
  label: string
  shortLabel: string
  description: string
  icon: typeof Send
  iconBg: string
  iconColor: string
}> = [
  {
    key: "telegram",
    label: "Nhóm Telegram",
    shortLabel: "Telegram",
    description: "Tắt toàn bộ tin nhắn gửi vào các nhóm Telegram (ISO, Bảo trì, Mua hàng, Kho VT, KPI...)",
    icon: Send,
    iconBg: "bg-sky-50",
    iconColor: "text-sky-600",
  },
  {
    key: "email",
    label: "Email cá nhân",
    shortLabel: "Email",
    description: "Tắt toàn bộ email thông báo ký duyệt, phân phối & cảnh báo gửi tới nhân sự",
    icon: Mail,
    iconBg: "bg-violet-50",
    iconColor: "text-violet-600",
  },
  {
    key: "bell",
    label: "Chuông trong app",
    shortLabel: "Chuông",
    description: "Ngưng ghi thông báo mới vào chuông và ẩn badge việc cần làm trên thanh tiêu đề",
    icon: Bell,
    iconBg: "bg-amber-50",
    iconColor: "text-amber-600",
  },
]

function formatUpdatedAt(iso?: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function supportedChannelsOf(mod: NotificationModuleMeta): NotificationChannel[] {
  const list: NotificationChannel[] = []
  if (mod.channels.telegram) list.push("telegram")
  if (mod.channels.email) list.push("email")
  if (mod.channels.bell) list.push("bell")
  return list
}

export function NotificationSettingsTab({ factoryId, canManage }: Props) {
  const [settings, setSettings] = useState<NotificationMuteSettings>(DEFAULT_NOTIFICATION_SETTINGS)
  const [columnReady, setColumnReady] = useState(true)
  const [serverCanManage, setServerCanManage] = useState(canManage)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const editable = canManage && serverCanManage && columnReady

  const loadConfig = useCallback(async () => {
    if (!factoryId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setFeedback(null)
    try {
      const res = await authFetch("/api/settings/notification-config")
      const json = (await res.json().catch(() => ({}))) as ConfigResponse
      if (!res.ok) {
        setFeedback({ ok: false, text: json.error || "Không tải được cấu hình thông báo" })
        return
      }
      const next = normalizeNotificationSettings(json.settings)
      setSettings(next)
      setColumnReady(json.columnReady !== false)
      if (typeof json.canManage === "boolean") setServerCanManage(json.canManage)
      broadcastNotificationSettingsChange(next)
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Lỗi tải cấu hình thông báo" })
    } finally {
      setLoading(false)
    }
  }, [factoryId])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  const persistSettings = async (next: NotificationMuteSettings, okMessage?: string) => {
    if (!editable || saving) return
    const prev = settings
    setSettings(next)
    setSaving(true)
    setFeedback(null)
    try {
      const res = await authFetch("/api/settings/notification-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: next }),
      })
      const json = (await res.json().catch(() => ({}))) as ConfigResponse
      if (!res.ok) {
        setSettings(prev)
        setFeedback({ ok: false, text: json.error || "Lưu cấu hình thông báo thất bại" })
        return
      }
      const saved = normalizeNotificationSettings(json.settings ?? next)
      setSettings(saved)
      broadcastNotificationSettingsChange(saved)
      setFeedback({ ok: true, text: okMessage || "Đã lưu cấu hình thông báo." })
    } catch (err) {
      setSettings(prev)
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Lỗi mạng khi lưu cấu hình" })
    } finally {
      setSaving(false)
    }
  }

  const handleToggleMuteAll = () => {
    const nextMuteAll = !settings.mute_all
    const next: NotificationMuteSettings = {
      ...settings,
      mute_all: nextMuteAll,
    }
    void persistSettings(
      next,
      nextMuteAll
        ? "Đã TẮT nhanh tất cả thông báo (Telegram, Email, Chuông)."
        : "Đã tắt chế độ chặn toàn bộ thông báo.",
    )
  }

  const handleEnableAll = () => {
    const next: NotificationMuteSettings = {
      mute_all: false,
      channels: { telegram: false, email: false, bell: false },
      modules: {},
      updated_at: settings.updated_at,
      updated_by_name: settings.updated_by_name,
    }
    void persistSettings(next, "Đã bật lại toàn bộ thông báo cho tất cả các kênh và module.")
  }

  const handleToggleChannel = (channel: NotificationChannel) => {
    const nextVal = !settings.channels[channel]
    const next: NotificationMuteSettings = {
      ...settings,
      channels: {
        ...settings.channels,
        [channel]: nextVal,
      },
    }
    const label = CHANNEL_META.find((c) => c.key === channel)?.shortLabel || channel
    void persistSettings(
      next,
      nextVal ? `Đã TẮT toàn bộ kênh ${label}.` : `Đã bật lại kênh ${label}.`,
    )
  }

  const handleToggleModuleChannel = (moduleKey: NotificationModuleKey, channel: NotificationChannel) => {
    const curMod = settings.modules[moduleKey] || {}
    const nextVal = !curMod[channel]
    const updatedMod = {
      telegram: Boolean(curMod.telegram),
      email: Boolean(curMod.email),
      bell: Boolean(curMod.bell),
      [channel]: nextVal,
    }
    const nextModules = { ...settings.modules }
    if (updatedMod.telegram || updatedMod.email || updatedMod.bell) {
      nextModules[moduleKey] = updatedMod
    } else {
      delete nextModules[moduleKey]
    }
    const next: NotificationMuteSettings = {
      ...settings,
      modules: nextModules,
    }
    void persistSettings(next)
  }

  const handleToggleEntireModule = (mod: NotificationModuleMeta) => {
    const supported = supportedChannelsOf(mod)
    const curMod = settings.modules[mod.key] || {}
    const allDirectMuted = supported.every((ch) => Boolean(curMod[ch]))
    const nextModules = { ...settings.modules }
    if (allDirectMuted) {
      delete nextModules[mod.key]
    } else {
      nextModules[mod.key] = {
        telegram: mod.channels.telegram,
        email: mod.channels.email,
        bell: mod.channels.bell,
      }
    }
    const next: NotificationMuteSettings = {
      ...settings,
      modules: nextModules,
    }
    void persistSettings(
      next,
      allDirectMuted
        ? `Đã bật lại thông báo cho module ${mod.label}.`
        : `Đã TẮT tất cả kênh thông báo của module ${mod.label}.`,
    )
  }

  const handleClearAllModuleMutes = () => {
    const next: NotificationMuteSettings = {
      ...settings,
      modules: {},
    }
    void persistSettings(next, "Đã bỏ chọn tắt riêng trên tất cả module.")
  }

  const anyMuted = hasAnyNotificationMuted(settings)
  const hasModuleSpecificMutes = Object.keys(settings.modules).length > 0
  const updatedAtLabel = formatUpdatedAt(settings.updated_at)

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
        <Loader2 size={16} className="animate-spin text-amber-600" />
        <span>Đang tải cấu hình thông báo...</span>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {!columnReady && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <p className="font-bold">Chưa kích hoạt cột cấu hình thông báo trên cơ sở dữ liệu</p>
            <p className="text-xs leading-relaxed text-amber-800">
              Vui lòng chạy file migration{" "}
              <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold">
                supabase/migrations/20261241_factories_notification_settings.sql
              </code>{" "}
              trên Supabase SQL Editor trước khi sử dụng chức năng tắt nhanh thông báo.
            </p>
          </div>
        </div>
      )}

      {/* 1. Banner trạng thái & Nút tắt nhanh TẤT CẢ */}
      <div
        className={
          "rounded-2xl border p-5 transition-colors " +
          (settings.mute_all
            ? "border-rose-200 bg-rose-50/80"
            : anyMuted
              ? "border-amber-200 bg-amber-50/70"
              : "border-emerald-200 bg-emerald-50/60")
        }
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div
              className={
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl " +
                (settings.mute_all
                  ? "bg-rose-100 text-rose-600"
                  : anyMuted
                    ? "bg-amber-100 text-amber-600"
                    : "bg-emerald-100 text-emerald-600")
              }
            >
              {anyMuted ? <BellOff size={22} /> : <BellRing size={22} />}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-extrabold text-slate-800">
                  {settings.mute_all
                    ? "Đang TẮT TẤT CẢ thông báo (Chế độ Test)"
                    : anyMuted
                      ? summarizeMutedNotificationState(settings)
                      : "Tất cả kênh thông báo đang hoạt động bình thường"}
                </h3>
                {saving && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 border border-slate-200">
                    <Loader2 size={11} className="animate-spin" /> Đang lưu...
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Dùng nút tắt nhanh khi kiểm thử ứng dụng để tránh gửi tin rác vào nhóm Telegram, email cá nhân và chuông thông báo. Thay đổi có hiệu lực ngay lập tức trên toàn nhà máy.
              </p>
              {updatedAtLabel && (
                <p className="text-[11px] text-slate-500">
                  Cập nhật lần cuối: <span className="font-semibold text-slate-700">{updatedAtLabel}</span>
                  {settings.updated_by_name ? ` bởi ${settings.updated_by_name}` : ""}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleMuteAll}
              disabled={!editable || saving}
              className={
                "inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold shadow-sm transition-all disabled:opacity-50 " +
                (settings.mute_all
                  ? "bg-white text-rose-700 border border-rose-300 hover:bg-rose-100"
                  : "bg-rose-600 text-white hover:bg-rose-700")
              }
            >
              <BellOff size={16} />
              <span>{settings.mute_all ? "Đang tắt TẤT CẢ (Bấm để mở lại)" : "Tắt nhanh TẤT CẢ"}</span>
            </button>

            {anyMuted && (
              <button
                type="button"
                onClick={handleEnableAll}
                disabled={!editable || saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 transition-all disabled:opacity-50"
              >
                <RotateCcw size={15} />
                <span>Bật lại tất cả</span>
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={
              "mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold " +
              (feedback.ok
                ? "bg-white/80 text-emerald-700 border border-emerald-200"
                : "bg-white text-rose-700 border border-rose-200")
            }
          >
            {feedback.ok ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertTriangle size={14} className="shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* 2. Tắt nhanh từng kênh (Telegram / Email / Chuông) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {CHANNEL_META.map((ch) => {
          const Icon = ch.icon
          const directMuted = settings.channels[ch.key]
          const effectiveMuted = settings.mute_all || directMuted
          return (
            <div
              key={ch.key}
              className={
                "flex flex-col justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm transition-all " +
                (effectiveMuted ? "border-rose-200 bg-rose-50/30" : "border-slate-200/90")
              }
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ch.iconBg} ${ch.iconColor}`}>
                    <Icon size={17} />
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-slate-800">{ch.label}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{ch.description}</p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                <span
                  className={
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold " +
                    (effectiveMuted
                      ? "bg-rose-100 text-rose-700"
                      : "bg-emerald-100 text-emerald-700")
                  }
                >
                  {settings.mute_all
                    ? "Đã tắt (Tất cả)"
                    : directMuted
                      ? "ĐANG TẮT"
                      : "Đang hoạt động"}
                </span>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={effectiveMuted}
                    disabled={!editable || saving || settings.mute_all}
                    onChange={() => handleToggleChannel(ch.key)}
                    className="h-4 w-4 rounded border-slate-300 text-rose-600 accent-rose-600 focus:ring-rose-500 disabled:opacity-50"
                  />
                  <span className="text-xs font-bold text-slate-700">Tắt {ch.shortLabel}</span>
                </label>
              </div>
            </div>
          )
        })}
      </div>

      {/* 3. Bảng tick tắt chi tiết theo từng module */}
      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h4 className="text-sm font-extrabold text-slate-800">Tick tắt thông báo theo từng module</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Đánh dấu tích (<span className="font-bold text-rose-600">✓</span>) vào ô tương ứng để <span className="font-bold text-slate-700">TẮT</span> kênh thông báo của module đó. Bỏ tích để bật lại.
            </p>
          </div>
          {hasModuleSpecificMutes && editable && (
            <button
              type="button"
              onClick={handleClearAllModuleMutes}
              disabled={saving}
              className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50 sm:self-auto"
            >
              <RotateCcw size={13} />
              <span>Bỏ tick tất cả module</span>
            </button>
          )}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3">Module</th>
                <th className="px-4 py-3 text-center w-36">Tắt cả module</th>
                <th className="px-4 py-3 text-center w-32">Tắt Tele</th>
                <th className="px-4 py-3 text-center w-32">Tắt Email</th>
                <th className="px-4 py-3 text-center w-32">Tắt Chuông</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {NOTIFICATION_MODULES.map((mod) => {
                const supported = supportedChannelsOf(mod)
                const allEffectiveMuted = supported.every((ch) => isNotificationChannelMuted(settings, mod.key, ch))
                const someEffectiveMuted = supported.some((ch) => isNotificationChannelMuted(settings, mod.key, ch))
                const allDirectMuted = supported.every((ch) => Boolean(settings.modules[mod.key]?.[ch]))
                const allInheritedMuted = supported.every((ch) => settings.mute_all || settings.channels[ch])

                return (
                  <tr
                    key={mod.key}
                    className={
                      "transition-colors " +
                      (allEffectiveMuted
                        ? "bg-rose-50/40"
                        : someEffectiveMuted
                          ? "bg-amber-50/30"
                          : "hover:bg-slate-50/70")
                    }
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800">{mod.label}</span>
                        {allEffectiveMuted && (
                          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                            Đã tắt hết
                          </span>
                        )}
                        {!allEffectiveMuted && someEffectiveMuted && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                            Tắt 1 phần
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{mod.description}</p>
                    </td>

                    <td className="px-4 py-3.5 text-center">
                      <input
                        type="checkbox"
                        checked={allInheritedMuted || allDirectMuted}
                        disabled={!editable || saving || allInheritedMuted}
                        onChange={() => handleToggleEntireModule(mod)}
                        title={
                          allInheritedMuted
                            ? "Đang bị tắt bởi cài đặt toàn hệ thống"
                            : allDirectMuted
                              ? `Bỏ tick để bật lại tất cả kênh của ${mod.label}`
                              : `Tick để tắt nhanh toàn bộ kênh của ${mod.label}`
                        }
                        className="h-4 w-4 rounded border-slate-300 text-rose-600 accent-rose-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                      />
                    </td>

                    {(["telegram", "email", "bell"] as const).map((ch) => {
                      const supportedCh = mod.channels[ch]
                      if (!supportedCh) {
                        return (
                          <td key={ch} className="px-4 py-3.5 text-center text-xs text-slate-300" title="Module này không gửi kênh này">
                            —
                          </td>
                        )
                      }
                      const inherited = settings.mute_all || settings.channels[ch]
                      const checked = inherited || Boolean(settings.modules[mod.key]?.[ch])
                      return (
                        <td key={ch} className="px-4 py-3.5 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!editable || saving || inherited}
                            onChange={() => handleToggleModuleChannel(mod.key, ch)}
                            title={
                              inherited
                                ? "Đang bị tắt ở mức toàn hệ thống"
                                : checked
                                  ? "Đang TẮT — bỏ tick để bật lại"
                                  : "Đang bật — tick để TẮT"
                            }
                            className="h-4 w-4 rounded border-slate-300 text-rose-600 accent-rose-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                          />
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile cards */}
        <div className="divide-y divide-slate-100 md:hidden">
          {NOTIFICATION_MODULES.map((mod) => {
            const supported = supportedChannelsOf(mod)
            const allEffectiveMuted = supported.every((ch) => isNotificationChannelMuted(settings, mod.key, ch))
            const someEffectiveMuted = supported.some((ch) => isNotificationChannelMuted(settings, mod.key, ch))
            const allDirectMuted = supported.every((ch) => Boolean(settings.modules[mod.key]?.[ch]))
            const allInheritedMuted = supported.every((ch) => settings.mute_all || settings.channels[ch])

            return (
              <div
                key={mod.key}
                className={
                  "p-4 space-y-3 " +
                  (allEffectiveMuted ? "bg-rose-50/40" : someEffectiveMuted ? "bg-amber-50/30" : "bg-white")
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold text-slate-800">{mod.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{mod.description}</p>
                  </div>
                  <label className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={allInheritedMuted || allDirectMuted}
                      disabled={!editable || saving || allInheritedMuted}
                      onChange={() => handleToggleEntireModule(mod)}
                      className="h-3.5 w-3.5 rounded border-slate-300 accent-rose-600 disabled:opacity-50"
                    />
                    <span>Tắt hết</span>
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {([
                    { key: "telegram" as const, label: "Tắt Tele" },
                    { key: "email" as const, label: "Tắt Email" },
                    { key: "bell" as const, label: "Tắt Chuông" },
                  ]).map((ch) => {
                    if (!mod.channels[ch.key]) {
                      return (
                        <div
                          key={ch.key}
                          className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 px-2 py-2 text-[11px] text-slate-300"
                        >
                          {ch.label}: —
                        </div>
                      )
                    }
                    const inherited = settings.mute_all || settings.channels[ch.key]
                    const checked = inherited || Boolean(settings.modules[mod.key]?.[ch.key])
                    return (
                      <label
                        key={ch.key}
                        className={
                          "flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-[11px] font-bold transition-colors " +
                          (checked
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : "border-slate-200 bg-white text-slate-600")
                        }
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!editable || saving || inherited}
                          onChange={() => handleToggleModuleChannel(mod.key, ch.key)}
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-rose-600 disabled:opacity-50"
                        />
                        <span>{ch.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 4. Ghi chú an toàn */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-slate-500" />
        <p>
          <span className="font-bold text-slate-700">Email bảo mật tài khoản luôn được giữ bật:</span> mã OTP xác nhận đổi mật khẩu / PIN / chữ ký cá nhân và email đặt lại mật khẩu khi quên không bị ảnh hưởng bởi nút tắt nhanh ở đây.
        </p>
      </div>
    </div>
  )
}
