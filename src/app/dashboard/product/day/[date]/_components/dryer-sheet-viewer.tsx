"use client"

import { useCallback, useState } from "react"
import { getFreshAuthSession } from "@/lib/auth"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { loadDryerSheet, type DryerSheet } from "@/app/dashboard/product/confirm/dryer-sheet-actions"
import { duyetStampOf, resolveApprovedPdf, type ApprovedPdfResult } from "@/lib/approval-snapshots/client"
import { DRYER_DOC_CODE, type DryerSheetForm } from "@/lib/dryer/sheet-doc"

export async function fetchDryerSheet(factoryId: string, ngay: string): Promise<DryerSheet | null> {
  return loadDryerSheet((await getFreshAuthSession())?.access_token ?? null, factoryId, ngay)
}

export const dryerSheetFileName = (form: DryerSheetForm, s: DryerSheet) =>
  `${DRYER_DOC_CODE[form]} ngày ${s.ngaySx.split("-").reverse().join("-")}`

/** Mọi ca của ngày đã phê duyệt ⇒ bản cứng có dấu (chưa có thì lưu luôn); chưa ⇒ bản dựng sống ghi "BẢN CHƯA DUYỆT". */
export function resolveDryerSheetPdf(factoryId: string, form: DryerSheetForm, s: DryerSheet): Promise<ApprovedPdfResult> {
  return resolveApprovedPdf({
    factoryId,
    loai: form === "F05" ? "dryer_f05" : "dryer_f13",
    nguonId: s.ngaySx,
    fileName: `${dryerSheetFileName(form, s)}.pdf`,
    localEvents: [],
    build: async (events, verifyToken) => {
      const { buildF05PdfBytes, buildF13PdfBytes } = await import("@/lib/dryer/sheet-pdf")
      const approval = duyetStampOf(events)
      return form === "F05"
        ? buildF05PdfBytes({ ...s, approval }, verifyToken)
        : buildF13PdfBytes({ ...s, approval }, verifyToken)
    },
  })
}

export function DryerSheetViewer({ factoryId, form, sheet, active }: {
  factoryId: string
  form: DryerSheetForm
  sheet: DryerSheet
  active: boolean
}) {
  const key = `${form}-${sheet.ngaySx}`
  const [result, setResult] = useState<{ key: string; hint: string | null; warning: string | null } | null>(null)
  const loadBytes = useCallback(async () => {
    const r = await resolveDryerSheetPdf(factoryId, form, sheet)
    setResult({ key, hint: r.hint, warning: r.warning })
    return r.bytes
  }, [factoryId, form, sheet, key])
  const note = result?.key === key ? result : null

  return (
    <div className="space-y-3">
      {note?.warning && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">{note.warning}</div>}
      {note?.hint && <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800">{note.hint}</div>}
      <DocViewer key={key} active={active} loadBytes={loadBytes} sourceKey={key} kind="pdf" fileExt="pdf" label={dryerSheetFileName(form, sheet)} />
    </div>
  )
}
