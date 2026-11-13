
/*
 * IZAKAZ v0.3.0
 * Orders — Offline Store
 *
 * IndexedDB storage for stock counts.
 *
 * This module:
 * - Saves stock values locally
 * - Separates users, restaurants, suppliers and dates
 * - Tracks pending synchronization
 * - Protects newer local changes from stale sync results
 *
 * No Supabase calls in this file.
 */

(function () {
  "use strict";

  const DB_NAME = "izakaz-orders-offline";
  const DB_VERSION = 1;
  const STORE_NAME = "stock-counts";

  let databasePromise = null;

  // ==========================================
  // DATABASE
  // ==========================================

  function openDatabase() {
    if (databasePromise) {
      return databasePromise;
    }

    if (!window.indexedDB) {
      return Promise.reject(
        new Error(
          "IndexedDB не поддерживается браузером"
        )
      );
    }

    databasePromise = new Promise(
      (resolve, reject) => {
        const request = indexedDB.open(
          DB_NAME,
          DB_VERSION
        );

        request.onupgradeneeded = () => {
          const db = request.result;

          if (!db.objectStoreNames.contains(
            STORE_NAME
          )) {
            const store = db.createObjectStore(
              STORE_NAME,
              { keyPath: "key" }
            );

            store.createIndex(
              "by_user_status",
              ["userId", "status"],
              { unique: false }
            );
          }
        };

        request.onsuccess = () => {
          const db = request.result;

          db.onversionchange = () => {
            db.close();
            databasePromise = null;
          };

          resolve(db);
        };

        request.onerror = () => {
          reject(
            request.error ||
            new Error(
              "Не удалось открыть IndexedDB"
            )
          );
        };

        request.onblocked = () => {
          console.warn(
            "IZAKAZ Offline Store: database upgrade blocked"
          );
        };
      }
    );

    databasePromise.catch(() => {
      databasePromise = null;
    });

    return databasePromise;
  }

  // ==========================================
  // IDENTIFICATION
  // ==========================================

  function normalizeIdentity(identity) {
    const userId = String(
      identity?.userId || ""
    ).trim();

    const restaurantId = String(
      identity?.restaurantId || ""
    ).trim();

    const rawSupplier = String(
      identity?.supplier || ""
    ).trim().toLowerCase();

    const countDate = String(
      identity?.countDate || ""
    ).trim();

    const supplier =
      rawSupplier === "cola"
        ? "Cola"
        : rawSupplier === "abl"
          ? "ABL"
          : null;

    if (!userId || !restaurantId) {
      throw new Error(
        "Offline Store: не указан пользователь или ресторан"
      );
    }

    if (!supplier) {
      throw new Error(
        "Offline Store: неизвестный поставщик"
      );
    }

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(countDate)
    ) {
      throw new Error(
        "Offline Store: некорректная дата"
      );
    }

    return {
      userId,
      restaurantId,
      supplier,
      countDate
    };
  }

  function makeKey(identity) {
    const info = normalizeIdentity(identity);

    return [
      info.userId,
      info.restaurantId,
      info.supplier,
      info.countDate
    ].join("|");
  }

  // ==========================================
  // STOCK VALUES
  // ==========================================

  function normalizeItems(items) {
    if (!Array.isArray(items)) {
      throw new Error(
        "Offline Store: items должен быть массивом"
      );
    }

    const seen = new Set();

    return items.map(item => {
      const productId = String(
        item?.productId || ""
      ).trim();

      if (!productId) {
        throw new Error(
          "Offline Store: отсутствует productId"
        );
      }

      if (seen.has(productId)) {
        throw new Error(
          "Offline Store: повторяется товар " +
          productId
        );
      }

      seen.add(productId);

      const read = value =>
        value === null ||
        value === undefined
          ? ""
          : String(value);

      return {
        productId,
        cases: read(item.cases),
        sleeves: read(item.sleeves),
        units: read(item.units)
      };
    });
  }

  // ==========================================
  // READ
  // ==========================================

  async function getCount(identity) {
    const db = await openDatabase();
    const key = makeKey(identity);

    return new Promise(
      (resolve, reject) => {
        const tx = db.transaction(
          STORE_NAME,
          "readonly"
        );

        const request = tx
          .objectStore(STORE_NAME)
          .get(key);

        request.onsuccess = () => {
          resolve(request.result || null);
        };

        request.onerror = () => {
          reject(request.error);
        };
      }
    );
  }

  // ==========================================
  // SAVE LOCAL SNAPSHOT
  // ==========================================

  async function saveCount({
    userId,
    restaurantId,
    supplier,
    countDate,
    deliveryIncluded = null,
    items = []
  }) {
    const identity = normalizeIdentity({
      userId,
      restaurantId,
      supplier,
      countDate
    });

    if (
      deliveryIncluded !== null &&
      typeof deliveryIncluded !== "boolean"
    ) {
      throw new Error(
        "Offline Store: некорректный статус поставки"
      );
    }

    const normalizedItems = normalizeItems(
      items
    );

    const db = await openDatabase();

    const key = makeKey(identity);

    return new Promise(
      (resolve, reject) => {
        const tx = db.transaction(
          STORE_NAME,
          "readwrite"
        );

        const store = tx.objectStore(
          STORE_NAME
        );

        let savedRecord = null;

        const readRequest = store.get(
          key
        );

        readRequest.onsuccess = () => {
          const previous =
            readRequest.result || null;

          const revision =
            (previous?.revision || 0) + 1;

          savedRecord = {
            key,
            ...identity,

            items: normalizedItems,
            deliveryIncluded,

            revision,

            serverRevision:
              previous?.serverRevision ?? null,

            status: "pending",

            createdAt:
              previous?.createdAt ||
              new Date().toISOString(),

            updatedAt:
              new Date().toISOString(),

            syncedAt:
              previous?.syncedAt || null
          };

          store.put(savedRecord);
        };

        tx.oncomplete = () => {
          resolve(savedRecord);
        };

        tx.onerror = () => {
          reject(
            tx.error ||
            new Error(
              "Ошибка локального сохранения"
            )
          );
        };

        tx.onabort = () => {
          reject(
            tx.error ||
            new Error(
              "Локальное сохранение отменено"
            )
          );
        };
      }
    );
  }

  // ==========================================
  // PENDING SYNCHRONIZATION
  // ==========================================

  async function getPending(userId) {
    const id = String(userId || "").trim();

    if (!id) {
      throw new Error(
        "Offline Store: userId обязателен"
      );
    }

    const db = await openDatabase();

    return new Promise(
      (resolve, reject) => {
        const tx = db.transaction(
          STORE_NAME,
          "readonly"
        );

        const index = tx
          .objectStore(STORE_NAME)
          .index("by_user_status");

        const request = index.getAll(
          IDBKeyRange.only([
            id,
            "pending"
          ])
        );

        request.onsuccess = () => {
          resolve(request.result || []);
        };

        request.onerror = () => {
          reject(request.error);
        };
      }
    );
  }

  // ==========================================
  // MARK AS SYNCED
  // ==========================================
    async function markSynced(
    identity,
    expectedRevision,
    serverRevision = null
    ) {
    const db = await openDatabase();
    const key = makeKey(identity);

    return new Promise((resolve, reject) => {
        const tx = db.transaction(
        STORE_NAME,
        "readwrite"
        );

        const store = tx.objectStore(STORE_NAME);
        let fullySynced = false;

        const request = store.get(key);

        request.onsuccess = () => {
        const record = request.result;

        if (!record) return;

        // Сервер қабылдаған нұсқаны есте сақтау.
        // Ең жаңа локалды мәндерді өзгертпейміз.
        record.serverRevision = serverRevision;
        record.syncedAt = new Date().toISOString();

        if (record.revision === expectedRevision) {
            record.status = "synced";
            fullySynced = true;
        } else {
            // Синхрондау кезінде жаңа өзгеріс енгізілді.
            // Ол әлі серверге жіберілуі тиіс.
            record.status = "pending";
        }

        store.put(record);
        };

        tx.oncomplete = () => {
        resolve(fullySynced);
        };

        tx.onerror = () => {
        reject(
            tx.error ||
            new Error("Ошибка синхронизации IndexedDB")
        );
        };

        tx.onabort = () => {
        reject(
            tx.error ||
            new Error("Транзакция отменена")
        );
        };
    });
    }


  // ==========================================
  // PUBLIC API
  // ==========================================

  window.IZAKAZOrdersOfflineStore =
    Object.freeze({
      openDatabase,
      getCount,
      saveCount,
      getPending,
      markSynced,
      makeKey
    });
})();
