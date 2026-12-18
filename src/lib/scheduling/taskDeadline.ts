import type { Database } from "@/lib/supabase/database.types";

type ProductionTaskRow = Database["public"]["Tables"]["production_tasks"]["Row"];
export type ProductionTaskDeadlineFields = Pick<
  ProductionTaskRow,
  | "status"
  | "production_start_date"
  | "wcheck_due_date"
  | "client_confirm_due_date"
  | "scheduled_post_date"
>;

/** dashboardで「期限」として扱っている日付列。DB側の期限超過検索にも同じ列を使う。 */
export const PRODUCTION_TASK_DUE_DATE_COLUMNS = [
  "production_start_date",
  "wcheck_due_date",
  "client_confirm_due_date",
  "scheduled_post_date",
] as const;

export function relevantProductionTaskDueDates(task: ProductionTaskDeadlineFields): string[] {
  return PRODUCTION_TASK_DUE_DATE_COLUMNS
    .map((column) => task[column])
    .filter((date): date is string => date !== null);
}

/** dashboardの既存定義と同じく、完了以外で関連締切の最も早い日が今日より前なら期限超過。 */
export function isProductionTaskOverdue(task: ProductionTaskDeadlineFields, today = utcToday()): boolean {
  if (task.status === "completed") return false;
  const earliest = relevantProductionTaskDueDates(task).sort()[0];
  return earliest !== undefined && earliest < today;
}

export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}