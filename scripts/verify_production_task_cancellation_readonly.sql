-- =============================================================================
-- verify_production_task_cancellation_readonly.sql
--
-- 用途: 以下 3 本の migration 適用後の read-only 確認。
--         ・supabase/migrations/20261026000001_production_task_cancellation.sql
--         ・supabase/migrations/20261118000001_production_task_cancellation_all_statuses.sql
--         ・supabase/migrations/20261217000001_production_tasks_bulk_cancellation.sql
--       （全status・recurring/spot両方と、一括取消RPCが対象）
--
-- ・SELECT のみ。DDL / DML / 関数呼び出し（cancel_production_task）は一切行わない。
-- ・1本のSELECTで「check / expected / actual / ok」の一覧を返す。
--   ok が全行 true であれば合格。false の行があれば migration 未適用 or 差分あり。
-- ・最終行 "__SUMMARY__" に総数と失敗数をまとめる。
-- =============================================================================

with
fn as (
  select p.oid, p.prosecdef, p.prosrc, p.proacl, p.proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'cancel_production_task'
    and pg_get_function_identity_arguments(p.oid) = 'p_task_id uuid, p_reason text'
),
bulk_fn as (
       select p.oid, p.prosecdef, p.prosrc, p.proacl, p.proconfig
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
              and p.proname = 'cancel_production_tasks_bulk'
              and pg_get_function_identity_arguments(p.oid) = 'p_task_ids uuid[], p_reason text'
),
fn_acl as (
  -- proacl が NULL の場合はデフォルト権限（PUBLIC に EXECUTE）とみなす
  select (a).grantee, (a).privilege_type
  from (
    select aclexplode(coalesce(fn.proacl, acldefault('f', (select proowner from pg_proc where oid = fn.oid)))) as a
    from fn
  ) s
),
bulk_fn_acl as (
  -- proacl が NULL の場合はデフォルト権限（PUBLIC に EXECUTE）とみなす
  select (a).grantee, (a).privilege_type
  from (
    select aclexplode(coalesce(bulk_fn.proacl, acldefault('f', (select proowner from pg_proc where oid = bulk_fn.oid)))) as a
    from bulk_fn
  ) s
),
staff_id_fn as (
  select p.prosrc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'current_staff_id'
    and pg_get_function_identity_arguments(p.oid) = ''
),
post_fn as (
  select p.oid, p.prosecdef, p.prosrc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'cancel_post_record'
    and pg_get_function_identity_arguments(p.oid) = 'p_post_record_id uuid, p_staff_id uuid, p_reason text'
),
log_fn as (
  select p.prosecdef, p.prosrc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'log_production_tasks_cancellation'
),
imm_fn as (
  select p.prosrc
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'enforce_production_tasks_cancelled_immutable'
),
trg as (
  select t.tgname, t.tgenabled, t.tgtype, pr.proname as fn_name
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc pr on pr.oid = t.tgfoid
  where n.nspname = 'public' and c.relname = 'production_tasks' and not t.tgisinternal
),
pol as (
  select policyname, cmd, roles::text as roles, qual, with_check
  from pg_policies
  where schemaname = 'public' and tablename = 'production_tasks'
),
cols as (
  select column_name, data_type, is_nullable
  from information_schema.columns
  where table_schema = 'public' and table_name = 'production_tasks'
    and column_name in ('cancelled_at', 'cancelled_by_staff_id', 'cancel_reason')
),
pt_json as (
  select to_jsonb(pt) as j from public.production_tasks pt
),
checks as (
  -- ----------------------------------------------------------------- 列
  select 10 as ord, 'column production_tasks.cancelled_at (timestamptz, nullable)' as check_name,
         'exists' as expected,
         coalesce((select data_type::text || ' / nullable=' || is_nullable::text from cols where column_name = 'cancelled_at'), 'MISSING') as actual,
         exists (select 1 from cols where column_name = 'cancelled_at'
                 and data_type = 'timestamp with time zone' and is_nullable = 'YES') as ok
  union all
  select 11, 'column production_tasks.cancelled_by_staff_id (uuid, nullable)', 'exists',
         coalesce((select data_type::text || ' / nullable=' || is_nullable::text from cols where column_name = 'cancelled_by_staff_id'), 'MISSING'),
         exists (select 1 from cols where column_name = 'cancelled_by_staff_id'
                 and data_type = 'uuid' and is_nullable = 'YES')
  union all
  select 12, 'FK cancelled_by_staff_id -> staff(id)', 'exists',
         coalesce((select string_agg(conname::text, ',') from pg_constraint
                   where conrelid = 'public.production_tasks'::regclass and contype = 'f'
                     and confrelid = 'public.staff'::regclass
                     and pg_get_constraintdef(oid) ilike '%(cancelled_by_staff_id)%'), 'MISSING'),
         exists (select 1 from pg_constraint
                 where conrelid = 'public.production_tasks'::regclass and contype = 'f'
                   and confrelid = 'public.staff'::regclass
                   and pg_get_constraintdef(oid) ilike '%(cancelled_by_staff_id)%')
  union all
  select 13, 'column production_tasks.cancel_reason (text, nullable)', 'exists',
         coalesce((select data_type::text || ' / nullable=' || is_nullable::text from cols where column_name = 'cancel_reason'), 'MISSING'),
         exists (select 1 from cols where column_name = 'cancel_reason'
                 and data_type = 'text' and is_nullable = 'YES')

  -- ----------------------------------------------------------------- CHECK制約
  union all
  select 20, 'CHECK production_tasks_cancel_reason_required', 'cancelled_at IS NULL OR cancel_reason IS NOT NULL',
         coalesce((select pg_get_constraintdef(oid) from pg_constraint
                   where conname = 'production_tasks_cancel_reason_required'
                     and conrelid = 'public.production_tasks'::regclass), 'MISSING'),
         exists (select 1 from pg_constraint
                 where conname = 'production_tasks_cancel_reason_required'
                   and conrelid = 'public.production_tasks'::regclass
                   and contype = 'c' and convalidated
                   and pg_get_constraintdef(oid) ilike '%cancelled_at is null%'
                   and pg_get_constraintdef(oid) ilike '%cancel_reason is not null%')

  -- ----------------------------------------------------------------- immutable trigger
  union all
  select 30, 'trigger production_tasks_enforce_cancelled_immutable (BEFORE UPDATE, ROW, enabled)',
         'exists -> enforce_production_tasks_cancelled_immutable',
         coalesce((select fn_name::text || ' / enabled=' || tgenabled::text || ' / tgtype=' || tgtype::text
                   from trg where tgname = 'production_tasks_enforce_cancelled_immutable'), 'MISSING'),
         -- tgtype: ROW(1) + BEFORE(2) + UPDATE(16) = 19
         exists (select 1 from trg where tgname = 'production_tasks_enforce_cancelled_immutable'
                 and fn_name = 'enforce_production_tasks_cancelled_immutable'
                 and tgenabled <> 'D' and tgtype = 19)
  union all
  select 31, 'immutable fn body checks old.cancelled_at is not null and raises', 'contains',
         coalesce((select case when prosrc ilike '%old.cancelled_at is not null%' and prosrc ilike '%raise exception%'
                               then 'ok' else 'body mismatch' end from imm_fn), 'MISSING'),
         exists (select 1 from imm_fn where prosrc ilike '%old.cancelled_at is not null%' and prosrc ilike '%raise exception%')

  -- ----------------------------------------------------------------- cancellation log trigger
  union all
  select 40, 'trigger production_tasks_log_cancellation (AFTER UPDATE, ROW, enabled)',
         'exists -> log_production_tasks_cancellation',
         coalesce((select fn_name::text || ' / enabled=' || tgenabled::text || ' / tgtype=' || tgtype::text
                   from trg where tgname = 'production_tasks_log_cancellation'), 'MISSING'),
         -- tgtype: ROW(1) + UPDATE(16) = 17 （AFTER は BEFORE ビットなし）
         exists (select 1 from trg where tgname = 'production_tasks_log_cancellation'
                 and fn_name = 'log_production_tasks_cancellation'
                 and tgenabled <> 'D' and tgtype = 17)
  union all
  select 41, 'log fn: security definer + action production_task_cancelled', 'definer=true, contains action',
         coalesce((select 'definer=' || prosecdef::text from log_fn), 'MISSING'),
         exists (select 1 from log_fn where prosecdef
                 and prosrc ilike '%production_task_cancelled%'
                 and prosrc ilike '%old.cancelled_at is null and new.cancelled_at is not null%')
  union all
  select 42, 'log fn: title / notes をログへ入れていない', 'no new.title / new.notes',
         coalesce((select case when prosrc ilike '%new.title%' or prosrc ilike '%new.notes%'
                               then 'FOUND title/notes' else 'ok' end from log_fn), 'MISSING'),
         exists (select 1 from log_fn where prosrc not ilike '%new.title%' and prosrc not ilike '%new.notes%')

  -- ----------------------------------------------------------------- RPC
  union all
  select 50, 'function public.cancel_production_task(uuid, text)', 'exists',
         case when exists (select 1 from fn) then 'exists' else 'MISSING' end,
         exists (select 1 from fn)
  union all
  select 51, 'cancel_production_task is SECURITY INVOKER', 'prosecdef=false',
         coalesce((select 'prosecdef=' || prosecdef::text from fn), 'MISSING'),
         exists (select 1 from fn where not prosecdef)
  union all
  select 52, 'cancel_production_task search_path=public', 'proconfig contains search_path=public',
         coalesce((select coalesce(array_to_string(proconfig, ','), '(none)') from fn), 'MISSING'),
         exists (select 1 from fn where 'search_path=public' = any (coalesce(proconfig, '{}')))
  union all
  select 53, 'authenticated has EXECUTE', 'true',
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE')::text from fn), 'MISSING'),
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') from fn), false)
  union all
  select 54, 'anon has NO EXECUTE (PUBLIC経由も含む)', 'false',
         coalesce((select has_function_privilege('anon', oid, 'EXECUTE')::text from fn), 'MISSING'),
         coalesce((select not has_function_privilege('anon', oid, 'EXECUTE') from fn), false)
  union all
  select 55, 'PUBLIC has NO EXECUTE', 'no ACL entry for grantee=0(PUBLIC)',
         case when not exists (select 1 from fn) then 'MISSING'
              when exists (select 1 from fn_acl where grantee = 0 and privilege_type = 'EXECUTE') then 'PUBLIC EXECUTE granted'
              else 'none' end,
         exists (select 1 from fn)
           and not exists (select 1 from fn_acl where grantee = 0 and privilege_type = 'EXECUTE')
  union all
  select 56, 'RPC uses public.current_staff_id()', 'contains',
         coalesce((select case when prosrc ilike '%current_staff_id()%' then 'ok' else 'not found' end from fn), 'MISSING'),
         exists (select 1 from fn where prosrc ilike '%current_staff_id()%')
  union all
  select 57, 'RPC locks row with FOR UPDATE', 'contains',
         coalesce((select case when prosrc ~* 'for\s+update' then 'ok' else 'not found' end from fn), 'MISSING'),
         exists (select 1 from fn where prosrc ~* 'for\s+update')
  union all
  select 58, 'RPC guards: already cancelled / empty reason / not found', 'all contained',
         coalesce((select concat_ws(',',
                    case when prosrc ilike '%v_cancelled_at is not null%' then 'already_cancelled' end,
                    case when prosrc ilike '%btrim(p_reason)%' then 'empty_reason' end,
                    case when prosrc ilike '%見つかりません%' then 'not_found' end) from fn), 'MISSING'),
         exists (select 1 from fn
                 where prosrc ilike '%v_cancelled_at is not null%'
                   and prosrc ilike '%btrim(p_reason)%'
                   and prosrc ilike '%見つかりません%')
  union all
  -- 20261118000001: task_kind / status による取消制限が無いこと（全status・recurring/spot を取消可能）
  select 58.1, 'RPC has NO task_kind / status restriction (20261118000001)', 'no recurring / production_waiting / v_status',
         coalesce((select case when prosrc ilike '%''recurring''%' or prosrc ilike '%''production_waiting''%'
                                    or prosrc ilike '%v_status%' or prosrc ilike '%v_task_kind%'
                               then 'OLD RESTRICTION FOUND' else 'none' end from fn), 'MISSING'),
         exists (select 1 from fn
                 where prosrc not ilike '%''recurring''%'
                   and prosrc not ilike '%''production_waiting''%'
                   and prosrc not ilike '%v_status%'
                   and prosrc not ilike '%v_task_kind%')
  union all
  select 58.2, 'RPC does not change status (sets only cancelled_* columns)', 'no "status =" in UPDATE',
         coalesce((select case when prosrc ~* 'set[^;]*\mstatus\s*=' then 'STATUS UPDATE FOUND' else 'ok' end from fn), 'MISSING'),
         exists (select 1 from fn where prosrc !~* 'set[^;]*\mstatus\s*=')
  union all
  select 59, 'RPC does not DELETE', 'no DELETE statement',
         coalesce((select case when prosrc ~* '\mdelete\s+from\M' then 'DELETE FOUND' else 'ok' end from fn), 'MISSING'),
         exists (select 1 from fn where prosrc !~* '\mdelete\s+from\M')

  -- ----------------------------------------------------------------- bulk RPC (20261217000001)
  union all
  select 100, 'function public.cancel_production_tasks_bulk(uuid[], text)', 'exists',
         case when exists (select 1 from bulk_fn) then 'exists' else 'MISSING' end,
         exists (select 1 from bulk_fn)
  union all
  select 101, 'bulk RPC is SECURITY INVOKER', 'prosecdef=false',
         coalesce((select 'prosecdef=' || prosecdef::text from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where not prosecdef)
  union all
  select 102, 'bulk RPC search_path=public', 'proconfig contains search_path=public',
         coalesce((select coalesce(array_to_string(proconfig, ','), '(none)') from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where 'search_path=public' = any (coalesce(proconfig, '{}')))
  union all
  select 103, 'bulk RPC authenticated has EXECUTE', 'true',
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE')::text from bulk_fn), 'MISSING'),
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') from bulk_fn), false)
  union all
  select 104, 'bulk RPC anon has NO EXECUTE (PUBLIC経由も含む)', 'false',
         coalesce((select has_function_privilege('anon', oid, 'EXECUTE')::text from bulk_fn), 'MISSING'),
         coalesce((select not has_function_privilege('anon', oid, 'EXECUTE') from bulk_fn), false)
  union all
  select 105, 'bulk RPC PUBLIC has NO EXECUTE', 'no ACL entry for grantee=0(PUBLIC)',
         case when not exists (select 1 from bulk_fn) then 'MISSING'
              when exists (select 1 from bulk_fn_acl where grantee = 0 and privilege_type = 'EXECUTE') then 'PUBLIC EXECUTE granted'
              else 'none' end,
         exists (select 1 from bulk_fn)
           and not exists (select 1 from bulk_fn_acl where grantee = 0 and privilege_type = 'EXECUTE')
  union all
       select 106, 'bulk RPC checks current_staff_id() and active staff', 'current_staff_id + active-only helper + NULL rejection',
                             coalesce((select case when b.prosrc ilike '%current_staff_id()%'
                                                                                                                 and b.prosrc ilike '%v_staff_id is null%'
                                                                                                                 and s.prosrc ilike '%is_active = true%'
                                                                                                          then 'RPC guard and active-only helper found' else 'missing/mismatch' end
                                                                from bulk_fn b cross join staff_id_fn s), 'MISSING'),
                             exists (select 1 from bulk_fn b cross join staff_id_fn s
                                                         where b.prosrc ilike '%current_staff_id()%'
                                                                and b.prosrc ilike '%v_staff_id is null%'
                                                                and s.prosrc ilike '%is_active = true%')
  union all
  select 107, 'bulk RPC locks selected rows FOR UPDATE', 'contains FOR UPDATE',
         coalesce((select case when prosrc ~* 'for\s+update' then 'found' else 'missing' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ~* 'for\s+update')
  union all
  select 108, 'bulk RPC rejects empty/NULL ID array and empty reason', 'guards present',
         coalesce((select concat_ws(',',
                    case when prosrc ilike '%p_task_ids is null%' and prosrc ilike '%cardinality(p_task_ids) = 0%' then 'empty_ids' end,
                    case when prosrc ilike '%p_reason is null%' and prosrc ilike '%btrim(p_reason)%' then 'empty_reason' end) from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ilike '%p_task_ids is null%'
                   and prosrc ilike '%cardinality(p_task_ids) = 0%'
                   and prosrc ilike '%p_reason is null%'
                   and prosrc ilike '%btrim(p_reason)%')
  union all
  select 109, 'bulk RPC rejects requests above 200 IDs', 'v_requested_count > 200',
         coalesce((select case when prosrc ilike '%v_requested_count > 200%' then 'guard present' else 'missing' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ilike '%v_requested_count > 200%')
  union all
  select 110, 'bulk RPC rejects duplicate IDs', 'count(distinct task_id) validation',
         coalesce((select case when prosrc ilike '%count(distinct task_id)%' then 'guard present' else 'missing' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ilike '%count(distinct task_id)%')
  union all
  select 111, 'bulk RPC rejects missing/inaccessible IDs as a whole', 'locked count compared to requested count',
         coalesce((select case when prosrc ilike '%v_locked_count <> v_requested_count%'
                               and prosrc ilike '%操作できないタスクが含まれています%'
                               then 'guard present' else 'missing' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ilike '%v_locked_count <> v_requested_count%'
                   and prosrc ilike '%操作できないタスクが含まれています%')
  union all
  select 112, 'bulk RPC rejects already-cancelled task mixed into batch', 'cancelled_at IS NOT NULL guard',
         coalesce((select case when prosrc ilike '%task.cancelled_at is not null%'
                               and prosrc ilike '%既に取消済みのタスクが含まれています%'
                               then 'guard present' else 'missing' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc ilike '%task.cancelled_at is not null%'
                   and prosrc ilike '%既に取消済みのタスクが含まれています%')
  union all
  select 113, 'bulk RPC has no recurring/spot restriction', 'no task_kind guard',
         coalesce((select case when prosrc ilike '%task_kind%' then 'task_kind reference found' else 'no task_kind restriction' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc not ilike '%task_kind%')
  union all
  select 114, 'bulk RPC has no status restriction and does not update status', 'no status predicate or assignment',
         coalesce((select case when prosrc ~* 'where[^;]*\mstatus\s*=' or prosrc ~* 'set[^;]*\mstatus\s*='
                               then 'status restriction/update found' else 'no status restriction/update' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc !~* 'where[^;]*\mstatus\s*='
                   and prosrc !~* 'set[^;]*\mstatus\s*=')
  union all
  select 115, 'bulk RPC does not DELETE production_tasks', 'no DELETE statement',
         coalesce((select case when prosrc ~* '\mdelete\s+from\M' then 'DELETE FOUND' else 'ok' end from bulk_fn), 'MISSING'),
         exists (select 1 from bulk_fn where prosrc !~* '\mdelete\s+from\M')
  union all
  select 116, 'bulk RPC updates only cancellation metadata after full validation', 'cancelled_* SET and affected-row count checked',
                             coalesce((select case when prosrc ~* 'cancelled_at\s*=\s*now\s*\(\s*\)'
                                                                                                                 and prosrc ~* 'cancelled_by_staff_id\s*=\s*v_staff_id'
                                                                                                                 and prosrc ~* 'cancel_reason\s*=\s*btrim\s*\(\s*p_reason\s*\)'
                                                                                                                 and prosrc ~* 'v_cancelled_count\s*<>\s*v_requested_count'
                               then 'expected update/guard found' else 'body mismatch' end from bulk_fn), 'MISSING'),
                             exists (select 1 from bulk_fn where prosrc ~* 'cancelled_at\s*=\s*now\s*\(\s*\)'
                                                                and prosrc ~* 'cancelled_by_staff_id\s*=\s*v_staff_id'
                                                                and prosrc ~* 'cancel_reason\s*=\s*btrim\s*\(\s*p_reason\s*\)'
                                                                and prosrc ~* 'v_cancelled_count\s*<>\s*v_requested_count')
  union all
  select 117, 'existing production_task cancellation log trigger remains enabled', 'AFTER UPDATE -> log_production_tasks_cancellation',
         coalesce((select fn_name::text || ' / enabled=' || tgenabled::text from trg
                   where tgname = 'production_tasks_log_cancellation'), 'MISSING'),
         exists (select 1 from trg where tgname = 'production_tasks_log_cancellation'
                   and fn_name = 'log_production_tasks_cancellation' and tgenabled <> 'D' and tgtype = 17)
  union all
  select 118, 'bulk migration does not add/replace production_tasks RLS policies', 'existing three policies unchanged',
         (select count(*)::text || ' policies / DELETE-or-ALL=' || count(*) filter (where cmd in ('DELETE', 'ALL'))::text from pol),
         (select count(*) = 3 and count(*) filter (where cmd in ('DELETE', 'ALL')) = 0
            and bool_and(policyname in ('production_tasks_select', 'production_tasks_insert', 'production_tasks_update'))
          from pol)

  -- ----------------------------------------------------------------- RLS / policy
  union all
  select 60, 'RLS enabled on production_tasks', 'true',
         (select relrowsecurity::text from pg_class where oid = 'public.production_tasks'::regclass),
         (select relrowsecurity from pg_class where oid = 'public.production_tasks'::regclass)
  union all
  select 61, 'policy production_tasks_select (SELECT, authenticated, is_active_staff())', 'exists',
         coalesce((select cmd::text || ' ' || roles || ' using=' || coalesce(qual, '') from pol where policyname = 'production_tasks_select'), 'MISSING'),
         exists (select 1 from pol where policyname = 'production_tasks_select' and cmd = 'SELECT'
                 and roles = '{authenticated}' and qual ilike '%is_active_staff()%')
  union all
  select 62, 'policy production_tasks_insert (INSERT, authenticated, is_active_staff())', 'exists',
         coalesce((select cmd::text || ' ' || roles || ' check=' || coalesce(with_check, '') from pol where policyname = 'production_tasks_insert'), 'MISSING'),
         exists (select 1 from pol where policyname = 'production_tasks_insert' and cmd = 'INSERT'
                 and roles = '{authenticated}' and with_check ilike '%is_active_staff()%')
  union all
  select 63, 'policy production_tasks_update (UPDATE, authenticated, is_active_staff())', 'exists',
         coalesce((select cmd::text || ' ' || roles || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '') from pol where policyname = 'production_tasks_update'), 'MISSING'),
         exists (select 1 from pol where policyname = 'production_tasks_update' and cmd = 'UPDATE'
                 and roles = '{authenticated}' and qual ilike '%is_active_staff()%' and with_check ilike '%is_active_staff()%')
  union all
  select 64, 'NO DELETE / ALL policy on production_tasks', 'none',
         coalesce((select string_agg(policyname::text || '(' || cmd::text || ')', ',') from pol where cmd in ('DELETE', 'ALL')), 'none'),
         not exists (select 1 from pol where cmd in ('DELETE', 'ALL'))
  union all
  select 65, 'policy count on production_tasks', '3 (select/insert/update)',
         (select count(*)::text from pol),
         (select count(*) from pol) = 3

  -- ----------------------------------------------------------------- 再生成防止 UNIQUE index
  union all
  select 70, 'unique index production_tasks_unique_recurring (取消済み行を除外していない)',
         'unique, no cancelled_at in predicate',
         coalesce((select pg_get_indexdef(i.indexrelid) from pg_index i
                   join pg_class ic on ic.oid = i.indexrelid
                   where ic.relname = 'production_tasks_unique_recurring'), 'MISSING'),
         exists (select 1 from pg_index i
                 join pg_class ic on ic.oid = i.indexrelid
                 where ic.relname = 'production_tasks_unique_recurring'
                   and i.indrelid = 'public.production_tasks'::regclass
                   and i.indisunique and i.indisvalid
                   and pg_get_indexdef(i.indexrelid) ilike '%(client_id, schedule_rule_id, scheduled_post_date, post_type)%'
                   and pg_get_indexdef(i.indexrelid) not ilike '%cancelled_at%')

  -- ----------------------------------------------------------------- cancel_post_record（20261118000001）
  union all
  select 90, 'function public.cancel_post_record(uuid, uuid, text)', 'exists',
         case when exists (select 1 from post_fn) then 'exists' else 'MISSING' end,
         exists (select 1 from post_fn)
  union all
  select 91, 'cancel_post_record is SECURITY INVOKER', 'prosecdef=false',
         coalesce((select 'prosecdef=' || prosecdef::text from post_fn), 'MISSING'),
         exists (select 1 from post_fn where not prosecdef)
  union all
  select 92, 'cancel_post_record: 取消済みタスクの status を巻き戻さない', 'status=''completed'' and cancelled_at is null',
         coalesce((select case when prosrc ~* 'status\s*=\s*''completed''\s+and\s+cancelled_at\s+is\s+null'
                               then 'ok' else 'NOT FOUND (旧仕様の可能性)' end from post_fn), 'MISSING'),
         exists (select 1 from post_fn where prosrc ~* 'status\s*=\s*''completed''\s+and\s+cancelled_at\s+is\s+null')
  union all
  select 93, 'cancel_post_record: authenticated has EXECUTE', 'true',
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE')::text from post_fn), 'MISSING'),
         coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') from post_fn), false)
  union all
  select 94, 'cancel_post_record: post_records を DELETE しない', 'no DELETE statement',
         coalesce((select case when prosrc ~* '\mdelete\s+from\M' then 'DELETE FOUND' else 'ok' end from post_fn), 'MISSING'),
         exists (select 1 from post_fn where prosrc !~* '\mdelete\s+from\M')

  -- ----------------------------------------------------------------- 既存データ整合
  -- （列が未作成でもクエリ全体がエラーにならないよう to_jsonb 経由で参照する）
  union all
  select 80, 'existing rows: cancelled but no reason (should be 0)', '0',
         (select count(*)::text from pt_json where j->>'cancelled_at' is not null and j->>'cancel_reason' is null),
         (select count(*) from pt_json where j->>'cancelled_at' is not null and j->>'cancel_reason' is null) = 0
  union all
  select 81, 'existing rows: cancelled but no staff (should be 0)', '0',
         (select count(*)::text from pt_json where j->>'cancelled_at' is not null and j->>'cancelled_by_staff_id' is null),
         (select count(*) from pt_json where j->>'cancelled_at' is not null and j->>'cancelled_by_staff_id' is null) = 0
  union all
  select 82, 'info: cancelled production_tasks count', '(info)',
         (select count(*)::text from pt_json where j->>'cancelled_at' is not null),
         true
)
select ord, check_name, expected, actual, ok
from checks
union all
select 999, '__SUMMARY__', 'failed=0',
       'total=' || count(*)::text || ' failed=' || (count(*) filter (where not coalesce(ok, false)))::text,
       count(*) filter (where not coalesce(ok, false)) = 0
from checks
order by ord;
