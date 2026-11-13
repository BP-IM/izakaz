/* IZAKAZ v0.3.0 — Inventory sync engine, phase 1
   All writes first enter IndexedDB. Server is source of truth.
   Mounting UI / debounce wiring is deliberately deferred to phase 2.
*/
"use strict";

export function createInventorySync({offlineStore, service, sessionId, onStatus = () => {}}) {
  if (!offlineStore?.saveDraft || !offlineStore?.removeDraftIfRevision ||
      !service?.saveEntryVersioned || !service?.getSession || !sessionId) {
    throw new Error("InventorySync: invalid dependencies");
  }
  let stopped = false;
  let running = null;
  const report = (status, extra = {}) => {
    if (!stopped) onStatus({status, ...extra});
  };
  const isConflict = error => /INVENTORY_VERSION_CONFLICT/.test(error?.message || "");
  const isClosed = error => /completed|closed|not in_progress/i.test(error?.message || "");
  const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

  async function enqueue({entryId, sessionItemId, cases, sleeves, units,
                          notes = "", expectedVersion = null}) {
    if (stopped) throw new Error("InventorySync is stopped");
    // The caller must keep entryId stable for retries, including new rows.
    if (!entryId || !sessionItemId) throw new Error("Stable entryId and sessionItemId required");
    if ([cases, sleeves, units].every(v => v === null || v === undefined || v === "")) {
      throw new Error("Введите количество или 0");
    }
    const old = await offlineStore.getDraft({sessionId, sessionItemId, entryId});
    // Never reset the original base version of an already-pending edit.
    const baseVersion = old ? old.expectedVersion : expectedVersion;
    const draft = await offlineStore.saveDraft({
      sessionId, entryId, sessionItemId, cases, sleeves, units, notes,
      expectedVersion: baseVersion
    });
    report("local", {entryId, pending: await offlineStore.countDrafts(sessionId)});
    return draft;
  }

  async function syncOnce() {
    if (stopped) return {status:"stopped"};
    if (isOffline()) {
      report("offline");
      return {status:"offline"};
    }
    const drafts = await offlineStore.listDrafts(sessionId);
    if (!drafts.length) {
      report("synced", {pending:0});
      return {status:"synced", synced:0, pending:0};
    }
    let session;
    try {
      session = await service.getSession(sessionId);
    } catch(error) {
      report("offline", {error});
      return {status:"offline", error, pending:drafts.length};
    }
    if (session.status !== "in_progress") {
      report("blocked", {reason:"session_closed", pending:drafts.length});
      return {status:"blocked", reason:"session_closed", pending:drafts.length};
    }
    let synced = 0;
    report("syncing", {pending:drafts.length});
    for (const draft of drafts) {
      if (stopped) break;
      // A newer revision may have replaced a queued row. Send latest only.
      const current = await offlineStore.getDraft(draft);
      if (!current || current.revision !== draft.revision) continue;
      try {
        await service.saveEntryVersioned({
          entryId:draft.entryId, sessionItemId:draft.sessionItemId,
          cases:draft.cases, sleeves:draft.sleeves, units:draft.units,
          notes:draft.notes, expectedVersion:draft.expectedVersion
        });
        const removed = await offlineStore.removeDraftIfRevision({
          sessionId, sessionItemId:draft.sessionItemId,
          entryId:draft.entryId, revision:draft.revision
        });
        if (removed) synced++;
        // If an edit arrived mid-request, keep it locally; don't drop it.
        // It may need a refreshed server version before the next upload.
        else {
          report("conflict", {entryId:draft.entryId, reason:"changed_during_sync"});
          return {status:"conflict", synced, pending:await offlineStore.countDrafts(sessionId)};
        }
      } catch(error) {
        const status = isConflict(error) ? "conflict" :
          isClosed(error) ? "blocked" : "error";
        report(status, {entryId:draft.entryId, error});
        return {status, error, entryId:draft.entryId,
          synced, pending:await offlineStore.countDrafts(sessionId)};
      }
    }
    const pending = await offlineStore.countDrafts(sessionId);
    report(pending ? "local" : "synced", {pending});
    return {status:pending ? "local" : "synced", synced, pending};
  }

  function flush() {
    if (running) return running;
    running = syncOnce().finally(() => {running = null;});
    return running;
  }
  const pending = () => offlineStore.countDrafts(sessionId);
  function stop() {stopped = true;}
  return Object.freeze({enqueue, flush, pending, stop});
}
