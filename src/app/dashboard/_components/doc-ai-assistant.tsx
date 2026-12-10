"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  AlertTriangle,
  Archive,
  Bell,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react"
import { authFetch } from "@/lib/auth-fetch"
import { fetchSecureUrl } from "@/app/dashboard/_components/secure-file-open"
import { DocCodePill } from "@/app/dashboard/_components/doc-ui/doc-code-pill"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import type {
  AssistantCard,
  AssistantChatMessage,
  AssistantDownloadAction,
  AssistantExcelAction,
  AssistantHistoryTurn,
  AssistantModule,
  AssistantQuickAction,
  DocAssistantResponse,
} from "@/lib/ai/doc-assistant-types"

// Khai báo nhẹ cho Web Speech API (không có sẵn trong lib.dom.d.ts ở mọi cấu hình TS)
type BrowserSpeechRecognitionEvent = {
  results: {
    length: number
    [index: number]: {
      isFinal: boolean
      0: { transcript: string }
    }
  }
}

type BrowserSpeechRecognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

function isDetailRoute(pathname: string): boolean {
  if (/^\/dashboard\/iso\/documents\/[^/]+$/.test(pathname) && !pathname.endsWith("/new")) return true
  if (/^\/dashboard\/iso\/forms\/he-thong\/[^/]+$/.test(pathname)) return true
  if (/^\/dashboard\/iso\/forms\/[^/]+$/.test(pathname) && !pathname.endsWith("/new")) return true
  if (/^\/dashboard\/documents\/[^/]+$/.test(pathname) && !pathname.endsWith("/new") && !pathname.endsWith("/my-tasks")) {
    return true
  }
  return false
}

const ISO_PROMPT_CHIPS = [
  "Tìm biểu mẫu để khắc phục điểm không phù hợp của đánh giá ISO",
  "Tất cả mẫu F11 tháng này và tải ZIP về máy",
  "Có bao nhiêu tài liệu NMCB đang hết hiệu lực?",
  "Tài liệu phân phối cho tôi mà tôi chưa xem",
]

const DOCS_PROMPT_CHIPS = [
  "Các văn bản nội bộ đã phê duyệt trong quý này",
  "Văn bản phân phối cho tôi mà tôi chưa xem",
  "Văn bản nội bộ đang chờ tôi ký hoặc phê duyệt",
  "Tải ZIP các văn bản đã phê duyệt tháng này",
]

type ZipJobState = {
  status: "running" | "done" | "error"
  done: number
  total: number
  succeeded: number
  errorSummary?: string | null
}

type ExcelJobState = {
  status: "running" | "done" | "error"
  errorMessage?: string | null
}

type RemindState = {
  status: "sending" | "sent" | "error"
  message?: string
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : ""
      const idx = dataUrl.indexOf(",")
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl)
    }
    reader.onerror = () => reject(new Error("Không đọc được dữ liệu âm thanh"))
    reader.readAsDataURL(blob)
  })
}

export function DocAiAssistant({ module }: { module: AssistantModule }) {
  const pathname = usePathname() || ""
  const elevatedMobile = isDetailRoute(pathname)

  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<AssistantChatMessage[]>([])
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)

  // Voice states
  const [speechSupported, setSpeechSupported] = useState(false)
  const [useGeminiAudio, setUseGeminiAudio] = useState(false)
  const [autoSendVoice, setAutoSendVoice] = useState(true)
  const [listening, setListening] = useState(false)
  const [recordingSec, setRecordingSec] = useState(0)
  const [interimTranscript, setInterimTranscript] = useState("")
  const [voiceError, setVoiceError] = useState<string | null>(null)

  // Auto-ZIP, Auto-Excel & Remind state theo message/action key
  const [zipJobs, setZipJobs] = useState<Record<string, ZipJobState>>({})
  const [excelJobs, setExcelJobs] = useState<Record<string, ExcelJobState>>({})
  const [remindStates, setRemindStates] = useState<Record<string, RemindState>>({})

  const autoDownloadedIdsRef = useRef<Set<string>>(new Set())
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const silenceTimerRef = useRef<number | null>(null)
  const speechTranscriptRef = useRef("")
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaChunksRef = useRef<Blob[]>([])
  const mediaTimerRef = useRef<number | null>(null)
  const mediaStopTimeoutRef = useRef<number | null>(null)

  const promptChips = useMemo(() => (module === "iso" ? ISO_PROMPT_CHIPS : DOCS_PROMPT_CHIPS), [module])

  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      const supported = Boolean(getSpeechRecognitionCtor())
      setSpeechSupported(supported)
      if (!supported) setUseGeminiAudio(true)
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (open) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
    }
  }, [messages, open, sending])

  const stopVoiceCapture = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop()
      } catch {
        // ignore
      }
      recognitionRef.current = null
    }
    if (mediaTimerRef.current) {
      window.clearInterval(mediaTimerRef.current)
      mediaTimerRef.current = null
    }
    if (mediaStopTimeoutRef.current) {
      window.clearTimeout(mediaStopTimeoutRef.current)
      mediaStopTimeoutRef.current = null
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop()
      } catch {
        // ignore
      }
    }
    setListening(false)
    setInterimTranscript("")
    setRecordingSec(0)
  }, [])

  useEffect(() => {
    return () => {
      stopVoiceCapture()
    }
  }, [stopVoiceCapture])

  // ─── ZIP Download Engine (PA2: tự chạy ngay khi nhận kết quả ≤ 200 file) ────
  const runZipDownload = useCallback(async (msgId: string, action: AssistantDownloadAction) => {
    if (!action.items || action.items.length === 0) return
    const total = action.items.length
    setZipJobs((prev) => ({
      ...prev,
      [msgId]: { status: "running", done: 0, total, succeeded: 0, errorSummary: null },
    }))

    try {
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      const usedPaths = new Set<string>()
      const errors: string[] = []
      let succeeded = 0

      for (let i = 0; i < total; i++) {
        const item = action.items[i]
        setZipJobs((prev) => ({
          ...prev,
          [msgId]: { status: "running", done: i + 1, total, succeeded, errorSummary: null },
        }))
        const resUrl = await fetchSecureUrl(item.fileUrlEndpoint)
        if (!resUrl.ok) {
          errors.push(`${item.fileBaseName}: ${resUrl.error}`)
          continue
        }
        try {
          const resp = await fetch(resUrl.url)
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          const ext = (
            new URL(resUrl.url, window.location.origin).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "pdf"
          ).toLowerCase()
          const folder = (item.folderName || "Khac").replace(/[\\/:*?"<>|]+/g, "-").trim()
          const base = (item.fileBaseName || item.id).replace(/[\\/:*?"<>|]+/g, "-").trim()
          let zipPath = `${folder}/${base}.${ext}`
          let n = 2
          while (usedPaths.has(zipPath)) {
            zipPath = `${folder}/${base} (${n++}).${ext}`
          }
          usedPaths.add(zipPath)
          zip.file(zipPath, await resp.blob())
          succeeded++
        } catch (err) {
          errors.push(`${item.fileBaseName}: ${err instanceof Error ? err.message : "lỗi tải"}`)
        }
      }

      if (succeeded === 0) {
        setZipJobs((prev) => ({
          ...prev,
          [msgId]: {
            status: "error",
            done: total,
            total,
            succeeded: 0,
            errorSummary: errors[0] || "Không tải được tệp nào.",
          },
        }))
        return
      }

      const blob = await zip.generateAsync({ type: "blob" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = action.suggestedFileName || `Tai_lieu_AI_${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)

      setZipJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "done",
          done: total,
          total,
          succeeded,
          errorSummary: errors.length > 0 ? `${errors.length} file không tải được` : null,
        },
      }))
    } catch (err) {
      setZipJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "error",
          done: 0,
          total,
          succeeded: 0,
          errorSummary: err instanceof Error ? err.message : "Lỗi nén file ZIP",
        },
      }))
    }
  }, [])

  // ─── Excel Download Engine (POST /api/ai/export-excel) ─────────────────────
  const runExcelDownload = useCallback(async (msgId: string, action: AssistantExcelAction) => {
    if (!action.exportToken) return
    setExcelJobs((prev) => ({ ...prev, [msgId]: { status: "running", errorMessage: null } }))
    try {
      const res = await authFetch("/api/ai/export-excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exportToken: action.exportToken }),
      })
      if (!res.ok) {
        let errMsg = `Lỗi xuất Excel (${res.status})`
        try {
          const j = (await res.json()) as { error?: string }
          if (j.error) errMsg = j.error
        } catch {
          // ignore
        }
        throw new Error(errMsg)
      }
      const blob = await res.blob()
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = action.fileName || `Bao_cao_AI_${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      setExcelJobs((prev) => ({ ...prev, [msgId]: { status: "done", errorMessage: null } }))
    } catch (err) {
      setExcelJobs((prev) => ({
        ...prev,
        [msgId]: {
          status: "error",
          errorMessage: err instanceof Error ? err.message : "Không tạo được file Excel.",
        },
      }))
    }
  }, [])

  // ─── Gửi câu hỏi (Text hoặc Audio Base64) lên /api/ai/doc-assistant ─────────
  const submitQuery = useCallback(
    async (opts: { text?: string; audioBase64?: string; audioMimeType?: string; viaVoice?: boolean }) => {
      const cleanText = (opts.text || "").trim()
      if (!cleanText && !opts.audioBase64) return
      if (sending) return

      setVoiceError(null)
      const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const userBubbleText = cleanText || "🎤 Đã gửi yêu cầu bằng giọng nói..."

      const history: AssistantHistoryTurn[] = messages
        .filter((m) => !m.isError)
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }))

      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: "user",
          text: userBubbleText,
          createdAt: Date.now(),
          viaVoice: opts.viaVoice,
        },
      ])
      if (cleanText) setInput("")
      setSending(true)

      try {
        const res = await authFetch("/api/ai/doc-assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: cleanText || undefined,
            audioBase64: opts.audioBase64 || undefined,
            audioMimeType: opts.audioMimeType || undefined,
            history,
            context: { module, pathname },
          }),
        })
        const json = (await res.json()) as DocAssistantResponse & { error?: string }
        if (!res.ok) {
          throw new Error(json.error || `Lỗi máy chủ (${res.status})`)
        }

        if (opts.audioBase64 && json.transcript) {
          setMessages((prev) =>
            prev.map((m) => (m.id === userMsgId ? { ...m, text: json.transcript || m.text } : m)),
          )
        }

        const aiMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        const aiMsg: AssistantChatMessage = {
          id: aiMsgId,
          role: "assistant",
          text: json.reply,
          createdAt: Date.now(),
          cards: json.cards || [],
          downloadAction: json.downloadAction || null,
          excelAction: json.excelAction || null,
          quickActions: json.quickActions || [],
          toolsUsed: json.toolsUsed || [],
        }
        setMessages((prev) => [...prev, aiMsg])

        if (
          json.downloadAction &&
          json.downloadAction.autoDownload &&
          json.downloadAction.items.length > 0 &&
          !autoDownloadedIdsRef.current.has(`zip:${aiMsgId}`)
        ) {
          autoDownloadedIdsRef.current.add(`zip:${aiMsgId}`)
          void runZipDownload(aiMsgId, json.downloadAction)
        }

        if (
          json.excelAction &&
          json.excelAction.autoDownload &&
          json.excelAction.exportToken &&
          !autoDownloadedIdsRef.current.has(`xlsx:${aiMsgId}`)
        ) {
          autoDownloadedIdsRef.current.add(`xlsx:${aiMsgId}`)
          void runExcelDownload(aiMsgId, json.excelAction)
        }
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: "assistant",
            text: err instanceof Error ? err.message : "Không kết nối được tới Trợ lý AI.",
            createdAt: Date.now(),
            isError: true,
          },
        ])
      } finally {
        setSending(false)
      }
    },
    [messages, module, pathname, runExcelDownload, runZipDownload, sending],
  )

  // ─── Voice Lớp 1: Web Speech API (vi-VN) ───────────────────────────────────
  const startWebSpeech = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setUseGeminiAudio(true)
      return
    }
    setVoiceError(null)
    speechTranscriptRef.current = ""
    setInterimTranscript("")

    const rec = new Ctor()
    rec.lang = "vi-VN"
    rec.continuous = true
    rec.interimResults = true
    recognitionRef.current = rec

    const scheduleAutoStop = () => {
      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = window.setTimeout(() => {
        try {
          rec.stop()
        } catch {
          // ignore
        }
      }, 1500)
    }

    rec.onresult = (ev) => {
      let full = ""
      for (let i = 0; i < ev.results.length; i++) {
        full += ev.results[i][0]?.transcript || ""
      }
      const trimmed = full.trim()
      speechTranscriptRef.current = trimmed
      setInterimTranscript(trimmed)
      scheduleAutoStop()
    }

    rec.onerror = (ev) => {
      const code = ev.error || ""
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceError("Trình duyệt chưa được cấp quyền Micro. Vui lòng cho phép truy cập Micro.")
      } else if (code !== "aborted" && code !== "no-speech") {
        setVoiceError("Không nhận diện được giọng nói. Bạn có thể chuyển sang chế độ Ghi âm AI.")
      }
      setListening(false)
    }

    rec.onend = () => {
      if (silenceTimerRef.current) {
        window.clearTimeout(silenceTimerRef.current)
        silenceTimerRef.current = null
      }
      recognitionRef.current = null
      setListening(false)
      const spoken = speechTranscriptRef.current.trim()
      setInterimTranscript("")
      if (!spoken) return
      if (autoSendVoice) {
        void submitQuery({ text: spoken, viaVoice: true })
      } else {
        setInput((prev) => (prev ? `${prev} ${spoken}` : spoken))
      }
    }

    try {
      setListening(true)
      rec.start()
    } catch {
      setListening(false)
      setVoiceError("Không khởi động được Micro trình duyệt.")
    }
  }, [autoSendVoice, submitQuery])

  // ─── Voice Lớp 2: MediaRecorder → Gemini Multimodal Audio ──────────────────
  const startGeminiAudioRecord = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Thiết bị/trình duyệt này không hỗ trợ ghi âm Micro.")
      return
    }
    setVoiceError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferredMime =
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/mp4")
            ? "audio/mp4"
            : "audio/webm"

      const recorder = new MediaRecorder(stream, preferredMime ? { mimeType: preferredMime } : undefined)
      mediaRecorderRef.current = recorder
      mediaChunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) mediaChunksRef.current.push(ev.data)
      }

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        if (mediaTimerRef.current) {
          window.clearInterval(mediaTimerRef.current)
          mediaTimerRef.current = null
        }
        if (mediaStopTimeoutRef.current) {
          window.clearTimeout(mediaStopTimeoutRef.current)
          mediaStopTimeoutRef.current = null
        }
        setListening(false)
        setRecordingSec(0)

        const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || preferredMime || "audio/webm" })
        mediaChunksRef.current = []
        if (blob.size < 400) return
        if (blob.size > 2 * 1024 * 1024) {
          setVoiceError("Đoạn ghi âm vượt quá 2 MB. Vui lòng nói ngắn hơn 25 giây.")
          return
        }
        void blobToBase64(blob)
          .then((b64) =>
            submitQuery({
              audioBase64: b64,
              audioMimeType: blob.type || "audio/webm",
              viaVoice: true,
            }),
          )
          .catch(() => setVoiceError("Không xử lý được tệp ghi âm."))
      }

      recorder.start()
      setListening(true)
      setRecordingSec(0)
      mediaTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1)
      }, 1000)
      mediaStopTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop()
      }, 25_000)
    } catch {
      setVoiceError("Không truy cập được Micro. Vui lòng cấp quyền Micro cho trang web.")
      setListening(false)
    }
  }, [submitQuery])

  const handleMicToggle = () => {
    if (listening) {
      stopVoiceCapture()
      return
    }
    if (useGeminiAudio || !speechSupported) {
      void startGeminiAudioRecord()
    } else {
      startWebSpeech()
    }
  }

  // ─── Xác nhận 1 click gửi nhắc nhở chưa xem ────────────────────────────────
  const handleRemindAction = async (actionKey: string, action: Extract<AssistantQuickAction, { type: "remind" }>) => {
    if (remindStates[actionKey]?.status === "sending" || remindStates[actionKey]?.status === "sent") return
    setRemindStates((prev) => ({ ...prev, [actionKey]: { status: "sending" } }))
    try {
      const res = await authFetch(action.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientIds: action.recipientIds }),
      })
      const json = (await res.json()) as { ok?: boolean; reminded?: number; message?: string; error?: string }
      if (!res.ok) throw new Error(json.error || "Không gửi được nhắc nhở")
      setRemindStates((prev) => ({
        ...prev,
        [actionKey]: {
          status: "sent",
          message:
            typeof json.reminded === "number"
              ? `Đã gửi nhắc nhở tới ${json.reminded} người chưa xem`
              : json.message || "Đã gửi nhắc nhở",
        },
      }))
    } catch (err) {
      setRemindStates((prev) => ({
        ...prev,
        [actionKey]: {
          status: "error",
          message: err instanceof Error ? err.message : "Lỗi gửi nhắc nhở",
        },
      }))
    }
  }

  const handleNavigateLink = useCallback((href: string) => {
    setOpen(false)
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("doc-ai:apply-query", { detail: { href } }))
    }
  }, [])

  const renderCard = (card: AssistantCard) => (
    <div key={card.id} className="mt-2.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/90 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-extrabold text-slate-800">{card.title}</div>
          {card.kpiLabel && <div className="text-[11px] font-bold text-brand-700">{card.kpiLabel}</div>}
        </div>
        <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-extrabold text-brand-800">
          {card.totalCount}
        </span>
      </div>

      {card.items.length > 0 && (
        <div className="divide-y divide-slate-100">
          {card.items.map((item) => {
            const inner = (
              <div className="flex items-start justify-between gap-2 px-3 py-2 transition-colors hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.code && <DocCodePill code={item.code} />}
                    {item.department && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                        {item.department}
                      </span>
                    )}
                    {item.date && <span className="text-[10.5px] font-medium text-slate-400">{item.date}</span>}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs font-semibold text-slate-800">{item.title}</div>
                  {item.subtitle && <div className="mt-0.5 text-[11px] text-slate-500">{item.subtitle}</div>}
                </div>
                {item.statusLabel && (
                  <StatusBadge size="xs" label={item.statusLabel} tone={item.statusTone || "draft"} />
                )}
              </div>
            )
            return item.href ? (
              <Link key={item.id} href={item.href} onClick={() => handleNavigateLink(item.href!)} className="block">
                {inner}
              </Link>
            ) : (
              <div key={item.id}>{inner}</div>
            )
          })}
        </div>
      )}

      {card.moreHref && (
        <Link
          href={card.moreHref}
          onClick={() => handleNavigateLink(card.moreHref!)}
          className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-xs font-bold text-brand-700 transition-colors hover:bg-brand-50"
        >
          <span>{card.moreLabel || `Xem tất cả (${card.totalCount})`}</span>
          <ExternalLink size={12} />
        </Link>
      )}
    </div>
  )

  const renderDownloadBox = (msgId: string, action: AssistantDownloadAction) => {
    if (action.exceededLimit) {
      return (
        <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1">
              <div className="font-bold">
                Tìm thấy {action.totalCount} file — vượt giới hạn tải ZIP tự động ({action.maxSafeCount} file/lần)
              </div>
              <p className="mt-0.5 text-[11px] text-amber-800">
                Vui lòng thu hẹp khoảng ngày (ví dụ theo tuần/tháng) hoặc mở danh sách đã lọc để tải từng đợt.
              </p>
              {action.fallbackHref && (
                <Link
                  href={action.fallbackHref}
                  onClick={() => handleNavigateLink(action.fallbackHref!)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-800"
                >
                  <ExternalLink size={12} />
                  Mở danh sách đã lọc
                </Link>
              )}
            </div>
          </div>
        </div>
      )
    }

    const job = zipJobs[msgId]
    const pct = job && job.total > 0 ? Math.round((job.done / job.total) * 100) : 0

    return (
      <div className="mt-2.5 rounded-xl border border-brand-200 bg-brand-50/70 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-brand-900">
            <Archive size={14} className="text-brand-700" />
            <span>{action.label}</span>
          </div>
          <button
            type="button"
            disabled={job?.status === "running"}
            onClick={() => void runZipDownload(msgId, action)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-brand-800 disabled:opacity-50"
          >
            {job?.status === "running" ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                {job.done}/{job.total}
              </>
            ) : job?.status === "done" ? (
              <>
                <RotateCcw size={12} />
                Tải lại ZIP
              </>
            ) : (
              <>
                <Archive size={12} />
                Tải ZIP ngay
              </>
            )}
          </button>
        </div>

        {job?.status === "running" && (
          <div className="mt-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-100">
              <div
                className="h-full rounded-full bg-brand-600 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-1 text-[11px] font-medium text-brand-800">
              Đang tải và nén {job.done}/{job.total} file ({pct}%)...
            </div>
          </div>
        )}

        {job?.status === "done" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 size={13} className="shrink-0" />
            <span>
              Đã nén & tải về {job.succeeded}/{job.total} file ({action.suggestedFileName})
              {job.errorSummary ? ` · Lưu ý: ${job.errorSummary}` : ""}
            </span>
          </div>
        )}

        {job?.status === "error" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
            <AlertTriangle size={13} className="shrink-0" />
            <span>{job.errorSummary || "Tải ZIP thất bại."}</span>
          </div>
        )}
      </div>
    )
  }

  const renderExcelBox = (msgId: string, action: AssistantExcelAction) => {
    const job = excelJobs[msgId]
    return (
      <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 font-bold text-emerald-900">
            <FileSpreadsheet size={15} className="shrink-0 text-emerald-700" />
            <span className="truncate">{action.label}</span>
          </div>
          <button
            type="button"
            disabled={job?.status === "running"}
            onClick={() => void runExcelDownload(msgId, action)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-emerald-800 disabled:opacity-50"
          >
            {job?.status === "running" ? (
              <>
                <Loader2 size={12} className="animate-spin" />
                Đang tạo...
              </>
            ) : job?.status === "done" ? (
              <>
                <RotateCcw size={12} />
                Tải lại Excel
              </>
            ) : (
              <>
                <FileSpreadsheet size={12} />
                Tải Excel
              </>
            )}
          </button>
        </div>

        {job?.status === "done" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 size={13} className="shrink-0" />
            <span className="truncate">
              Đã tạo & tải {action.fileName} ({action.sheetCount} sheet · {action.rowCount} dòng)
            </span>
          </div>
        )}

        {job?.status === "error" && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
            <AlertTriangle size={13} className="shrink-0" />
            <span>{job.errorMessage || "Xuất Excel thất bại."}</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {/* Nút nổi mở Trợ lý AI */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Mở Trợ lý AI ISO và Văn bản"
          className={`fixed right-4 z-40 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-brand-700 to-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg ring-1 ring-white/25 transition-all hover:scale-[1.02] hover:shadow-xl active:scale-95 sm:right-6 ${
            elevatedMobile ? "bottom-24 sm:bottom-6" : "bottom-5 sm:bottom-6"
          }`}
        >
          <Sparkles size={16} className="shrink-0" />
          <span>Trợ lý AI</span>
        </button>
      )}

      {/* Drawer hội thoại chuẩn Doc-UI */}
      {open && (
        <div
          className="fixed inset-x-3 bottom-3 top-16 z-50 flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto sm:h-[640px] sm:max-h-[calc(100vh-3rem)] sm:w-[440px]"
          role="dialog"
          aria-label="Trợ lý AI ISO và Văn bản"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-gradient-to-r from-brand-700 to-emerald-700 px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                <Sparkles size={16} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-extrabold leading-tight">Trợ lý AI ISO & Văn bản</div>
                <div className="truncate text-[11px] font-medium text-white/80">
                  Giọng nói & Chat · Hybrid AI · Tải ZIP & Excel
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([])
                    setZipJobs({})
                    setExcelJobs({})
                    setRemindStates({})
                    autoDownloadedIdsRef.current.clear()
                  }}
                  title="Xóa hội thoại"
                  className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                >
                  <Trash2 size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  stopVoiceCapture()
                  setOpen(false)
                }}
                title="Đóng"
                className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Nội dung hội thoại */}
          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-3.5">
            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <div className="text-xs font-extrabold text-slate-800">Xin chào! Tôi có thể giúp gì cho bạn?</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Bấm nút <strong>Micro</strong> để nói tiếng Việt hoặc gõ câu hỏi về tài liệu ISO, biểu mẫu theo tình
                    huống nghiệp vụ, phiếu hệ thống (F01–F12), hồ sơ thực hiện, văn bản nội bộ và tiến độ phân phối. Hỗ
                    trợ tự tải <strong>ZIP</strong> hoặc xuất bảng kê <strong>Excel (.xlsx)</strong>.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="px-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                    Gợi ý nhanh ({module === "iso" ? "Module ISO" : "Module Văn bản"})
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {promptChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={sending}
                        onClick={() => void submitQuery({ text: chip })}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-700 shadow-2xs transition-all hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-800 disabled:opacity-50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user"
                return (
                  <div key={msg.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                        isUser
                          ? "bg-brand-700 font-medium text-white"
                          : msg.isError
                            ? "border border-red-200 bg-red-50 font-medium text-red-800"
                            : "border border-slate-200 bg-white text-slate-800"
                      }`}
                    >
                      {isUser && msg.viaVoice && (
                        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
                          <Volume2 size={10} />
                          Giọng nói
                        </div>
                      )}
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                    </div>

                    {!isUser && msg.cards && msg.cards.length > 0 && (
                      <div className="w-full">{msg.cards.map((c) => renderCard(c))}</div>
                    )}

                    {!isUser && msg.downloadAction && (
                      <div className="w-full">{renderDownloadBox(msg.id, msg.downloadAction)}</div>
                    )}

                    {!isUser && msg.excelAction && (
                      <div className="w-full">{renderExcelBox(msg.id, msg.excelAction)}</div>
                    )}

                    {!isUser && msg.quickActions && msg.quickActions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {msg.quickActions.map((qa, idx) => {
                          const actionKey = `${msg.id}-qa-${idx}`
                          if (qa.type === "link") {
                            return (
                              <Link
                                key={actionKey}
                                href={qa.href}
                                onClick={() => handleNavigateLink(qa.href)}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-2xs hover:border-brand-300 hover:text-brand-700"
                              >
                                <ExternalLink size={12} />
                                {qa.label}
                              </Link>
                            )
                          }
                          const rState = remindStates[actionKey]
                          return (
                            <div key={actionKey} className="w-full">
                              <button
                                type="button"
                                disabled={rState?.status === "sending" || rState?.status === "sent"}
                                onClick={() => void handleRemindAction(actionKey, qa)}
                                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold shadow-2xs transition-all ${
                                  rState?.status === "sent"
                                    ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : "bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60"
                                }`}
                              >
                                {rState?.status === "sending" ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : rState?.status === "sent" ? (
                                  <CheckCircle2 size={13} />
                                ) : (
                                  <Bell size={13} />
                                )}
                                <span>{rState?.message || qa.label}</span>
                              </button>
                              {rState?.status === "error" && (
                                <div className="mt-1 text-[11px] font-semibold text-red-600">{rState.message}</div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })
            )}

            {sending && (
              <div className="flex items-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 shadow-2xs">
                  <Loader2 size={14} className="animate-spin text-brand-600" />
                  <span>Đang tra cứu dữ liệu hệ thống...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Thanh trạng thái giọng nói & lỗi */}
          {(listening || voiceError) && (
            <div className="border-t border-slate-100 bg-slate-50 px-3.5 py-2">
              {listening && (
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-rose-700">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 animate-ping rounded-full bg-rose-500" />
                    <span className="truncate">
                      {useGeminiAudio || !speechSupported
                        ? `Đang ghi âm Gemini (${recordingSec}s / 25s)... Bấm dừng để gửi`
                        : interimTranscript || "Đang nghe tiếng Việt..."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={stopVoiceCapture}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
                  >
                    <Square size={10} />
                    Dừng
                  </button>
                </div>
              )}
              {voiceError && (
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-600">
                  <AlertTriangle size={12} className="shrink-0" />
                  <span>{voiceError}</span>
                </div>
              )}
            </div>
          )}

          {/* Vùng nhập câu hỏi + Micro */}
          <div className="border-t border-slate-200 bg-white p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submitQuery({ text: input })
              }}
              className="flex items-center gap-2"
            >
              <button
                type="button"
                disabled={sending}
                onClick={handleMicToggle}
                title={
                  listening
                    ? "Dừng ghi âm"
                    : useGeminiAudio || !speechSupported
                      ? "Ghi âm gửi Gemini (chính xác cao)"
                      : "Nói tiếng Việt (Web Speech)"
                }
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-all disabled:opacity-50 ${
                  listening
                    ? "border-rose-300 bg-rose-600 text-white shadow-sm"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                }`}
              >
                {listening ? <MicOff size={17} /> : <Mic size={17} />}
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending}
                placeholder="Hỏi hoặc bấm Micro để nói..."
                className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 disabled:bg-slate-50"
              />

              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Gửi câu hỏi"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white shadow-2xs transition-colors hover:bg-brand-800 disabled:opacity-40"
              >
                {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
              </button>
            </form>

            {/* Cài đặt nhanh giọng nói gọn gàng */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500">
              {speechSupported ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={useGeminiAudio}
                    onChange={(e) => setUseGeminiAudio(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>Ghi âm Gemini (nhận mã chuẩn)</span>
                </label>
              ) : (
                <span className="font-medium text-slate-400">Chế độ Ghi âm Gemini (Audio)</span>
              )}

              {speechSupported && !useGeminiAudio && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={autoSendVoice}
                    onChange={(e) => setAutoSendVoice(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>Tự gửi khi nói xong</span>
                </label>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
