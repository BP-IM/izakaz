
/*
 * IZAKAZ v0.3.0
 * Orders — Stock Service
 *
 * Offline-first synchronization.
 *
 * - IndexedDB local storage
 * - Supabase stock count loading
 * - Server revision comparison
 * - Optimistic concurrency
 * - Pending synchronization
 *
 * No DOM dependencies.
 */

(function () {
  "use strict";

  const Offline =
    window.IZAKAZOrdersOfflineStore;

  if (!Offline) {
    throw new Error(
      "StockService: offline-store.js not loaded"
    );
  }

  const syncLocks = new Map();

  // ==========================================
  // IDENTIFICATION
  // ==========================================

  function identityOf(identity) {
    return {
      userId: identity.userId,
      restaurantId: identity.restaurantId,
      supplier: identity.supplier,
      countDate: identity.countDate
    };
  }

  function keyOf(identity) {
    return Offline.makeKey(identity);
  }

  function requireDb(db) {
    if (!db || typeof db.from !== "function" ||
        typeof db.rpc !== "function") {
      throw new Error(
        "StockService: Supabase client unavailable"
      );
    }
  }

  function isConflict(error) {
    return String(
      error?.message || ""
    ).includes("STOCK_REVISION_CONFLICT");
  }

  function isNetworkError(error) {
    const message = String(
      error?.message || error || ""
    ).toLowerCase();

    return (
      message.includes("failed to fetch") ||
      message.includes("networkerror") ||
      message.includes("network request failed") ||
      message.includes("fetch failed") ||
      message.includes("load failed") ||
      message.includes("connection refused") ||
      message.includes("network is offline") ||
      (
        error instanceof TypeError &&
        message.includes("fetch")
      )
    );
  }

  function failure(error) {
    return {
      status: isNetworkError(error)
        ? "offline"
        : isConflict(error)
          ? "conflict"
          : "error",
      synced: false,
      message: error?.message ||
        String(error)
    };
  }

  // ==========================================
  // NORMALIZATION
  // ==========================================

  function stringValue(value) {
    return value === null ||
      value === undefined
        ? ""
        : String(value);
  }

  function normalizeNumber(value) {
    const text = stringValue(value)
      .trim()
      .replace(",", ".");

    if (text === "") return "";

    const number = Number(text);

    return Number.isFinite(number)
      ? String(number)
      : text;
  }

  function normalizeItems(items) {
    return (items || [])
      .filter(item => {
        return [
          item.cases,
          item.sleeves,
          item.units
        ].some(value =>
          stringValue(value) !== ""
        );
      })
      .map(item => ({
        productId: String(item.productId),
        cases: normalizeNumber(item.cases),
        sleeves: normalizeNumber(item.sleeves),
        units: normalizeNumber(item.units)
      }))
      .sort((a, b) =>
        a.productId.localeCompare(b.productId)
      );
  }

  function sameSnapshot(local, server) {
    if (!local || !server) return false;

    if (
      local.deliveryIncluded !==
      server.deliveryIncluded
    ) {
      return false;
    }

    return JSON.stringify(
      normalizeItems(local.items)
    ) === JSON.stringify(
      normalizeItems(server.items)
    );
  }

  // ==========================================
  // SERVER READ
  // ==========================================

  async function loadServerCount(db, identity) {
    requireDb(db);

    const info = identityOf(identity);

    const { data: count, error } = await db
      .from("stock_counts")
      .select(
        "id,restaurant_id,supplier,count_date," +
        "today_delivery_included,revision"
      )
      .eq("restaurant_id", info.restaurantId)
      .eq("supplier", info.supplier)
      .eq("count_date", info.countDate)
      .maybeSingle();

    if (error) throw error;

    if (!count) return null;

    const { data: rows, error: itemsError } =
      await db
        .from("stock_count_items")
        .select(
          "product_id,stock_cases," +
          "stock_sleeves,stock_units"
        )
        .eq("stock_count_id", count.id)
        .order("product_id");

    if (itemsError) throw itemsError;

    const revision = Number(count.revision);

    if (
      !Number.isSafeInteger(revision) ||
      revision < 0
    ) {
      throw new Error(
        "Некорректная revision на сервере"
      );
    }

    return {
      stockCountId: count.id,
      serverRevision: revision,
      deliveryIncluded:
        count.today_delivery_included,
      items: (rows || []).map(row => ({
        productId: row.product_id,
        cases: stringValue(row.stock_cases),
        sleeves: stringValue(row.stock_sleeves),
        units: stringValue(row.stock_units)
      }))
    };
  }

  // ==========================================
  // LOCAL STORAGE
  // ==========================================

  async function getLocal(identity) {
    return Offline.getCount(identityOf(identity));
  }

  async function saveLocal(identity, data) {
    return Offline.saveCount({
      ...identityOf(identity),
      deliveryIncluded:
        data.deliveryIncluded ?? null,
      items: data.items || []
    });
  }

  async function storeServerSnapshot(
    identity,
    server
  ) {
    const record = await saveLocal(
      identity,
      server
    );

    await Offline.markSynced(
      identity,
      record.revision,
      server.serverRevision
    );

    return Offline.getCount(
      identityOf(identity)
    );
  }

  // ==========================================
  // INITIAL RECONCILIATION
  // ==========================================

  async function prepareCount(db, identity) {
    const info = identityOf(identity);

    const local = await getLocal(info);

    let server;

    try {
      server = await loadServerCount(
        db,
        info
      );
    } catch (error) {
      if (isNetworkError(error)) {
        return {
          status: "offline",
          local,
          server: null,
          canEdit: true,
          canSync: false
        };
      }

      return {
        ...failure(error),
        local,
        server: null,
        canEdit: Boolean(local),
        canSync: false
      };
    }

    // Neither side has data.
    if (!local && !server) {
      return {
        status: "empty",
        local: null,
        server: null,
        canEdit: true,
        canSync: true
      };
    }

    // Server data exists, local data missing.
    if (!local && server) {
      const restored = await storeServerSnapshot(
        info,
        server
      );

      return {
        status: "synced",
        local: restored,
        server,
        canEdit: true,
        canSync: true
      };
    }

    // Local exists, server doesn't.
    if (local && !server) {
      if (local.serverRevision !== null) {
        return {
          status: "conflict",
          local,
          server: null,
          canEdit: true,
          canSync: false,
          message:
            "Локальная запись есть, " +
            "но серверная отсутствует"
        };
      }

      return {
        status: "pending",
        local,
        server: null,
        canEdit: true,
        canSync: true
      };
    }

    // Both local and server exist.
    const sameRevision =
      local.serverRevision ===
      server.serverRevision;

    if (local.status === "synced") {
      if (sameRevision) {
        return {
          status: "synced",
          local,
          server,
          canEdit: true,
          canSync: true
        };
      }

      // No unsynced changes.
      // Refresh local from server.
      const restored = await storeServerSnapshot(
        info,
        server
      );

      return {
        status: "synced",
        local: restored,
        server,
        canEdit: true,
        canSync: true
      };
    }

    // Local is pending.
    // Server accepted our last request,
    // but the network response was lost.
    if (sameSnapshot(local, server)) {
      await Offline.markSynced(
        info,
        local.revision,
        server.serverRevision
      );

      return {
        status: "synced",
        local: await getLocal(info),
        server,
        canEdit: true,
        canSync: true
      };
    }

    // Local pending and server unchanged
    // relative to last known version.
    if (sameRevision) {
      return {
        status: "pending",
        local,
        server,
        canEdit: true,
        canSync: true
      };
    }

    // Someone else changed the count.
    return {
      status: "conflict",
      local,
      server,
      canEdit: true,
      canSync: false,
      message:
        "Остатки изменены на другом устройстве"
    };
  }

  // ==========================================
  // RPC RESULT
  // ==========================================

  function parseRpcResult(data) {
    const row = Array.isArray(data)
      ? data[0]
      : data;

    if (
      !row?.stock_count_id ||
      row.revision === null ||
      row.revision === undefined
    ) {
      throw new Error(
        "Некорректный ответ save_stock_count"
      );
    }

    const revision = Number(row.revision);

    if (
      !Number.isSafeInteger(revision) ||
      revision < 0
    ) {
      throw new Error(
        "Некорректная server revision"
      );
    }

    return {
      stockCountId: row.stock_count_id,
      serverRevision: revision
    };
  }

  // ==========================================
  // SYNC
  // ==========================================

  async function syncOne(db, identity) {
    requireDb(db);

    const info = identityOf(identity);
    const key = keyOf(info);

    if (syncLocks.has(key)) {
      return syncLocks.get(key);
    }

    const task = (async () => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const state = await prepareCount(
          db,
          info
        );

        if (
          state.status === "offline" ||
          state.status === "conflict" ||
          state.status === "error"
        ) {
          return {
            status: state.status,
            synced: false,
            message: state.message || null
          };
        }

        const record = await getLocal(info);

        if (!record) {
          return {
            status: "missing",
            synced: false
          };
        }

        if (record.status === "synced") {
          return {
            status: "synced",
            synced: true,
            revision: record.serverRevision
          };
        }

        const sentRevision = record.revision;

        let data;
        let error;

        try {
          const response = await db.rpc(
            "save_stock_count",
            {
              p_supplier: info.supplier,
              p_count_date: info.countDate,
              p_expected_revision:
                record.serverRevision,
              p_delivery_included:
                record.deliveryIncluded,
              p_items: record.items
            }
          );

          data = response.data;
          error = response.error;
        } catch (caught) {
          return failure(caught);
        }

        if (error) {
          return failure(error);
        }

        const result = parseRpcResult(data);

        const fullySynced =
          await Offline.markSynced(
            info,
            sentRevision,
            result.serverRevision
          );

        if (fullySynced) {
          return {
            status: "synced",
            synced: true,
            stockCountId:
              result.stockCountId,
            revision:
              result.serverRevision
          };
        }

        // More changes arrived during sync.
        // Continue with the newer local snapshot.
      }

      return {
        status: "pending",
        synced: false
      };
    })();

    syncLocks.set(key, task);

    try {
      return await task;
    } finally {
      if (syncLocks.get(key) === task) {
        syncLocks.delete(key);
      }
    }
  }

  async function saveAndSync(db, identity, data) {
    const saved = await saveLocal(
      identity,
      data
    );

    const result = await syncOne(
      db,
      identity
    );

    return {
      localRevision: saved.revision,
      ...result
    };
  }

  async function syncPending(
    db,
    userId,
    restaurantId
  ) {
    requireDb(db);

    const pending = await Offline.getPending(
      userId
    );

    const relevant = pending.filter(
      record =>
        record.restaurantId === restaurantId
    );

    const results = [];

    for (const record of relevant) {
      const result = await syncOne(
        db,
        record
      );

      results.push({
        key: record.key,
        ...result
      });
    }

    return results;
  }

  // ==========================================
  // PUBLIC API
  // ==========================================

  window.IZAKAZOrdersStockService =
    Object.freeze({
      loadServerCount,
      prepareCount,
      saveLocal,
      getLocal,
      syncOne,
      saveAndSync,
      syncPending
    });
})();
