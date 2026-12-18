"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { PRODUCTION_TASK_STATUS_LABELS } from "@/lib/clients/labels";
import type { ProductionTaskStatus, TaskKind } from "@/lib/supabase/database.types";
import {
  getSelectableTaskIds,
  clearTaskSelection,
  selectDisplayedTaskIds,
  setTaskSelected,
  type SelectableProductionTask,
} from "@/lib/scheduling/taskListSelection";
import {
  cancelProductionTasksBulkAction,
  type BulkTaskCancellationActionState,
} from "./actions";

interface ProductionTaskListItem extends SelectableProductionTask {
  client_id: string;
  title: string;
  status: ProductionTaskStatus;
  task_kind: TaskKind;
  scheduled_post_date: string | null;
  production_start_date: string | null;
  wcheck_due_date: string | null;
  client_confirm_due_date: string | null;
  cancel_reason: string | null;
}

const INITIAL_ACTION_STATE: BulkTaskCancellationActionState = { error: null, success: null };

function dateLabel(date: string | null): string {
  return date ?? "未設定";
}

export function BulkProductionTaskCancellation({
  tasks,
  clientNameById,
  totalCount,
  page,
  pageCount,
  previousPageHref,
  nextPageHref,
}: {
  tasks: ProductionTaskListItem[];
  clientNameById: Record<string, string>;
  totalCount: number;
  page: number;
  pageCount: number;
  previousPageHref: string | null;
  nextPageHref: string | null;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [state, formAction, pending] = useActionState(cancelProductionTasksBulkAction, INITIAL_ACTION_STATE);
  const selectableIds = getSelectableTaskIds(tasks);
  const allVisibleSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));
  const firstItem = totalCount === 0 ? 0 : (page - 1) * 200 + 1;
  const lastItem = Math.min(page * 200, totalCount);

  useEffect(() => {
    if (state.success) setSelectedIds([]);
  }, [state.success]);

  function confirmCancellation(event: FormEvent<HTMLFormElement>) {
    const formData = new FormData(event.currentTarget);
    const reason = String(formData.get("cancelReason") ?? "").trim();
    if (selectedIds.length === 0 || !reason) {
      event.preventDefault();
      return;
    }

    const message = `選択した${selectedIds.length}件のタスクを取消します。\n取消後、recurringタスクは同じ予定から自動再生成されません。\n履歴は削除されません。`;
    if (!window.confirm(message)) event.preventDefault();
  }

  return (
    <section className="flex flex-col gap-4">
      {state.error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</p> : null}
      {state.success ? <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{state.success}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white p-3">
        <p className="text-sm text-neutral-700">
          該当 {totalCount.toLocaleString()}件 ／ 表示 {firstItem.toLocaleString()}–{lastItem.toLocaleString()}件 ／ 選択中 <strong>{selectedIds.length}</strong>件
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={selectableIds.length === 0 || allVisibleSelected || pending}
            onClick={() => setSelectedIds((current) => selectDisplayedTaskIds(current, tasks))}
            className="rounded-full border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            表示中をすべて選択
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0 || pending}
            onClick={() => setSelectedIds(clearTaskSelection())}
            className="rounded-full border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            すべて解除
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {tasks.map((task) => {
          const cancelled = task.cancelled_at !== null;
          return (
            <article
              key={task.id}
              className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-2xl border bg-white p-3 sm:p-4 md:grid-cols-[auto_minmax(220px,1.5fr)_repeat(3,minmax(110px,1fr))] md:items-center ${
                cancelled ? "border-neutral-200 opacity-70" : "border-neutral-200"
              }`}
            >
              <input
                type="checkbox"
                aria-label={`${task.title}を選択`}
                checked={selectedIds.includes(task.id)}
                disabled={cancelled || pending}
                onChange={(event) => setSelectedIds((current) => setTaskSelected(current, task, event.target.checked))}
                className="mt-1 h-5 w-5 accent-[var(--accent)] md:mt-0"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link href={`/tasks/${task.id}`} className="break-words font-semibold text-neutral-900 hover:underline">
                    {task.title}
                  </Link>
                  <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs text-neutral-700">
                    {task.task_kind === "recurring" ? "定期" : "スポット"}
                  </span>
                  {cancelled ? (
                    <span className="rounded-full bg-neutral-200 px-2.5 py-1 text-xs text-neutral-600">取消済み</span>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-sm text-neutral-600">{clientNameById[task.client_id] ?? "不明な顧客"}</p>
                {cancelled && task.cancel_reason ? <p className="mt-1 text-xs text-neutral-500">取消理由: {task.cancel_reason}</p> : null}
              </div>
              <div className="col-start-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-neutral-600 md:col-start-auto md:block">
                <span className="font-medium text-neutral-800">{PRODUCTION_TASK_STATUS_LABELS[task.status]}</span>
                <span className="md:mt-1 md:block">投稿予定 {dateLabel(task.scheduled_post_date)}</span>
              </div>
              <div className="col-start-2 grid grid-cols-2 gap-2 text-xs text-neutral-600 md:col-start-auto md:block">
                <span>制作開始 {dateLabel(task.production_start_date)}</span>
                <span className="md:mt-1 md:block">Wチェック {dateLabel(task.wcheck_due_date)}</span>
                <span className="col-span-2 md:mt-1 md:block">顧客確認 {dateLabel(task.client_confirm_due_date)}</span>
              </div>
            </article>
          );
        })}
        {tasks.length === 0 ? (
          <p className="rounded-2xl bg-white py-10 text-center text-sm text-neutral-500">該当するタスクはありません。</p>
        ) : null}
      </div>

      {pageCount > 1 ? (
        <nav aria-label="制作タスク一覧ページ" className="flex items-center justify-center gap-3">
          {previousPageHref ? <Link className="rounded-full border border-neutral-300 px-4 py-2 text-sm" href={previousPageHref}>前へ</Link> : null}
          <span className="text-sm text-neutral-600">{page} / {pageCount}ページ</span>
          {nextPageHref ? <Link className="rounded-full border border-neutral-300 px-4 py-2 text-sm" href={nextPageHref}>次へ</Link> : null}
        </nav>
      ) : null}

      {selectedIds.length > 0 ? (
        <form action={formAction} onSubmit={confirmCancellation} className="sticky bottom-2 z-10 rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-lg">
          {selectedIds.map((id) => <input key={id} type="hidden" name="taskIds" value={id} />)}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1 text-sm font-medium text-neutral-800">
              共通の取消理由（必須）
              <input
                type="text"
                name="cancelReason"
                required
                placeholder="例: 素材遅延により今月の投稿予定を整理"
                className="mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5 font-normal"
              />
            </label>
            <button
              type="submit"
              disabled={pending || selectedIds.length === 0}
              className="whitespace-nowrap rounded-full bg-red-700 px-5 py-3 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "取消中…" : `選択した${selectedIds.length}件をまとめて取消`}
            </button>
          </div>
          <p className="mt-2 text-xs text-neutral-600">最大200件まで。取消後もタスクと関連履歴は残ります。</p>
        </form>
      ) : null}
    </section>
  );
}