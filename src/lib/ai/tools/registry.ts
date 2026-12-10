// Central Modular Tool Registry cho Trợ lý AI ERP Hợp nhất.
// GĐ 1: ISO & Văn bản (Hybrid Search + ZIP + Excel).
// GĐ 2–5 sẽ gắn thêm các domain module: maintenance-tools, inventory-tools, raw-material-tools, product-export-tools.

import type { AssistantActorContext, ToolExecutionOutput } from "./shared"
import {
  ISO_DOCS_TOOL_NAMES,
  executeIsoDocsTool,
  getIsoDocsFunctionDeclarations,
} from "./iso-docs-tools"

export function getFunctionDeclarationsForActor(ctx: AssistantActorContext): Array<Record<string, unknown>> {
  return [
    ...getIsoDocsFunctionDeclarations(ctx),
    // GĐ 2: ...getMaintenanceFunctionDeclarations(ctx),
    // GĐ 3: ...getInventoryFunctionDeclarations(ctx),
    // GĐ 4: ...getRawMaterialFunctionDeclarations(ctx),
    // GĐ 5: ...getProductExportFunctionDeclarations(ctx),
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
  return {
    toolName,
    modelResponse: { error: `Công cụ không tồn tại hoặc chưa kích hoạt: ${toolName}` },
    cards: [],
    quickActions: [],
  }
}
