
/* ==========================================================
   IZAKAZ v0.3.0
   INVENTORY OFFLINE STORE
   IndexedDB Draft Storage

   - Save unsynced count drafts
   - Recover drafts after reload
   - Separate drafts by restaurant and user
   - Preserve explicit zero values
   - Never delete drafts before server confirmation
   - No automatic server writes
   ========================================================== */

"use strict";

const DB_NAME = "izakaz-inventory-offline";
const DB_VERSION = 1;
const STORE_NAME = "inventory_drafts";

function validateId(value, name) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(
      `OfflineStore: ${name} обязателен`
    );
  }

  return value.trim();
}

function normalizeQuantity(value, name) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const normalized =
    typeof value === "string"
      ? value.trim().replace(",", ".")
      : value;

  if (normalized === "") {
    return null;
  }

  const number = Number(normalized);

  if (
    !Number.isFinite(number) ||
    number < 0
  ) {
    throw new Error(
      `${name}: некорректное количество`
    );
  }

  return number;
}

function makeDraftKey({
  restaurantId,
  userId,
  sessionId,
  sessionItemId,
  entryId
}) {
  return [
    restaurantId,
    userId,
    sessionId,
    sessionItemId,
    entryId
  ].join(":");
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(
        new Error(
          "IndexedDB недоступен в этом браузере"
        )
      );
      return;
    }

    const request = indexedDB.open(
      DB_NAME,
      DB_VERSION
    );

    request.onupgradeneeded = () => {
      const db = request.result;

      if (
        !db.objectStoreNames.contains(
          STORE_NAME
        )
      ) {
        const store = db.createObjectStore(
          STORE_NAME,
          { keyPath: "key" }
        );

        store.createIndex(
          "by_session",
          [
            "restaurantId",
            "userId",
            "sessionId"
          ],
          { unique: false }
        );

        store.createIndex(
          "by_item",
          [
            "restaurantId",
            "userId",
            "sessionId",
            "sessionItemId"
          ],
          { unique: false }
        );

        store.createIndex(
          "by_user",
          [
            "restaurantId",
            "userId"
          ],
          { unique: false }
        );
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(
        request.error ||
        new Error(
          "Не удалось открыть локальное хранилище"
        )
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "База IndexedDB заблокирована другой вкладкой"
        )
      );
    };
  });
}

export function createInventoryOfflineStore({
  restaurantId,
  userId
}) {
  restaurantId = validateId(
    restaurantId,
    "restaurantId"
  );

  userId = validateId(
    userId,
    "userId"
  );

  let databasePromise = null;
  let disposed = false;

  function ensureOpen() {
    if (disposed) {
      throw new Error(
        "OfflineStore: хранилище закрыто"
      );
    }
  }

  async function getDatabase() {
    ensureOpen();

    if (!databasePromise) {
      databasePromise = openDatabase()
        .catch(error => {
          databasePromise = null;
          throw error;
        });
    }

    return databasePromise;
  }

  async function transaction(
    mode,
    operation
  ) {
    const db = await getDatabase();

    ensureOpen();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        STORE_NAME,
        mode
      );

      const store = tx.objectStore(
        STORE_NAME
      );

      let result;
      let settled = false;

      function fail(error) {
        if (settled) return;
        settled = true;

        reject(
          error ||
          new Error(
            "Ошибка локального хранилища"
          )
        );
      }

      try {
        operation(store, value => {
          result = value;
        });
      } catch (error) {
        try {
          tx.abort();
        } catch (_) {
          // Transaction may already be inactive.
        }

        fail(error);
        return;
      }

      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      tx.onerror = () => {
        fail(
          tx.error ||
          new Error("Ошибка IndexedDB")
        );
      };

      tx.onabort = () => {
        fail(
          tx.error ||
          new Error(
            "Операция IndexedDB отменена"
          )
        );
      };
    });
  }

  function createDraft(input) {
    if (!input || typeof input !== "object") {
      throw new Error(
        "OfflineStore: данные не переданы"
      );
    }

    const sessionId = validateId(
      input.sessionId,
      "sessionId"
    );

    const sessionItemId = validateId(
      input.sessionItemId,
      "sessionItemId"
    );

    // A stable UUID should be generated once
    // when a new local count line is created.
    const entryId = validateId(
      input.entryId,
      "entryId"
    );

    const cases = normalizeQuantity(
      input.cases,
      "Кейс"
    );

    const sleeves = normalizeQuantity(
      input.sleeves,
      "Сливс"
    );

    const units = normalizeQuantity(
      input.units,
      "Штук"
    );

    const notes =
      typeof input.notes === "string"
        ? input.notes
        : "";
    const expectedVersion = input.expectedVersion ?? null;
    if (expectedVersion !== null &&
      (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new Error("OfflineStore: invalid expectedVersion");
    }

    const key = makeDraftKey({
      restaurantId,
      userId,
      sessionId,
      sessionItemId,
      entryId
    });

    return {
      key,
      restaurantId,
      userId,
      sessionId,
      sessionItemId,
      entryId,

      cases,
      sleeves,
      units,
      notes,
      expectedVersion,
      revision: crypto.randomUUID(),

      updatedAt: new Date().toISOString(),

      // This is a local draft, not a server entry.
      syncStatus: "pending"
    };
  }

  // ----------------------------------------------------------
  // SAVE DRAFT
  // ----------------------------------------------------------

  async function saveDraft(input) {
    const draft = createDraft(input);

    await transaction(
      "readwrite",
      (store, setResult) => {
        const request = store.put(draft);

        request.onsuccess = () => {
          setResult(draft);
        };
      }
    );

    return draft;
  }

  // ----------------------------------------------------------
  // GET ONE DRAFT
  // ----------------------------------------------------------

  async function getDraft({
    sessionId,
    sessionItemId,
    entryId
  }) {
    const key = makeDraftKey({
      restaurantId,
      userId,
      sessionId: validateId(
        sessionId, "sessionId"
      ),
      sessionItemId: validateId(
        sessionItemId, "sessionItemId"
      ),
      entryId: validateId(
        entryId, "entryId"
      )
    });

    return transaction(
      "readonly",
      (store, setResult) => {
        const request = store.get(key);

        request.onsuccess = () => {
          setResult(
            request.result || null
          );
        };
      }
    );
  }

  // ----------------------------------------------------------
  // LIST SESSION DRAFTS
  // ----------------------------------------------------------

  async function listDrafts(sessionId) {
    validateId(sessionId, "sessionId");

    return transaction(
      "readonly",
      (store, setResult) => {
        const index = store.index(
          "by_session"
        );

        const request = index.getAll(
          IDBKeyRange.only([
            restaurantId,
            userId,
            sessionId
          ])
        );

        request.onsuccess = () => {
          const drafts = request.result || [];

          drafts.sort((a, b) =>
            a.updatedAt.localeCompare(
              b.updatedAt
            )
          );

          setResult(drafts);
        };
      }
    );
  }

  // ----------------------------------------------------------
  // LIST DRAFTS FOR ONE PRODUCT
  // ----------------------------------------------------------

  async function listItemDrafts({
    sessionId,
    sessionItemId
  }) {
    validateId(sessionId, "sessionId");
    validateId(
      sessionItemId, "sessionItemId"
    );

    return transaction(
      "readonly",
      (store, setResult) => {
        const index = store.index(
          "by_item"
        );

        const request = index.getAll(
          IDBKeyRange.only([
            restaurantId,
            userId,
            sessionId,
            sessionItemId
          ])
        );

        request.onsuccess = () => {
          setResult(
            request.result || []
          );
        };
      }
    );
  }

  // ----------------------------------------------------------
  // REMOVE CONFIRMED DRAFT
  // ----------------------------------------------------------

  async function removeDraft({
    sessionId,
    sessionItemId,
    entryId
  }) {
    const key = makeDraftKey({
      restaurantId,
      userId,
      sessionId: validateId(
        sessionId, "sessionId"
      ),
      sessionItemId: validateId(
        sessionItemId, "sessionItemId"
      ),
      entryId: validateId(
        entryId, "entryId"
      )
    });

    await transaction(
      "readwrite",
      store => {
        store.delete(key);
      }
    );

    return true;
  }

  // Atomically remove only the revision that was confirmed by server.
  // Never discard edits made while an earlier request was in flight.
  async function removeDraftIfRevision({
    sessionId, sessionItemId, entryId, revision
  }) {
    validateId(revision, "revision");
    const key = makeDraftKey({
      restaurantId, userId,
      sessionId: validateId(sessionId, "sessionId"),
      sessionItemId: validateId(sessionItemId, "sessionItemId"),
      entryId: validateId(entryId, "entryId")
    });
    return transaction("readwrite", (store, setResult) => {
      const request = store.get(key);
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.revision !== revision) {
          setResult(false);
          return;
        }
        const deletion = store.delete(key);
        deletion.onsuccess = () => setResult(true);
      };
    });
  }

  // ----------------------------------------------------------
  // DELETE ALL DRAFTS FOR A SESSION
  //
  // Only call after server confirmation or
  // explicit user approval.
  // ----------------------------------------------------------

  async function clearSession(sessionId) {
    validateId(sessionId, "sessionId");

    let removed = 0;

    await transaction(
      "readwrite",
      (store, setResult) => {
        const index = store.index(
          "by_session"
        );

        const range = IDBKeyRange.only([
          restaurantId,
          userId,
          sessionId
        ]);

        const request = index.openCursor(
          range
        );

        request.onsuccess = () => {
          const cursor = request.result;

          if (!cursor) {
            setResult(removed);
            return;
          }

          cursor.delete();
          removed++;

          cursor.continue();
        };
      }
    );

    return removed;
  }

  // ----------------------------------------------------------
  // COUNT PENDING DRAFTS
  // ----------------------------------------------------------

  async function countDrafts(sessionId) {
    validateId(sessionId, "sessionId");

    return transaction(
      "readonly",
      (store, setResult) => {
        const request = store
          .index("by_session")
          .count(
            IDBKeyRange.only([
              restaurantId,
              userId,
              sessionId
            ])
          );

        request.onsuccess = () => {
          setResult(
            request.result || 0
          );
        };
      }
    );
  }

  // ----------------------------------------------------------
  // READ ALL DRAFTS FOR CURRENT USER
  // ----------------------------------------------------------

  async function listAllDrafts() {
    return transaction(
      "readonly",
      (store, setResult) => {
        const request = store
          .index("by_user")
          .getAll(
            IDBKeyRange.only([
              restaurantId,
              userId
            ])
          );

        request.onsuccess = () => {
          setResult(
            request.result || []
          );
        };
      }
    );
  }

  // ----------------------------------------------------------
  // CLOSE
  // ----------------------------------------------------------

  async function close() {
    if (disposed) return;

    disposed = true;

    if (databasePromise) {
      try {
        const db = await databasePromise;
        db.close();
      } catch (_) {
        // Database could not be opened.
      }
    }

    databasePromise = null;
  }

  return Object.freeze({
    saveDraft,
    getDraft,
    listDrafts,
    listItemDrafts,
    removeDraft,
    removeDraftIfRevision,
    clearSession,
    countDrafts,
    listAllDrafts,
    close
  });
}
