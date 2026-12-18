import { describe, expect, it } from "vitest";
import {
  clearTaskSelection,
  getSelectableTaskIds,
  selectDisplayedTaskIds,
  setTaskSelected,
} from "./taskListSelection";

const displayed = [
  { id: "task-1", cancelled_at: null },
  { id: "task-2", cancelled_at: null },
  { id: "task-3", cancelled_at: "2026-12-01T00:00:00Z" },
];

describe("production task list selection", () => {
  it("表示中の未取消タスクだけをすべて選択する", () => {
    expect(selectDisplayedTaskIds([], displayed)).toEqual(["task-1", "task-2"]);
    expect(getSelectableTaskIds(displayed)).not.toContain("task-3");
  });

  it("個別選択と解除を行い、取消済みタスクは選択できない", () => {
    expect(setTaskSelected([], displayed[0], true)).toEqual(["task-1"]);
    expect(setTaskSelected(["task-1"], displayed[1], true)).toEqual(["task-1", "task-2"]);
    expect(setTaskSelected(["task-1", "task-2"], displayed[0], false)).toEqual(["task-2"]);
    expect(setTaskSelected(["task-1"], displayed[2], true)).toEqual(["task-1"]);
  });

  it("選択をすべて解除する", () => {
    expect(clearTaskSelection()).toEqual([]);
  });
});