"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertTriangle,
  Calendar,
  KeyRound,
  Search,
  Sparkles,
  UserCheck,
  X,
  type LucideIcon,
} from "lucide-react"
import { type SessionUser } from "@/lib/auth"
import { formatFactoryDateVN } from "@/lib/date-utils"
import {
  canUserCheckAttendance,
  fetchMyUnsentSections,
} from "@/lib/attendance/pending-submit"
import {
  MODULE_SHORT_LABELS,
  canUserUseErpAiAssistant,
  getAllowedAssistantModules,
} from "@/app/dashboard/_components/doc-ai-assistant"
import {
  LAUNCHER_UI,
  MODULE_KM_TRANSLATIONS,
  getStoredLauncherLang,
  onLauncherLangChange,
  type LauncherLang,
} from "@/lib/launcher-i18n"
import {
  CustomizableModuleGrid,
  canSeeQuickAction,
  getPermittedModules,
} from "./customizable-module-grid"

function getGreetingByHour(lang: LauncherLang): string {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date())
  const h = Number(hourStr) || 8
  const ui = LAUNCHER_UI[lang]
  if (h < 12) return ui.greetingMorning
  if (h < 18) return ui.greetingAfternoon
  return ui.greetingEvening
}

export function ModuleLauncherFallback({
  user,
  factoryName,
  factoryId,
}: {
  user: SessionUser | null
  factoryName: string
  factoryId?: string | null
}) {
  const userId = user?.id || ""
  const [search, setSearch] = useState("")

  // Ngôn ngữ Việt / Khmer đồng bộ với Header của layout.tsx (mặc định Tiếng Việt).
  const [langState, setLangState] = useState<{ uid: string; lang: LauncherLang } | null>(null)
  useEffect(() => {
    const unsub = onLauncherLangChange((l) => setLangState({ uid: userId, lang: l }))
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      setLangState({ uid: userId, lang: getStoredLauncherLang(userId) })
    })
    return () => {
      alive = false
      unsub()
    }
  }, [userId])
  const lang: LauncherLang = langState && langState.uid === userId ? langState.lang : "vi"
  const ui = LAUNCHER_UI[lang]

  // Số phiếu chấm công chưa gửi văn phòng (hiển thị ngay trên thẻ Chấm công).
  const [unsentState, setUnsentState] = useState<{ key: string; count: number }>({ key: "", count: 0 })
  const canCheckAtt = canUserCheckAttendance(user)
  const unsentKey = factoryId && userId && canCheckAtt ? `${factoryId}:${userId}` : ""

  useEffect(() => {
    if (!factoryId || !userId || !canCheckAtt) return
    const key = `${factoryId}:${userId}`
    let alive = true
    void fetchMyUnsentSections(factoryId, user, 14)
      .then((res) => {
        if (alive) setUnsentState({ key, count: res.items.length })
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [factoryId, userId, user, canCheckAtt])

  const unsentCount = unsentKey && unsentState.key === unsentKey ? unsentState.count : 0

  const available = useMemo(() => getPermittedModules(user), [user])

  const heroQuickActions = useMemo(() => {
    const out: Array<{ label: string; path: string; icon?: LucideIcon }> = []
    for (const m of available) {
      const km = lang === "km" ? MODULE_KM_TRANSLATIONS[m.path] : undefined
      for (const act of m.quickActions || []) {
        if (canSeeQuickAction(user, act)) {
          out.push({
            label: km?.quickActions[act.label] || act.label,
            path: act.path,
            icon: act.icon,
          })
        }
      }
      if (out.length >= 4) break
    }
    return out.slice(0, 4)
  }, [available, user, lang])

  const cardBadges = useMemo(() => {
    if (unsentCount <= 0) return undefined
    const unsentLabel =
      unsentCount === 1 ? ui.unsentOne : ui.unsentMany.replace("{n}", String(unsentCount))
    return {
      "/dashboard/attendance": (
        <div className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/95 px-2.5 py-1 text-[11px] font-bold text-amber-800">
          <AlertTriangle size={12} className="shrink-0 text-amber-600" />
          <span>{unsentLabel}</span>
        </div>
      ),
    }
  }, [unsentCount, ui.unsentMany, ui.unsentOne])

  const allowedAiModules = useMemo(() => getAllowedAssistantModules(user), [user])
  const canUseAi = canUserUseErpAiAssistant(user) && allowedAiModules.length > 0
  const displayName = (user?.full_name || user?.username || "").trim()
  const greeting = getGreetingByHour(lang)
  const todayStr = formatFactoryDateVN()
  const compactMode = available.length <= 6
  const showFooterUtilities = compactMode && !search.trim()

  return (
    <div className={`mx-auto max-w-6xl space-y-4 ${lang === "km" ? "font-khmer-ui" : ""}`}>
      {/* ── Hero Workspace Banner (tinh gọn, không còn "phân hệ được cấp", "Không gian làm việc cá nhân", nút "Tùy chỉnh") ── */}
      <section className="launcher-hero-in relative overflow-hidden rounded-2xl border border-[#2f5d52]/20 bg-gradient-to-br from-[#1c3a32] via-[#264c43] to-[#2f5d52] p-4 text-white shadow-md sm:p-5">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.9) 1px, transparent 0)",
            backgroundSize: "20px 20px",
          }}
        />
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-300/15 blur-2xl" />

        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-100/90">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 backdrop-blur-xs">
                <span className="launcher-live-dot h-2 w-2 rounded-full bg-emerald-400" />
                <span>{factoryName || "Rubber ERP"}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-white/80">
                <Calendar size={12} />
                <span>{todayStr}</span>
              </span>
            </div>

            <h1 className="text-lg font-extrabold tracking-tight text-white sm:text-2xl">
              {displayName ? `${greeting}, ${displayName}` : ui.defaultHeading}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {available.length > 6 ? (
              <div className="relative w-full shrink-0 sm:w-64">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-100/75" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={ui.searchPlaceholder}
                  className="h-9 w-full rounded-xl border border-white/25 bg-white/15 pl-9 pr-8 text-xs font-semibold text-white placeholder:text-emerald-100/70 backdrop-blur-xs outline-none transition-colors focus:border-white/50 focus:bg-white/20"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label={ui.clearSearch}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-emerald-100/80 hover:bg-white/15 hover:text-white"
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            ) : heroQuickActions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {heroQuickActions.map((act) => {
                  const ActIcon = act.icon
                  return (
                    <Link
                      key={`hero:${act.path}:${act.label}`}
                      href={act.path}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-xs font-bold text-white backdrop-blur-xs transition-all duration-200 hover:border-white/45 hover:bg-white/25 active:scale-[0.98]"
                    >
                      {ActIcon ? <ActIcon size={13} strokeWidth={2.5} /> : null}
                      <span>{act.label}</span>
                    </Link>
                  )
                })}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* ── Lưới thẻ phân hệ dạng widget Android (nhấn giữ 2s để co giãn thẻ + text & kéo đổi vị trí) ── */}
      <CustomizableModuleGrid
        user={user}
        storageScope="launcher"
        lang={lang}
        search={search}
        cardBadges={cardBadges}
      />

      {/* ── Khối tiện ích chân trang (khi số phân hệ ≤ 6 để trang cân đối) ── */}
      {showFooterUtilities ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div
            style={{ animationDelay: "240ms" }}
            className="launcher-card-in flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#2f5d52]">
                <UserCheck size={19} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-extrabold text-slate-800">{ui.accountTitle}</div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {user?.full_name || "Người dùng"}
                  {user?.department ? ` · ${user.department}` : ""}
                  {" · "}
                  {ui.accountDesc}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Link
                href="/dashboard/settings"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-[#2f5d52]/40 hover:bg-emerald-50/70 hover:text-[#1c3a32]"
              >
                <KeyRound size={13} />
                <span>{ui.accountBtn}</span>
              </Link>
            </div>
          </div>

          {canUseAi ? (
            <div
              style={{ animationDelay: "300ms" }}
              className="launcher-card-in flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50/55 via-white to-white p-4 shadow-xs"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
                  <Sparkles size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-slate-800">{ui.aiTitle}</div>
                  <p className="mt-0.5 text-xs text-slate-500">{ui.aiDesc}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {allowedAiModules.map((mod) => (
                      <span
                        key={mod}
                        className="rounded-md border border-emerald-200/80 bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#1c3a32]"
                      >
                        {MODULE_SHORT_LABELS[mod]}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("erp-ai:open"))}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f5d52] px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs transition-all hover:bg-[#1c3a32] active:scale-[0.98]"
                >
                  <Sparkles size={13} />
                  <span>{ui.aiBtn}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
