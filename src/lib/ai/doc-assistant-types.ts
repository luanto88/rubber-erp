// Shared pure types for Trợ lý AI Gemini (Voice + Chat + ZIP + Excel) — Rubber ERP.
// Không import Supabase client hay browser API để dùng chung giữa route server và client UI.

import type { StatusTone } from "@/app/dashboard/_components/doc-ui/status-registry"

export type AssistantModule =
  | "iso"
  | "documents"
  | "maintenance"
  | "inventory"
  | "output"
  | "storage"
  | "product"
  | "warehouse"
  | "export"
  | "dispatch"
  | "purchase"
  | "quality"
  | "process"
  | "norms"
  | "attendance"
  | "kpi"
  | "eudr"
  | "notes"

export type AssistantHistoryTurn = {
  role: "user" | "assistant"
  text: string
}

export type DocAssistantRequest = {
  message?: string
  audioBase64?: string
  audioMimeType?: string
  history?: AssistantHistoryTurn[]
  context: {
    module: AssistantModule
    pathname?: string
  }
}

export type AssistantCardItem = {
  id: string
  code?: string | null
  title: string
  subtitle?: string | null
  department?: string | null
  date?: string | null
  statusLabel?: string | null
  statusTone?: StatusTone
  href?: string | null
  extraBadges?: Array<{ label: string; tone?: StatusTone }>
}

export type AssistantCard = {
  id: string
  title: string
  kpiLabel?: string | null
  totalCount: number
  items: AssistantCardItem[]
  moreHref?: string | null
  moreLabel?: string | null
}

export type AssistantDownloadKind =
  | "zip_system_records"
  | "zip_iso_forms"
  | "zip_iso_documents"
  | "zip_van_ban"

export type AssistantDownloadItem = {
  id: string
  fileUrlEndpoint: string
  folderName: string
  fileBaseName: string
}

export type AssistantDownloadAction = {
  kind: AssistantDownloadKind
  label: string
  totalCount: number
  maxSafeCount: number
  autoDownload: boolean
  suggestedFileName: string
  items: AssistantDownloadItem[]
  exceededLimit?: boolean
  fallbackHref?: string | null
}

export type AssistantExcelAction = {
  label: string
  fileName: string
  rowCount: number
  sheetCount: number
  autoDownload: boolean
  /** Token nén + ký HMAC-SHA256 phía server, chỉ dùng được bởi chính user/factory trong 30 phút. */
  exportToken: string
}

export type AssistantQuickAction =
  | {
      type: "link"
      label: string
      href: string
    }
  | {
      type: "remind"
      label: string
      endpoint: "/api/iso/distribute/remind" | "/api/documents/distribute/remind"
      recipientIds: string[]
      targetSummary: string
    }

export type DocAssistantResponse = {
  reply: string
  transcript?: string | null
  cards: AssistantCard[]
  downloadAction?: AssistantDownloadAction | null
  excelAction?: AssistantExcelAction | null
  quickActions: AssistantQuickAction[]
  toolsUsed: string[]
}

export type AssistantChatMessage = {
  id: string
  role: "user" | "assistant"
  text: string
  createdAt: number
  viaVoice?: boolean
  cards?: AssistantCard[]
  downloadAction?: AssistantDownloadAction | null
  excelAction?: AssistantExcelAction | null
  quickActions?: AssistantQuickAction[]
  toolsUsed?: string[]
  isError?: boolean
}

export const MAX_SAFE_ZIP_FILES = 200
