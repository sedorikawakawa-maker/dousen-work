-- 複数の制作タスクを1トランザクションで取消するRPC。
-- 既存の個別取消メタデータ、immutable/audit trigger、関連履歴は変更しない。

create or replace function public.cancel_production_tasks_bulk(
  p_task_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_staff_id uuid;
  v_requested_count integer;
  v_locked_count integer;
  v_cancelled_count integer;
begin
  v_staff_id := public.current_staff_id();
  if v_staff_id is null then
    raise exception 'ログインが必要です';
  end if;

  if p_reason is null or btrim(p_reason) = '' then
    raise exception '取消理由を入力してください';
  end if;

  if p_task_ids is null or cardinality(p_task_ids) = 0 then
    raise exception '取消対象のタスクを選択してください';
  end if;

  v_requested_count := cardinality(p_task_ids);
  if v_requested_count > 200 then
    raise exception '一括取消は1回あたり200件までです';
  end if;

  if array_position(p_task_ids, null) is not null then
    raise exception '取消対象のタスクIDが不正です';
  end if;

  if (select count(distinct task_id) from unnest(p_task_ids) as ids(task_id)) <> v_requested_count then
    raise exception '取消対象のタスクIDが重複しています';
  end if;

  -- security invoker/RLS下で可視な対象のみをID順でロックする。
  -- 存在しない行・RLSで不可視の行が含まれる場合も件数不一致として全体拒否する。
  perform task.id
  from public.production_tasks as task
  where task.id = any (p_task_ids)
  order by task.id
  for update;
  get diagnostics v_locked_count = row_count;

  if v_locked_count <> v_requested_count then
    raise exception '取消対象に存在しない、または操作できないタスクが含まれています';
  end if;

  if exists (
    select 1
    from public.production_tasks as task
    where task.id = any (p_task_ids)
      and task.cancelled_at is not null
  ) then
    raise exception '取消対象に既に取消済みのタスクが含まれています';
  end if;

  -- 全件の存在・権限・未取消を確認し、ロックした後で一括更新する。
  -- 1件でも失敗すれば関数呼び出し全体がロールバックされる。
  update public.production_tasks
  set cancelled_at = now(),
      cancelled_by_staff_id = v_staff_id,
      cancel_reason = btrim(p_reason)
  where id = any (p_task_ids)
    and cancelled_at is null;
  get diagnostics v_cancelled_count = row_count;

  if v_cancelled_count <> v_requested_count then
    raise exception '取消対象が更新できませんでした。全件を取り消していません';
  end if;

  return v_cancelled_count;
end;
$$;

revoke all on function public.cancel_production_tasks_bulk(uuid[], text) from public;
revoke execute on function public.cancel_production_tasks_bulk(uuid[], text) from anon;
grant execute on function public.cancel_production_tasks_bulk(uuid[], text) to authenticated;