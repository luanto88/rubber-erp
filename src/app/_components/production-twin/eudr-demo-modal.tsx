"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  CheckCircle2,
  Droplets,
  ExternalLink,
  FlaskConical,
  MapPin,
  ShieldCheck,
  Trees,
  X,
} from "lucide-react"
import { PRODUCTION_ANIM_UI, type Lang } from "@/lib/homepage-i18n"
import { SAMPLE_LOTS, type SampleKey } from "./types"

export function EudrDemoModal({
  lang,
  initialSample = "csr10",
  onClose,
}: {
  lang: Lang
  initialSample?: SampleKey
  onClose: () => void
}) {
  const ui = PRODUCTION_ANIM_UI
  const [sample, setSample] = useState<SampleKey>(initialSample)
  const info = SAMPLE_LOTS[sample]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-[#1c3a32] px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-semibold">
              <ShieldCheck size={12} /> {ui.eudrVerified[lang]}
            </div>
            <h3 className="mt-1.5 text-base font-semibold leading-snug sm:text-lg">
              {ui.modalTitle[lang]}
            </h3>
            <p className="mt-0.5 text-[11px] text-[#d6e8e1]">{ui.modalSubtitle[lang]}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={ui.close[lang]}
            className="shrink-0 rounded-lg bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSample("csr10")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                sample === "csr10"
                  ? "bg-white text-[#1c3a32] shadow-sm ring-1 ring-slate-200"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Trees size={14} /> CSR10 · XH-KH-161226/1
            </button>
            <button
              type="button"
              onClick={() => setSample("csr3l")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                sample === "csr3l"
                  ? "bg-white text-teal-800 shadow-sm ring-1 ring-teal-200"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Droplets size={14} /> {ui.sampleLatex[lang]}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <div className="overflow-hidden rounded-xl border border-[#aed1c4] bg-[#1c3a32] p-3 sm:col-span-3">
              <svg viewBox="0 0 280 140" className="h-36 w-full">
                <path
                  d="M0 35 H280 M0 70 H280 M0 105 H280 M70 0 V140 M140 0 V140 M210 0 V140"
                  stroke="#52907d"
                  strokeWidth="0.6"
                  opacity="0.35"
                />
                <polygon
                  points={
                    sample === "csr10"
                      ? "48,30 132,16 226,44 204,114 78,108"
                      : "64,24 164,18 232,68 186,118 84,96"
                  }
                  fill="#0d9488"
                  fillOpacity="0.4"
                  stroke="#5eead4"
                  strokeWidth="2"
                />
                <circle cx={sample === "csr10" ? 132 : 164} cy={sample === "csr10" ? 16 : 18} r="6.5" fill="#14b8a6" opacity="0.6" />
                <circle cx={sample === "csr10" ? 132 : 164} cy={sample === "csr10" ? 16 : 18} r="3.5" fill="#ffffff" />
                <rect x="8" y="114" width="144" height="18" rx="4" fill="#122620" opacity="0.92" />
                <text x="80" y="126" textAnchor="middle" fill="#aed1c4" fontSize="9" fontWeight="600" fontFamily="ui-monospace, monospace">
                  {info.gps}
                </text>
              </svg>
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#d6e8e1]">
                <CheckCircle2 size={13} className="shrink-0 text-teal-300" />
                <span>{ui.cutoffNote[lang]}</span>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:col-span-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">{ui.labelLot[lang]}</span>
                  <span className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${info.badgeBg}`}>
                    {info.lotCode}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">{ui.labelGrade[lang]}</span>
                  <span className={`font-semibold ${info.accent}`}>{info.grade}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-slate-500">{ui.labelSpec[lang]}</span>
                  <span className="text-right font-medium text-slate-800">{info.palletSpec}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-slate-500">{ui.labelPlot[lang]}</span>
                  <span className="text-right font-medium text-slate-800">{info.plot}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">{ui.labelArea[lang]}</span>
                  <span className="font-semibold text-[#2f5d52]">{info.area}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-slate-500">{ui.labelLab[lang]}</span>
                  <span className="text-right font-semibold text-[#2f5d52]">{info.lab}</span>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white p-2 text-[10.5px] font-medium text-slate-600">
                <MapPin size={13} className="shrink-0 text-teal-700" />
                <span>{info.storageLabel}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <FlaskConical size={14} className="text-teal-700" />
              <span>{ui.traceChainTitle[lang]}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {info.steps.map((st, idx) => (
                <div key={idx} className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#2f5d52] text-[10px] font-semibold text-white">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800">{st[lang]}</div>
                    <div className="text-[11px] text-slate-500">{st.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100"
            >
              {ui.close[lang]}
            </button>
            <Link
              href="/dashboard/eudr/lookup"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2f5d52] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1c3a32]"
            >
              <ExternalLink size={13} />
              <span>{ui.openErpLookup[lang]}</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
