import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

export const MAX_BULK_PRODUCTION_TASK_CANCELLATION = 200;

type TypedClient = SupabaseClient<Database>;

export interface BulkTaskCancellationResult {
  error: string | null;
  cancelledCount: number;
}

export async function cancelProductionTasksBulk(
  supabase: TypedClient,
  taskIds: string[],
  reason: string,
): Promise<BulkTaskCancellationResult> {
  const trimmedReason = reason.trim();
  if (taskIds.length === 0) {
    return { error: "取消対象のタスクを選択してください。", cancelledCount: 0 };
  }
  if (taskIds.length > MAX_BULK_PRODUCTION_TASK_CANCELLATION) {
    return { error: `一括取消は1回あたり${MAX_BULK_PRODUCTION_TASK_CANCELLATION}件までです。`, cancelledCount: 0 };
  }
  if (new Set(taskIds).size !== taskIds.length) {
    return { error: "取消対象のタスクIDが重複しています。", cancelledCount: 0 };
  }
  if (taskIds.some((id) => !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))) {
    return { error: "取消対象のタスクIDが不正です。", cancelledCount: 0 };
  }
  if (!trimmedReason) {
    return { error: "取消理由を入力してください。", cancelledCount: 0 };
  }

  const { data, error } = await supabase.rpc("cancel_production_tasks_bulk", {
    p_task_ids: taskIds,
    p_reason: trimmedReason,
  });

  if (error) return { error: error.message, cancelledCount: 0 };
  return { error: null, cancelledCount: data ?? 0 };
}