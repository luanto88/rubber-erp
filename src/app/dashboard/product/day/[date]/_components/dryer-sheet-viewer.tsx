"use client"

import { useCallback, useState } from "react"
import { getFreshAuthSession } from "@/lib/auth"
import { DocViewer } from "@/app/dashboard/_components/doc-ui/doc-viewer"
import { SegmentedTabs } from "@/app/dashboard/_components/doc-ui/segmented-tabs"
import { loadDryerSheets, type DryerSheet } from "@/app/dashboard/product/confirm/dryer-sheet-actions"
import { duyetStampOf, resolveApprovedPdf, type ApprovedPdfResult } from "@/lib/approval-snapshots/client"
import { DRYER_DOC_CODE, dryerSheetId, type DryerSheetForm } from "@/lib/dryer/sheet-doc"

export async function fetchDryerSheets(factoryId: string, ngay: string): Promise<DryerSheet[]> {
  return loadDryerSheets((await getFreshAuthSession())?.access_token ?? null, factoryId, ngay)
}

export const dryerSheetFileName = (form: DryerSheetForm, s: DryerSheet) =>
  `${DRYER_DOC_CODE[form]} ngày ${s.ngaySx.split("-").reverse().join("-")} Ca ${s.ca}`

/** Ca đã phê duyệt ⇒ bản cứng có dấu (chưa có thì lưu luôn); chưa ⇒ bản dựng sống ghi "BẢN CHƯA DUYỆT". */
export function resolveDryerSheetPdf(factoryId: string, form: DryerSheetForm, s: DryerSheet): Promise<ApprovedPdfResult> {
  return resolveApprovedPdf({
    factoryId,
    loai: form === "F05" ? "dryer_f05" : "dryer_f13",
    nguonId: dryerSheetId(s.ngaySx, s.ca),
    fileName: `${dryerSheetFileName(form, s)}.pdf`,
    localEvents: [],
    build: async (events, verifyToken) => {
      const { buildF05PdfBytes, buildF13PdfBytes } = await import("@/lib/dryer/sheet-pdf")
      const approval = duyetStampOf(events)
      return form === "F05"
        ? buildF05PdfBytes({ ...s, rows: s.f05, approval }, verifyToken)
        : buildF13PdfBytes({ ...s, rows: s.f13, approval }, verifyToken)
    },
  })
}

export function DryerSheetViewer({ factoryId, form, sheets, ca, onCa, active }: {
  factoryId: string
  form: DryerSheetForm
  sheets: DryerSheet[]
  ca: string
  onCa: (ca: string) => void
  active: boolean
}) {
  const sheet = sheets.find((s) => s.ca === ca) ?? sheets[0]
  const key = `${form}-${sheet.ngaySx}-${sheet.ca}`
  const [result, setResult] = useState<{ key: string; hint: string | null; warning: string | null } | null>(null)
  const loadBytes = useCallback(async () => {
    const r = await resolveDryerSheetPdf(factoryId, form, sheet)
    setResult({ key, hint: r.hint, warning: r.warning })
    return r.bytes
  }, [factoryId, form, sheet, key])
  const note = result?.key === key ? result : null

  return (
    <div className="space-y-3">
      {sheets.length > 1 && (
        <SegmentedTabs
          ariaLabel="Chọn ca của phiếu lò sấy"
          value={sheet.ca}
          onChange={onCa}
          items={sheets.map((s) => ({ key: s.ca, label: `Ca ${s.ca}` }))}
        />
      )}
      {note?.warning && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">{note.warning}</div>}
      {note?.hint && <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800">{note.hint}</div>}
      <DocViewer key={key} active={active} loadBytes={loadBytes} sourceKey={key} kind="pdf" fileExt="pdf" label={dryerSheetFileName(form, sheet)} />
    </div>
  )
}
