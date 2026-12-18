import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, ProductionTaskStatus, TaskKind } from "@/lib/supabase/database.types";
import { PRODUCTION_TASK_DUE_DATE_COLUMNS, utcToday } from "./taskDeadline";

type TypedClient = SupabaseClient<Database>;

export const PRODUCTION_TASK_LIST_PAGE_SIZE = 200;

export interface ProductionTaskListFilters {
  overdueOnly: boolean;
  clientId?: string;
  status?: ProductionTaskStatus;
  taskKind?: TaskKind;
  includeCancelled: boolean;
  page: number;
}

async function fetchTaskPage(supabase: TypedClient, filters: ProductionTaskListFilters, page: number) {
  let request = supabase
    .from("production_tasks")
    .select(
      "id, client_id, title, status, task_kind, scheduled_post_date, production_start_date, wcheck_due_date, client_confirm_due_date, cancelled_at, cancel_reason",
      { count: "exact" },
    );

  if (!filters.includeCancelled) request = request.is("cancelled_at", null);
  if (filters.clientId) request = request.eq("client_id", filters.clientId);
  if (filters.status) request = request.eq("status", filters.status);
  if (filters.taskKind) request = request.eq("task_kind", filters.taskKind);
  if (filters.overdueOnly) {
    const today = utcToday();
    const anyDueDateBeforeToday = PRODUCTION_TASK_DUE_DATE_COLUMNS
      .map((column) => `${column}.lt.${today}`)
      .join(",");
    request = request.neq("status", "completed").or(anyDueDateBeforeToday);
  }

  const start = (page - 1) * PRODUCTION_TASK_LIST_PAGE_SIZE;
  return request
    .order("scheduled_post_date", { ascending: true, nullsFirst: false })
    .order("id", { ascending: true })
    .range(start, start + PRODUCTION_TASK_LIST_PAGE_SIZE - 1);
}

export async function listProductionTasks(
  supabase: TypedClient,
  filters: ProductionTaskListFilters,
) {
  const requestedPage = Math.max(1, Math.floor(filters.page));
  let result = await fetchTaskPage(supabase, filters, requestedPage);
  const totalCount = result.count ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalCount / PRODUCTION_TASK_LIST_PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);

  if (page !== requestedPage) result = await fetchTaskPage(supabase, filters, page);

  const [{ data: clients }, { data: tasks, error }] = await Promise.all([
    supabase.from("clients_view").select("id, company_name, shop_name").order("company_name"),
    Promise.resolve(result),
  ]);

  if (error) throw new Error(`制作タスクを取得できませんでした: ${error.message}`);

  return {
    tasks: tasks ?? [],
    clients: (clients ?? []).map((client) => ({
      id: client.id,
      name: client.shop_name ? `${client.company_name}（${client.shop_name}）` : client.company_name,
    })),
    totalCount,
    page,
    pageCount,
  };
}