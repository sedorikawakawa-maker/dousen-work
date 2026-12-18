"use server";

import { revalidatePath } from "next/cache";
import { getCurrentStaff } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cancelProductionTasksBulk } from "@/lib/scheduling/bulkTaskCancellation";

export interface BulkTaskCancellationActionState {
  error: string | null;
  success: string | null;
}

export async function cancelProductionTasksBulkAction(
  _previousState: BulkTaskCancellationActionState,
  formData: FormData,
): Promise<BulkTaskCancellationActionState> {
  const staff = await getCurrentStaff();
  if (!staff) return { error: "ログイン中の有効なスタッフのみ操作できます。", success: null };

  const taskIds = formData.getAll("taskIds").map((value) => String(value));
  const reason = String(formData.get("cancelReason") ?? "");
  const supabase = await createSupabaseServerClient();
  const result = await cancelProductionTasksBulk(supabase, taskIds, reason);

  if (result.error) return { error: result.error, success: null };

  revalidatePath("/tasks");
  revalidatePath("/", "layout");
  return { error: null, success: `${result.cancelledCount}件のタスクを取消しました。` };
}