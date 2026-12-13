"use client"

import { supabase } from "@/lib/supabase"

type InventoryDocumentType = "import" | "export" | "transfer"

type InventoryDocumentHeader = {
  id: string
  document_code: string
  document_date: string
  source_warehouse_id: string | null
  target_warehouse_id: string | null
  source_name: string | null
  recipient_name: string | null
  requester_name: string | null
  created_by: string | null
  status: "draft" | "posted" | "cancelled"
  notes: string | null
  posted_by: string | null
  posted_at: string | null
  posted_by_name: string | null
  cancelled_by: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  approved_by: string | null
  approved_by_name: string | null
  approved_at: string | null
  batch_id: string | null
}

type InventoryDocumentLine = {
  id: string
  item_id: string
  item_code: string
  item_name: string
  unit: string
  specification: string | null
  quantity: number
  lot_no: string | null
  expiry_date: string | null
  line_notes: string | null
  image_urls: string[] | null
  /** Đợt 5A (20261271): Mã nguồn gốc / Dây chuyền của dòng xuất. NULL khi chưa chạy migration. */
  ky_hieu_kt?: string | null
  day_chuyen?: string | null
}

export async function fetchInventoryDocumentByReference(
  factoryId: string,
  documentType: InventoryDocumentType,
  reference: { documentId?: string | null; code?: string | null },
) {
  const documentId = reference.documentId?.trim() || null
  const code = reference.code?.trim() || null

  if (!documentId && !code) {
    return null
  }

  const buildDocQuery = (fields: string) => {
    const q = supabase
      .from("inventory_documents")
      .select(fields)
      .eq("factory_id", factoryId)
      .eq("document_type", documentType)
    return documentId ? q.eq("id", documentId) : q.eq("document_code", code as string)
  }

  const FULL_FIELDS =
    "id, document_code, document_date, source_warehouse_id, target_warehouse_id, source_name, recipient_name, requester_name, created_by, status, notes, posted_by, posted_at, cancelled_by, cancelled_at, cancel_reason, approved_by, approved_by_name, approved_at, batch_id"
  const AUDIT_FIELDS =
    "id, document_code, document_date, source_warehouse_id, target_warehouse_id, source_name, recipient_name, requester_name, created_by, status, notes, posted_by, posted_at, cancelled_by, cancelled_at, cancel_reason"
  const BASIC_FIELDS =
    "id, document_code, document_date, source_warehouse_id, target_warehouse_id, source_name, recipient_name, requester_name, created_by, status, notes"

  const fullResult = await buildDocQuery(FULL_FIELDS).maybeSingle()

  let rawDoc: Record<string, unknown> | null = null

  if (!fullResult.error) {
    rawDoc = fullResult.data as unknown as Record<string, unknown> | null
  } else {
    // Fallback: cột approved_by/batch_id có thể chưa chạy migration — thử lại thiếu 2 nhóm cột mới nhất
    const auditResult = await buildDocQuery(AUDIT_FIELDS).maybeSingle()
    if (!auditResult.error) {
      rawDoc = {
        ...(auditResult.data as unknown as Record<string, unknown>),
        approved_by: null,
        approved_by_name: null,
        approved_at: null,
        batch_id: null,
      }
    } else {
      // Fallback tiếp: audit columns cũ cũng chưa có (pending migration) — retry không có gì thêm
      const basicResult = await buildDocQuery(BASIC_FIELDS).maybeSingle()
      if (basicResult.error || !basicResult.data) return null
      rawDoc = {
        ...(basicResult.data as unknown as Record<string, unknown>),
        posted_by: null,
        posted_at: null,
        cancelled_by: null,
        cancelled_at: null,
        cancel_reason: null,
        approved_by: null,
        approved_by_name: null,
        approved_at: null,
        batch_id: null,
      }
    }
  }

  if (!rawDoc) return null

  const docData = rawDoc as unknown as InventoryDocumentHeader & { posted_by_name?: string | null }

  if (docData.posted_by) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", docData.posted_by)
      .maybeSingle()
    docData.posted_by_name = profile?.full_name ?? null
  } else {
    docData.posted_by_name = null
  }

  const LINE_FIELDS = "id, item_id, item_code, item_name, unit, specification, quantity, lot_no, expiry_date, line_notes, image_urls"
  const queryLines = (fields: string) =>
    supabase
      .from("inventory_document_lines")
      .select(fields)
      .eq("factory_id", factoryId)
      .eq("document_id", docData.id)
      .order("created_at", { ascending: true })
  // Đợt 5A: thử kèm 2 cột mới; chưa chạy migration 20261271 ⇒ đọc như cũ.
  let lineResult = await queryLines(`${LINE_FIELDS}, ky_hieu_kt, day_chuyen`)
  if (lineResult.error) lineResult = await queryLines(LINE_FIELDS)

  if (lineResult.error) {
    return null
  }

  return {
    document: docData,
    lines: (lineResult.data || []) as unknown as InventoryDocumentLine[],
  }
}
