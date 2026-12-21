import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/database.types";
import { resolveNotificationHref } from "./queries";

type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

function createNotification(overrides: Partial<NotificationRow>): NotificationRow {
  return {
    id: "notification-1",
    recipient_staff_id: "staff-1",
    notification_type: "new_material",
    title: "新着素材: 顧客",
    body: "素材一式",
    entity_type: "material_submission",
    entity_id: "submission-1",
    is_read: false,
    created_at: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

describe("resolveNotificationHref", () => {
  const submissionClients = new Map([["submission-1", "client-1"]]);

  it("routes new_material notifications to the communication tab", () => {
    expect(resolveNotificationHref(createNotification({}), new Map(), submissionClients)).toBe(
      "/clients/client-1?tab=communication",
    );
  });

  it("keeps other material-submission notifications on the materials tab", () => {
    expect(
      resolveNotificationHref(
        createNotification({ notification_type: "other_event" }),
        new Map(),
        submissionClients,
      ),
    ).toBe("/clients/client-1?tab=materials");
  });

  it("keeps unrelated notification destinations unchanged", () => {
    expect(
      resolveNotificationHref(
        createNotification({ entity_type: "production_task", entity_id: "task-1" }),
        new Map(),
        submissionClients,
      ),
    ).toBe("/tasks/task-1");
  });
});
