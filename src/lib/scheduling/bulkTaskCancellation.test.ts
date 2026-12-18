import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import {
  cancelProductionTasksBulk,
  MAX_BULK_PRODUCTION_TASK_CANCELLATION,
} from "./bulkTaskCancellation";

const UUIDS = Array.from({ length: 201 }, (_, index) =>
  `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);

function createSupabaseStub(result: { data: number | null; error: { message: string } | null }) {
  const rpc = vi.fn(async () => result);
  const client = { rpc } as unknown as SupabaseClient<Database>;
  return { client, rpc };
}

describe("cancelProductionTasksBulk", () => {
  it.each([1, 10])("%i件を1回の専用RPCで実行し、共通理由をtrimする", async (count) => {
    const { client, rpc } = createSupabaseStub({ data: count, error: null });
    const ids = UUIDS.slice(0, count);
    const result = await cancelProductionTasksBulk(client, ids, "  素材遅延のため整理  ");

    expect(result).toEqual({ error: null, cancelledCount: count });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("cancel_production_tasks_bulk", {
      p_task_ids: ids,
      p_reason: "素材遅延のため整理",
    });
  });

  it("最大200件を受け付ける", async () => {
    const { client, rpc } = createSupabaseStub({ data: 200, error: null });
    const result = await cancelProductionTasksBulk(
      client,
      UUIDS.slice(0, MAX_BULK_PRODUCTION_TASK_CANCELLATION),
      "理由",
    );
    expect(result.cancelledCount).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ids: [], reason: "理由", message: "タスクを選択" },
    { ids: [UUIDS[0]], reason: "   ", message: "取消理由" },
    { ids: [UUIDS[0], UUIDS[0]], reason: "理由", message: "重複" },
    { ids: ["not-a-uuid"], reason: "理由", message: "IDが不正" },
  ])("不正入力をRPC前に拒否する: $message", async ({ ids, reason, message }) => {
    const { client, rpc } = createSupabaseStub({ data: null, error: null });
    const result = await cancelProductionTasksBulk(client, ids, reason);
    expect(result.error).toContain(message);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("200件を超える選択を拒否する", async () => {
    const { client, rpc } = createSupabaseStub({ data: null, error: null });
    const result = await cancelProductionTasksBulk(client, UUIDS, "理由");
    expect(result.error).toContain("200件まで");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("RPCエラーを返し、直接テーブル更新を行わない", async () => {
    const { client, rpc } = createSupabaseStub({ data: null, error: { message: "既に取消済み" } });
    const result = await cancelProductionTasksBulk(client, [UUIDS[0]], "理由");
    expect(result.error).toBe("既に取消済み");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});