import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { notifyAssignedStaffOfNewMaterialSubmission } from "./queries";

type Row = Record<string, string | boolean | null>;
type QueryResult = { data: Row[]; error: null };

interface MockQueryBuilder {
  select: () => MockQueryBuilder;
  eq: (column: string, value: unknown) => MockQueryBuilder;
  is: (column: string, value: unknown) => MockQueryBuilder;
  insert: (values: Row[]) => Promise<{ error: null }>;
  then: (
    onfulfilled: (value: QueryResult) => unknown,
    onrejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>;
}

function createQueryBuilder(rows: Row[], insertedRows: Row[][]): MockQueryBuilder {
  let filteredRows = rows;
  let query: MockQueryBuilder;
  query = {
    select: () => query,
    eq: (column, value) => {
      filteredRows = filteredRows.filter((row) => row[column] === value);
      return query;
    },
    is: (column, value) => {
      filteredRows = filteredRows.filter((row) => row[column] === value);
      return query;
    },
    insert: async (values) => {
      insertedRows.push(values);
      return { error: null };
    },
    then: (onfulfilled, onrejected) =>
      Promise.resolve({ data: filteredRows, error: null }).then(onfulfilled, onrejected),
  };
  return query;
}

describe("notifyAssignedStaffOfNewMaterialSubmission", () => {
  it("notifies active non-part-time staff globally and assigned active part-time staff once", async () => {
    const insertedRows: Row[][] = [];
    const tables: Record<string, Row[]> = {
      client_assignments: [
        { staff_id: "assigned-part", client_id: "client-1", active_to: null },
        { staff_id: "assigned-part", client_id: "client-1", active_to: null },
        { staff_id: "inactive-part", client_id: "client-1", active_to: null },
      ],
      staff: [
        { id: "president", role: "president", is_active: true },
        { id: "executive", role: "executive", is_active: true },
        { id: "employee", role: "employee", is_active: true },
        { id: "assigned-part", role: "part_time", is_active: true },
        { id: "unassigned-part", role: "part_time", is_active: true },
        { id: "inactive-employee", role: "employee", is_active: false },
        { id: "inactive-part", role: "part_time", is_active: false },
      ],
      notifications: [],
    };
    const builders = Object.fromEntries(
      Object.entries(tables).map(([table, rows]) => [table, createQueryBuilder(rows, insertedRows)]),
    );
    const supabase = {
      from: (table: string) => builders[table],
    } as unknown as SupabaseClient<Database>;

    await notifyAssignedStaffOfNewMaterialSubmission(supabase, {
      clientId: "client-1",
      clientName: "テスト顧客",
      submissionId: "submission-1",
      submissionTitle: "素材一式",
    });

    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0].map((row) => row.recipient_staff_id)).toEqual([
      "president",
      "executive",
      "employee",
      "assigned-part",
    ]);
    expect(insertedRows[0].every((row) => row.notification_type === "new_material")).toBe(true);
  });
});
