export const labels = {
  validated: "Input validated",
  accepted: "Saved to SQLite",
  attempt_started: "Processing started",
  classified: "Lead classified",
  classification_reused: "Classification reused",
  mock_notified: "Mock follow-up recorded",
  completed: "Workflow completed",
  duplicate_ignored: "Duplicate detected",
  key_conflict: "Idempotency conflict",
  validation_rejected: "Invalid input rejected",
  retry_scheduled: "Retry scheduled",
  failed: "Workflow failed",
  worker_recovered: "Recovered after restart",
  demo_reset: "Demo data reset",
};
export const element = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
export const badge = (text, cls) =>
  element("span", text, `badge ${cls || text.toLowerCase()}`);
export const statusLabels = {
  queued: "Queued",
  running: "Running",
  retrying: "Retry scheduled",
  completed: "Completed",
  failed: "Failed",
};
export const eventTone = (kind) =>
  ({
    retry_scheduled: "issue",
    failed: "error",
    validation_rejected: "error",
    key_conflict: "error",
    duplicate_ignored: "duplicate",
    completed: "success",
  })[kind] || "";
export const time = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
