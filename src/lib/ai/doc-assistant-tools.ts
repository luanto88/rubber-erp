// Facade re-export giữ tương thích ngược sau khi tách Modular Tool Registry (GĐ 1).
export {
  getTodayVN,
  loadAssistantActorContext,
  normalizeVi,
  resolveDepartmentFilter,
  type ActiveDepartment,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./tools/shared"
export { executeAssistantTool, getFunctionDeclarationsForActor } from "./tools/registry"
