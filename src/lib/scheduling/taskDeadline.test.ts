import { describe, expect, it } from "vitest";
import { isProductionTaskOverdue, relevantProductionTaskDueDates } from "./taskDeadline";
import type { ProductionTaskDeadlineFields } from "./taskDeadline";

function task(overrides: Partial<ProductionTaskDeadlineFields> = {}): ProductionTaskDeadlineFields {
  return {
    status: "production_waiting",
    production_start_date: null,
    wcheck_due_date: null,
    client_confirm_due_date: null,
    scheduled_post_date: null,
    ...overrides,
  };
}

describe("production task overdue filter", () => {
  it.each([
    "production_start_date",
    "wcheck_due_date",
    "client_confirm_due_date",
    "scheduled_post_date",
  ] as const)("dashboardで使う%sが今日より前なら期限超過", (column) => {
    expect(isProductionTaskOverdue(task({ [column]: "2026-12-16" }), "2026-12-17")).toBe(true);
  });

  it("関連日付のうち最も早い日を基準にし、今日の期限は期限超過にしない", () => {
    expect(isProductionTaskOverdue(task({
      production_start_date: "2026-12-16",
      scheduled_post_date: "2026-12-20",
    }), "2026-12-17")).toBe(true);
    expect(isProductionTaskOverdue(task({ wcheck_due_date: "2026-12-17" }), "2026-12-17")).toBe(false);
  });

  it("完了済み・期限未設定は期限超過ではない", () => {
    expect(isProductionTaskOverdue(task({ status: "completed", scheduled_post_date: "2026-12-01" }), "2026-12-17")).toBe(false);
    expect(isProductionTaskOverdue(task(), "2026-12-17")).toBe(false);
    expect(relevantProductionTaskDueDates(task())).toEqual([]);
  });
});