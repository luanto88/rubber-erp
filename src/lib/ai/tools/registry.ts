// Central Modular Tool Registry cho Trợ lý AI ERP Hợp nhất (34 Typed Tools / 9 Domain Modules / 17 phân hệ ERP).
// GĐ 1–9: ISO & Văn bản, Bảo trì, Kho, Nguyên liệu, Thành phẩm/Kho TP/Xuất kho, Điều xe & Mua vật tư,
//         Chất lượng/Quá trình/Định mức, Chấm công & KPI, Bản đồ lô/EUDR & Ghi chú nhanh.

import type { AssistantActorContext, ToolExecutionOutput } from "./shared"
import {
  ISO_DOCS_TOOL_NAMES,
  executeIsoDocsTool,
  getIsoDocsFunctionDeclarations,
} from "./iso-docs-tools"
import {
  MAINTENANCE_TOOL_NAMES,
  executeMaintenanceTool,
  getMaintenanceFunctionDeclarations,
} from "./maintenance-tools"
import {
  INVENTORY_TOOL_NAMES,
  executeInventoryTool,
  getInventoryFunctionDeclarations,
} from "./inventory-tools"
import {
  RAW_MATERIAL_TOOL_NAMES,
  executeRawMaterialTool,
  getRawMaterialFunctionDeclarations,
} from "./raw-material-tools"
import {
  PRODUCT_EXPORT_TOOL_NAMES,
  executeProductExportTool,
  getProductExportFunctionDeclarations,
} from "./product-export-tools"
import { DRYER_TOOL_NAMES, executeDryerTool, getDryerFunctionDeclarations } from "./dryer-tools"
import {
  DISPATCH_PURCHASE_TOOL_NAMES,
  executeDispatchPurchaseTool,
  getDispatchPurchaseFunctionDeclarations,
} from "./dispatch-purchase-tools"
import {
  QUALITY_PROCESS_NORMS_TOOL_NAMES,
  executeQualityProcessNormsTool,
  getQualityProcessNormsFunctionDeclarations,
} from "./quality-process-norms-tools"
import {
  HR_KPI_TOOL_NAMES,
  executeHrKpiTool,
  getHrKpiFunctionDeclarations,
} from "./hr-kpi-tools"
import {
  EUDR_NOTES_TOOL_NAMES,
  executeEudrNotesTool,
  getEudrNotesFunctionDeclarations,
} from "./eudr-notes-tools"

export function getFunctionDeclarationsForActor(ctx: AssistantActorContext): Array<Record<string, unknown>> {
  return [
    ...getIsoDocsFunctionDeclarations(ctx),
    ...getMaintenanceFunctionDeclarations(ctx),
    ...getInventoryFunctionDeclarations(ctx),
    ...getRawMaterialFunctionDeclarations(ctx),
    ...getProductExportFunctionDeclarations(ctx),
    ...getDryerFunctionDeclarations(ctx),
    ...getDispatchPurchaseFunctionDeclarations(ctx),
    ...getQualityProcessNormsFunctionDeclarations(ctx),
    ...getHrKpiFunctionDeclarations(ctx),
    ...getEudrNotesFunctionDeclarations(ctx),
  ]
}

export async function executeAssistantTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (ISO_DOCS_TOOL_NAMES.has(toolName)) {
    return executeIsoDocsTool(ctx, toolName, args)
  }
  if (MAINTENANCE_TOOL_NAMES.has(toolName)) {
    return executeMaintenanceTool(ctx, toolName, args)
  }
  if (INVENTORY_TOOL_NAMES.has(toolName)) {
    return executeInventoryTool(ctx, toolName, args)
  }
  if (RAW_MATERIAL_TOOL_NAMES.has(toolName)) {
    return executeRawMaterialTool(ctx, toolName, args)
  }
  if (PRODUCT_EXPORT_TOOL_NAMES.has(toolName)) {
    return executeProductExportTool(ctx, toolName, args)
  }
  if (DRYER_TOOL_NAMES.has(toolName)) {
    return executeDryerTool(ctx, toolName, args)
  }
  if (DISPATCH_PURCHASE_TOOL_NAMES.has(toolName)) {
    return executeDispatchPurchaseTool(ctx, toolName, args)
  }
  if (QUALITY_PROCESS_NORMS_TOOL_NAMES.has(toolName)) {
    return executeQualityProcessNormsTool(ctx, toolName, args)
  }
  if (HR_KPI_TOOL_NAMES.has(toolName)) {
    return executeHrKpiTool(ctx, toolName, args)
  }
  if (EUDR_NOTES_TOOL_NAMES.has(toolName)) {
    return executeEudrNotesTool(ctx, toolName, args)
  }
  return {
    toolName,
    modelResponse: { error: `Công cụ không tồn tại hoặc chưa kích hoạt: ${toolName}` },
    cards: [],
    quickActions: [],
  }
}
