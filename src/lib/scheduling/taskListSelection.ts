export interface SelectableProductionTask {
  id: string;
  cancelled_at: string | null;
}

export function getSelectableTaskIds(tasks: SelectableProductionTask[]): string[] {
  return tasks.filter((task) => task.cancelled_at === null).map((task) => task.id);
}

export function selectDisplayedTaskIds(
  currentSelection: string[],
  displayedTasks: SelectableProductionTask[],
): string[] {
  return [...new Set([...currentSelection, ...getSelectableTaskIds(displayedTasks)])];
}

export function setTaskSelected(currentSelection: string[], task: SelectableProductionTask, selected: boolean): string[] {
  if (task.cancelled_at !== null) return currentSelection;
  return selected
    ? [...new Set([...currentSelection, task.id])]
    : currentSelection.filter((id) => id !== task.id);
}

export function clearTaskSelection(): string[] {
  return [];
}