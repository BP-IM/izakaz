
/* ==========================================================
   IZAKAZ v0.3.0
   RESTAURANT INVENTORY — SUPABASE SERVICE

   Uses existing authenticated Supabase client.
   No direct writes to inventory tables.
   ========================================================== */

"use strict";

export function createInventoryService(db, restaurantId) {
  if (!db || !restaurantId) {
    throw new Error(
      "InventoryService: отсутствует Supabase или ресторан"
    );
  }

  function unwrap(result, operation) {
    if (result.error) {
      const error = new Error(
        result.error.message ||
        `Ошибка операции: ${operation}`
      );

      error.code = result.error.code;
      error.details = result.error.details;

      throw error;
    }

    return result.data;
  }

  function normalizeSingle(data) {
    if (Array.isArray(data)) {
      return data[0] ?? null;
    }

    return data ?? null;
  }

  function requireId(id, label) {
    if (!id || typeof id !== "string") {
      throw new Error(`${label}: ID обязателен`);
    }
  }

  function requireDate(date) {
    if (
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      throw new Error(
        "Дата должна быть в формате YYYY-MM-DD"
      );
    }

    const parsed = new Date(`${date}T00:00:00Z`);

    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date
    ) {
      throw new Error("Некорректная дата");
    }
  }

  function quantity(value, name) {
    if (value === "" || value === undefined || value === null) {
      return null;
    }

    const normalized =
      typeof value === "string"
        ? value.trim().replace(",", ".")
        : value;

    if (normalized === "") return null;

    const number = Number(normalized);

    if (!Number.isFinite(number) || number < 0) {
      throw new Error(
        `${name}: укажите неотрицательное число`
      );
    }

    return number;
  }

  function checkCount(cases, sleeves, units) {
    const values = [
      quantity(cases, "Коробки"),
      quantity(sleeves, "Упаковки"),
      quantity(units, "Штуки")
    ];

    if (values.every(value => value === null)) {
      throw new Error(
        "Введите количество хотя бы в одно поле. " +
        "Если остаток отсутствует, укажите 0."
      );
    }

    return values;
  }

  // ----------------------------------------------------------
  // CALENDAR
  // ----------------------------------------------------------

  async function getSessions(fromDate, toDate) {
    requireDate(fromDate);
    requireDate(toDate);

    const data = unwrap(
      await db
        .from("inventory_sessions")
        .select(
          "id,restaurant_id,count_date,inventory_type," +
          "status,snapshot_locked,started_at," +
          "completed_at,skipped_at,created_at"
        )
        .eq("restaurant_id", restaurantId)
        .gte("count_date", fromDate)
        .lte("count_date", toDate)
        .order("count_date"),
      "getSessions"
    );

    return data || [];
  }

  async function getSession(sessionId) {
    requireId(sessionId, "Session");

    const data = unwrap(
      await db
        .from("inventory_sessions")
        .select("*")
        .eq("id", sessionId)
        .eq("restaurant_id", restaurantId)
        .single(),
      "getSession"
    );

    return data;
  }

  async function start(date) {
    requireDate(date);

    const data = unwrap(
      await db.rpc("start_inventory", {
        p_date: date
      }),
      "startInventory"
    );

    const result = normalizeSingle(data);

    if (!result?.session_id) {
      throw new Error(
        "Сервер не вернул ID инвентаризации"
      );
    }

    return result;
  }

  async function skipWithPin(targetDate, pin) {
    requireDate(targetDate);

    if (typeof pin !== "string" || !pin.trim()) {
      throw new Error("Введите PIN-код");
    }

    const data = unwrap(
      await db.rpc("skip_inventory_days", {
        p_target_date: targetDate,
        p_pin: pin
      }),
      "skipInventoryDays"
    );

    const result = normalizeSingle(data);

    if (!result?.success) {
      const messages = {
        INVALID_PIN: "Неверный PIN-код",
        PIN_RATE_LIMITED:
          "Слишком много попыток. Повторите позже.",
        TARGET_FINALIZED:
          "Инвентаризация за этот день уже закрыта"
      };

      const error = new Error(
        messages[result?.code] ||
        "Не удалось разблокировать дату"
      );

      error.code = result?.code;
      throw error;
    }

    return result;
  }

  // ----------------------------------------------------------
  // SNAPSHOT PRODUCTS
  // ----------------------------------------------------------

  async function getItems(sessionId) {
    requireId(sessionId, "Session");

    const data = unwrap(
      await db
        .from("inventory_session_items")
        .select(
          "id,session_id,product_id," +
          "product_name_snapshot,iiko_code_snapshot," +
          "unit_snapshot,category_name_snapshot," +
          "units_per_case,units_per_sleeve,created_at"
        )
        .eq("session_id", sessionId)
        .order("category_name_snapshot")
        .order("product_name_snapshot"),
      "getItems"
    );

    return data || [];
  }

  // ----------------------------------------------------------
  // COUNT ENTRIES
  // ----------------------------------------------------------

  async function getEntries(sessionId) {
    requireId(sessionId, "Session");

    const items = await getItems(sessionId);

    if (!items.length) return [];

    const itemIds = items.map(item => item.id);

    const data = unwrap(
      await db
        .from("inventory_entries")
        .select(
          "id,session_item_id,counted_by," +
          "cases,sleeves,units,notes," +
          "created_at,updated_at,version"
        )
        .in("session_item_id", itemIds)
        .order("created_at"),
      "getEntries"
    );

    return data || [];
  }

  async function saveEntry({
    entryId,
    sessionItemId,
    cases,
    sleeves,
    units,
    notes = null
  }) {
    requireId(sessionItemId, "Session item");

    const [safeCases, safeSleeves, safeUnits] =
      checkCount(cases, sleeves, units);

    // Null entryId creates a new count line.
    // Existing UUID updates that same count line.
    const data = unwrap(
      await db.rpc("save_inventory_entry", {
        p_entry_id: entryId || null,
        p_session_item_id: sessionItemId,
        p_cases: safeCases,
        p_sleeves: safeSleeves,
        p_units: safeUnits,
        p_notes: notes || null
      }),
      "saveEntry"
    );

    return normalizeSingle(data);
  }

  // New API for offline sync. Old saveEntry is retained for current UI
  // until all clients are migrated to optimistic locking.
  async function saveEntryVersioned({
    entryId, sessionItemId, cases, sleeves, units,
    notes = null, expectedVersion = null
  }) {
    requireId(entryId, "Entry");
    requireId(sessionItemId, "Session item");
    if (expectedVersion !== null &&
        (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new Error("Invalid expected inventory version");
    }
    const [safeCases, safeSleeves, safeUnits] =
      checkCount(cases, sleeves, units);
    const data = unwrap(await db.rpc("save_inventory_entry_versioned", {
      p_entry_id: entryId,
      p_session_item_id: sessionItemId,
      p_cases: safeCases,
      p_sleeves: safeSleeves,
      p_units: safeUnits,
      p_notes: notes || null,
      p_expected_version: expectedVersion
    }), "saveEntryVersioned");
    return normalizeSingle(data);
  }

  async function deleteEntry(entryId) {
    requireId(entryId, "Entry");

    const data = unwrap(
      await db.rpc("delete_inventory_entry", {
        p_entry_id: entryId
      }),
      "deleteEntry"
    );

    return normalizeSingle(data);
  }

  // ----------------------------------------------------------
  // RESULTS / PROGRESS
  // ----------------------------------------------------------

  async function getResults(sessionId) {
    requireId(sessionId, "Session");

    const data = unwrap(
      await db.rpc("get_inventory_results", {
        p_session_id: sessionId
      }),
      "getResults"
    );

    return Array.isArray(data)
      ? data
      : data
        ? [data]
        : [];
  }

  async function getProgress(sessionId) {
    requireId(sessionId, "Session");

    const data = unwrap(
      await db.rpc("get_inventory_progress", {
        p_session_id: sessionId
      }),
      "getProgress"
    );

    return normalizeSingle(data);
  }

  // ----------------------------------------------------------
  // FINISH
  // ----------------------------------------------------------

  async function finish(sessionId) {
    requireId(sessionId, "Session");

    const progress = await getProgress(sessionId);

    if (!progress?.can_finish) {
      throw new Error(
        "Нельзя завершить инвентаризацию: " +
        "не все товары подсчитаны"
      );
    }

    // Final verification is performed by Supabase RPC.
    const data = unwrap(
      await db.rpc("finish_inventory", {
        p_session_id: sessionId
      }),
      "finishInventory"
    );

    const result = normalizeSingle(data);

    if (result?.status !== "completed") {
      throw new Error(
        "Сервер не подтвердил завершение инвентаризации"
      );
    }

    return result;
  }

  // ----------------------------------------------------------
  // PUBLIC SERVICE API
  // ----------------------------------------------------------

  return Object.freeze({
    getSessions,
    getSession,
    start,
    skipWithPin,
    getItems,
    getEntries,
    saveEntry,
    saveEntryVersioned,
    deleteEntry,
    getResults,
    getProgress,
    finish
  });
}
