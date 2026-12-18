import { redirect } from "next/navigation";
import Link from "next/link";
import { PageContainer } from "@/components/PageContainer";
import { getCurrentStaff } from "@/lib/auth/session";
import { PRODUCTION_TASK_STATUS_LABELS } from "@/lib/clients/labels";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ProductionTaskStatus, TaskKind } from "@/lib/supabase/database.types";
import { listProductionTasks } from "@/lib/scheduling/productionTaskList";
import { BulkProductionTaskCancellation } from "./BulkProductionTaskCancellation";

type SearchParams = Record<string, string | string[] | undefined>;

function valueOf(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function isProductionTaskStatus(value: string): value is ProductionTaskStatus {
  return Object.hasOwn(PRODUCTION_TASK_STATUS_LABELS, value);
}

function isTaskKind(value: string): value is TaskKind {
  return value === "recurring" || value === "spot";
}

export default async function ProductionTasksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const staff = await getCurrentStaff();
  if (!staff) redirect("/login");

  const clientId = valueOf(params.clientId);
  const rawStatus = valueOf(params.status);
  const rawTaskKind = valueOf(params.taskKind);
  const filters = {
    overdueOnly: valueOf(params.overdue) !== "0",
    clientId: clientId || undefined,
    status: isProductionTaskStatus(rawStatus) ? rawStatus : undefined,
    taskKind: isTaskKind(rawTaskKind) ? rawTaskKind : undefined,
    includeCancelled: valueOf(params.includeCancelled) === "1",
    page: Number.parseInt(valueOf(params.page) || "1", 10) || 1,
  };

  const supabase = await createSupabaseServerClient();
  const result = await listProductionTasks(supabase, filters);
  const clientNameById = Object.fromEntries(result.clients.map((client) => [client.id, client.name]));

  function filterHref(page: number): string {
    const query = new URLSearchParams();
    query.set("overdue", filters.overdueOnly ? "1" : "0");
    query.set("includeCancelled", filters.includeCancelled ? "1" : "0");
    if (filters.clientId) query.set("clientId", filters.clientId);
    if (filters.status) query.set("status", filters.status);
    if (filters.taskKind) query.set("taskKind", filters.taskKind);
    query.set("page", String(page));
    return `/tasks?${query.toString()}`;
  }

  const previousPageHref = result.page > 1 ? filterHref(result.page - 1) : null;
  const nextPageHref = result.page < result.pageCount ? filterHref(result.page + 1) : null;

  const componentKey = [
    filters.overdueOnly,
    filters.clientId,
    filters.status,
    filters.taskKind,
    filters.includeCancelled,
    result.page,
  ].join(":");

  return (
    <PageContainer variant="wide" className="gap-5 bg-neutral-50 py-6 sm:py-8">
      <header>
        <h1 className="text-xl font-semibold text-neutral-900">制作タスク</h1>
        <p className="mt-1 text-sm text-neutral-600">
          期限超過のみを初期表示します。期限はダッシュボードと同じ制作開始・Wチェック・顧客確認・投稿予定日のうち、最も早い日が今日より前の未完了タスクです。
        </p>
      </header>

      <form method="get" className="grid grid-cols-1 gap-2 rounded-2xl border border-neutral-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-xs font-medium text-neutral-600">
          期限
          <select name="overdue" defaultValue={filters.overdueOnly ? "1" : "0"} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-sm text-neutral-900">
            <option value="1">期限超過のみ</option>
            <option value="0">すべて</option>
          </select>
        </label>
        <label className="text-xs font-medium text-neutral-600">
          顧客
          <select name="clientId" defaultValue={filters.clientId ?? ""} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-sm text-neutral-900">
            <option value="">すべて</option>
            {result.clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-neutral-600">
          status
          <select name="status" defaultValue={filters.status ?? ""} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-sm text-neutral-900">
            <option value="">すべて</option>
            {Object.entries(PRODUCTION_TASK_STATUS_LABELS).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-neutral-600">
          タスク種別
          <select name="taskKind" defaultValue={filters.taskKind ?? ""} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-sm text-neutral-900">
            <option value="">すべて</option>
            <option value="recurring">recurring（定期）</option>
            <option value="spot">spot（スポット）</option>
          </select>
        </label>
        <label className="text-xs font-medium text-neutral-600">
          取消済み
          <select name="includeCancelled" defaultValue={filters.includeCancelled ? "1" : "0"} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-sm text-neutral-900">
            <option value="0">除外</option>
            <option value="1">表示する</option>
          </select>
        </label>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-5 lg:justify-end">
          <Link href="/tasks" className="rounded-full border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700">初期状態に戻す</Link>
          <button type="submit" className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-strong)]">絞り込む</button>
        </div>
      </form>

      <BulkProductionTaskCancellation
        key={componentKey}
        tasks={result.tasks}
        clientNameById={clientNameById}
        totalCount={result.totalCount}
        page={result.page}
        pageCount={result.pageCount}
        previousPageHref={previousPageHref}
        nextPageHref={nextPageHref}
      />
    </PageContainer>
  );
}