
/* IZAKAZ v0.3.0 — Inventory Count View / Auto-save */
"use strict";

export function mountInventoryCountView({
  container,
  service,
  sessionId,
  signal,
  onProgressChange,
  db,
  userId,
  sync,
  offlineStore,
  onDraftStatus = () => {}
}) {
  if (!container || !service || !sessionId) {
    throw new Error("InventoryCountView: missing context");
  }

  const controller = new AbortController();

  const state = {
    items: [],
    entries: [],
    session: null,
    names: new Map(),
    drafts: [],
    search: "",
    statusFilter: "all",
    categoryFilter: "all",
    expanded: new Set(),
    collapsedCategories: new Set(),
    newRows: new Set(),
    newIds: new Map(),
    pending: new Set(),
    writeChains: new Map(),
    timers: new Map(),
    disposed: false,
    requestId: 0
  };

  const root = container.querySelector("#riProductsList");
  const searchInput = container.querySelector("#riProductSearch");
  const statusSelect = container.querySelector("#riProductFilter");
  const categorySelect = container.querySelector("#riCategoryFilter");

  if (!root) {
    throw new Error("InventoryCountView: products list missing");
  }

  const active = () =>
    !state.disposed && !signal?.aborted;

  const editable = () =>
    state.session?.status === "in_progress";

  const owns = entry =>
    !!userId && entry?.counted_by === userId;

  const hasSync = () =>
    !!sync && !!offlineStore;

  const el = (tag, className = "", text = null) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null) node.textContent = String(text);
    return node;
  };

  const btn = (label, cls, action) => {
    const button = el("button", cls, label);
    button.type = "button";
    button.addEventListener(
      "click",
      action,
      { signal: controller.signal }
    );
    return button;
  };

  const toast = (message, type = "info") =>
    window.RestaurantUI?.toast?.(message, type) ??
    console.log(message);

  const fmt = value =>
    new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 3
    }).format(Number(value) || 0);

  const entriesFor = id =>
    state.entries.filter(
      entry => entry.session_item_id === id
    );

  const draftsFor = id =>
    state.drafts.filter(
      draft => draft.sessionItemId === id
    );

  const counted = id =>
    entriesFor(id).length > 0 ||
    draftsFor(id).length > 0;

  const actorId = entry =>
    entry?.counted_by ||
    entry?.created_by ||
    entry?.user_id ||
    null;

  const actorName = entry =>
    entry?.counter_name ||
    entry?.counted_by_name ||
    entry?.full_name ||
    state.names.get(actorId(entry)) ||
    "Не указан";

  function numberInput(value, allowed) {
    const input = el("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.placeholder = "—";
    input.value = value == null ? "" : String(value);
    input.disabled = !allowed;
    return input;
  }

  function validate(input, label) {
    if (!input || !input.value.trim()) return null;

    const value = Number(
      input.value.trim().replace(",", ".")
    );

    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `${label}: некорректное количество`
      );
    }

    return value;
  }

  function dateText(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "";

    return date.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function totalFor(item) {
    const rows = entriesFor(item.id);

    if (!rows.length) return "Не подсчитано";

    const cases = rows.reduce(
      (n, r) => n + Number(r.cases || 0),
      0
    );

    const sleeves = rows.reduce(
      (n, r) => n + Number(r.sleeves || 0),
      0
    );

    const units = rows.reduce(
      (n, r) => n + Number(r.units || 0),
      0
    );

    const total =
      cases * Number(item.units_per_case || 0) +
      sleeves * Number(item.units_per_sleeve || 0) +
      units;

    return `${fmt(total)} ${item.unit_snapshot || "ед."}`;
  }

  async function loadActorNames(entries) {
    if (!db?.rpc || !entries?.length) return;

    try {
      const { data, error } = await db.rpc(
        "get_inventory_entry_authors",
        { p_session_id: sessionId }
      );

      if (error) throw error;

      for (const author of data || []) {
        if (author.user_id && author.full_name) {
          state.names.set(
            author.user_id,
            author.full_name
          );
        }
      }
    } catch (error) {
      console.warn(
        "[Inventory] Не удалось загрузить имена:",
        error
      );
    }
  }

  function stableId(item, entry) {
    if (entry) return entry.id;

    if (!state.newIds.has(item.id)) {
      state.newIds.set(
        item.id,
        crypto.randomUUID()
      );
    }

    return state.newIds.get(item.id);
  }

  function matchingDraft(item, entry) {
    const id = entry
      ? entry.id
      : state.newIds.get(item.id);

    return id
      ? state.drafts.find(d => d.entryId === id) || null
      : null;
  }

  function overlay(entry, draft) {
    if (!draft) return entry;

    return {
      ...entry,
      cases: draft.cases,
      sleeves: draft.sleeves,
      units: draft.units,
      notes: draft.notes
    };
  }

  function queueDraft(
    item,
    entry,
    inputs,
    immediate = false
  ) {
    if (
      !active() ||
      !editable() ||
      (entry && !owns(entry))
    ) {
      return Promise.resolve(false);
    }

    if (!hasSync()) {
      toast(
        "Автосохранение недоступно. Проверьте IndexedDB.",
        "error"
      );
      return Promise.resolve(false);
    }

    let values;

    try {
      values = {
        cases: validate(inputs.c, "Кейс"),
        sleeves: validate(inputs.s, "Сливс"),
        units: validate(inputs.u, "Штук"),
        notes: inputs.note.value.trim()
      };

      if (
        values.cases === null &&
        values.sleeves === null &&
        values.units === null
      ) {
        if (immediate) {
          throw new Error(
            "Введите количество. Если товара нет — укажите 0."
          );
        }
        return Promise.resolve(false);
      }
    } catch (error) {
      if (immediate) {
        toast(error.message, "error");
      } else {
        onDraftStatus({
          status: "invalid",
          error
        });
      }
      return Promise.resolve(false);
    }

    const entryId = stableId(item, entry);
    const previous =
      state.writeChains.get(entryId) || Promise.resolve();

    const operation = previous
      .catch(() => {})
      .then(async () => {
        if (!active()) return false;

        const saved = await sync.enqueue({
          entryId,
          sessionItemId: item.id,
          ...values,
          expectedVersion:
            state.entries.find(e => e.id === entryId)
              ?.version ?? null
        });

        state.drafts = state.drafts.filter(
          d => d.entryId !== entryId
        );
        state.drafts.push(saved);

        return true;
      });

    state.writeChains.set(entryId, operation);

    operation.catch(error => {
      console.error(
        "Inventory local save:",
        error
      );

      onDraftStatus({
        status: "error",
        error
      });

      toast(
        "Не удалось сохранить локально: " +
        error.message,
        "error"
      );
    });

    if (state.timers.has(entryId)) {
      clearTimeout(state.timers.get(entryId));
    }

    state.timers.set(
      entryId,
      setTimeout(() => {
        state.timers.delete(entryId);

        if (active()) {
          void flushPending().catch(error => {
            console.error(
              "Inventory auto-sync:",
              error
            );

            onDraftStatus({
              status: "error",
              error
            });
          });
        }
      }, immediate ? 0 : 1300)
    );

    return operation;
  }

  async function flushPending() {
    if (!active() || !hasSync()) return;

    await Promise.allSettled([
      ...state.writeChains.values()
    ]);

    const result = await sync.flush();

    if (!active()) return result;

    if (result.status === "synced") {
      if (!root.contains(document.activeElement)) {
        await refresh();
      } else {
        const [entries, drafts] =
          await Promise.all([
            service.getEntries(sessionId),
            offlineStore.listDrafts(sessionId)
          ]);

        if (active()) {
          state.entries = entries;
          state.drafts = drafts;
        }
      }
    }

    return result;
  }

  function buildRow(item, entry = null) {
    const isNew = !entry;

    const canEdit =
      editable() &&
      (isNew || owns(entry));

    const local = matchingDraft(item, entry);
    const current = overlay(entry, local);

    const row = el("tr");
    const person = el("td");

    person.append(
      el(
        "div",
        "ri-table-person",
        isNew
          ? local
            ? "Мой подсчёт (локально)"
            : "Новый подсчёт"
          : actorName(entry)
      )
    );

    if (!isNew) {
      person.append(
        el(
          "div",
          "ri-table-date",
          dateText(
            entry.updated_at ||
            entry.created_at
          )
        )
      );
    }

    if (local) {
      person.append(
        el(
          "div",
          "ri-table-date",
          "Ожидает синхронизации"
        )
      );
    }

    row.append(person);

    const c =
      Number(item.units_per_case) > 0
        ? numberInput(current?.cases, canEdit)
        : null;

    const s =
      Number(item.units_per_sleeve) > 0
        ? numberInput(current?.sleeves, canEdit)
        : null;

    const u = numberInput(
      current?.units,
      canEdit
    );

    for (const input of [c, s, u]) {
      const td = el("td");

      if (input) {
        td.append(input);
      } else {
        td.textContent = "—";
      }

      row.append(td);
    }

    const noteCell = el("td");
    const note = el("input");

    note.type = "text";
    note.placeholder = "Место / примечание";
    note.value = current?.notes || "";
    note.disabled = !canEdit;

    noteCell.append(note);
    row.append(noteCell);

    const actionCell = el(
      "td",
      "ri-cell-actions"
    );

    const actions = el(
      "div",
      "ri-row-buttons"
    );

    const inputs = {
      c,
      s,
      u,
      note
    };

    if (canEdit) {
      for (const input of [c, s, u, note]) {
        input?.addEventListener(
          "input",
          () => {
            void queueDraft(
              item,
              entry,
              inputs
            );
          },
          { signal: controller.signal }
        );
      }

      actions.append(
        btn(
          "Сохранить сейчас",
          "btn btn-primary",
          async () => {
            if (state.pending.has(item.id)) return;

            state.pending.add(item.id);

            try {
              const queued = await queueDraft(
                item,
                entry,
                inputs,
                true
              );

              if (queued) {
                await flushPending();

                if (active()) {
                  await refresh();
                }
              }
            } finally {
              state.pending.delete(item.id);
            }
          }
        )
      );

      if (entry) {
        actions.append(
          btn(
            "Удалить",
            "btn btn-outline",
            async () => {
              if (state.pending.has(item.id)) return;

              await Promise.allSettled([
                ...state.writeChains.values()
              ]);

              const pendingDraft =
                await offlineStore?.getDraft({
                  sessionId,
                  sessionItemId: item.id,
                  entryId: entry.id
                });

              if (pendingDraft) {
                toast(
                  "Сначала синхронизируйте изменения записи.",
                  "error"
                );
                return;
              }

              const confirmed =
                await window.RestaurantUI.confirm({
                  title: "Удалить запись подсчёта?",
                  message:
                    "Запись будет удалена. Общее количество пересчитается.",
                  confirmText: "Удалить",
                  cancelText: "Отмена",
                  danger: true
                });

              if (!confirmed) return;

              try {
                state.pending.add(item.id);

                await service.deleteEntry(
                  entry.id
                );

                toast(
                  "Запись удалена",
                  "success"
                );

                await refresh();
              } catch (error) {
                toast(
                  error.message ||
                    "Ошибка удаления",
                  "error"
                );
              } finally {
                state.pending.delete(item.id);
              }
            }
          )
        );
      } else {
        actions.append(
          btn(
            "Отмена",
            "btn btn-outline",
            async () => {
              const id = state.newIds.get(
                item.id
              );

              await Promise.allSettled([
                ...state.writeChains.values()
              ]);

              if (id) {
                const pendingDraft =
                  await offlineStore?.getDraft({
                    sessionId,
                    sessionItemId: item.id,
                    entryId: id
                  });

                if (pendingDraft) {
                  toast(
                    "Черновик уже сохранён локально. Дождитесь синхронизации.",
                    "info"
                  );
                  return;
                }
              }

              state.newRows.delete(item.id);
              state.newIds.delete(item.id);

              render();
            }
          )
        );
      }
    } else {
      actionCell.textContent = "Просмотр";
    }

    actionCell.append(actions);
    row.append(actionCell);

    return row;
  }

  function renderProduct(item) {
    const entries = entriesFor(item.id);
    const drafts = draftsFor(item.id);

    const card = el(
      "div",
      "ri-product"
    );

    card.style.display = "block";

    const header = el("div");

    header.style.cssText =
      "display:flex;align-items:center;" +
      "justify-content:space-between;gap:12px";

    const info = el(
      "div",
      "ri-product-info"
    );

    info.append(
      el(
        "div",
        "ri-product-name",
        item.product_name_snapshot
      )
    );

    info.append(
      el(
        "div",
        "ri-product-code",
        `IIKO: ${item.iiko_code_snapshot || "—"}`
      )
    );

    const meta = el(
      "div",
      "ri-product-meta"
    );

    const status = el(
      "span",
      "ri-day-status",
      entries.length
        ? "Заполнено"
        : drafts.length
          ? "Локально"
          : "Не заполнено"
    );

    status.dataset.status = entries.length
      ? "saved"
      : "not_started";

    meta.append(status);

    if (entries.length) {
      meta.append(
        el(
          "span",
          "ri-product-total",
          totalFor(item)
        )
      );
    }

    info.append(meta);

    const expanded = state.expanded.has(
      item.id
    );

    const toggle = btn(
      expanded
        ? "Свернуть"
        : counted(item.id)
          ? "Просмотреть / Изменить"
          : "Подсчитать",
      "btn btn-outline",
      () => {
        if (expanded) {
          state.expanded.delete(item.id);
        } else {
          state.expanded.add(item.id);
        }

        render();
      }
    );

    header.append(info, toggle);
    card.append(header);

    if (!expanded) return card;

    const content = el(
      "div",
      "ri-entry-list"
    );

    if (
      entries.length ||
      state.newRows.has(item.id) ||
      drafts.length
    ) {
      const wrap = el(
        "div",
        "ri-count-table-wrap"
      );

      const table = el(
        "table",
        "ri-count-table"
      );

      const thead = el("thead");
      const hdr = el("tr");

      const cols = [
        ["Сотрудник / время", "ri-col-person"],
        ["Кейс", "ri-col-qty"],
        ["Сливс", "ri-col-qty"],
        ["Штук / ед.", "ri-col-qty"],
        ["Место / примечание", "ri-col-note"],
        ["Действия", "ri-col-actions"]
      ];

      for (const [label, cls] of cols) {
        hdr.append(
          el("th", cls, label)
        );
      }

      thead.append(hdr);

      const tbody = el("tbody");

      entries.forEach(entry => {
        tbody.append(
          buildRow(item, entry)
        );
      });

      const unsyncedNew = drafts.find(
        draft =>
          !entries.some(
            entry => entry.id === draft.entryId
          )
      );

      if (unsyncedNew) {
        state.newIds.set(
          item.id,
          unsyncedNew.entryId
        );

        state.newRows.add(item.id);
      }

      if (
        state.newRows.has(item.id) &&
        editable()
      ) {
        tbody.append(
          buildRow(item)
        );
      }

      table.append(thead, tbody);
      wrap.append(table);
      content.append(wrap);
    }

    if (
      editable() &&
      !state.newRows.has(item.id)
    ) {
      content.append(
        btn(
          "+ Добавить подсчёт",
          "btn btn-outline ri-table-add",
          () => {
            state.newRows.add(item.id);
            stableId(item, null);
            render();
          }
        )
      );
    }

    if (
      !entries.length &&
      !drafts.length &&
      !state.newRows.has(item.id) &&
      !editable()
    ) {
      content.append(
        el(
          "div",
          "ri-empty-state",
          "Записей подсчёта нет"
        )
      );
    }

    card.append(content);

    return card;
  }

  function renderCategory(name, items) {
    const wrapper = el(
      "section",
      "ri-category"
    );

    const heading = el(
      "div",
      "ri-category-heading"
    );

    heading.append(
      el(
        "div",
        "ri-category-title",
        name
      )
    );

    const collapsed =
      state.collapsedCategories.has(name);

    heading.append(
      btn(
        `${
          items.filter(
            item => counted(item.id)
          ).length
        } / ${items.length} ${
          collapsed ? "▸" : "▾"
        }`,
        "btn btn-outline",
        () => {
          if (collapsed) {
            state.collapsedCategories.delete(name);
          } else {
            state.collapsedCategories.add(name);
          }

          render();
        }
      )
    );

    wrapper.append(heading);

    if (!collapsed) {
      const content = el(
        "div",
        "ri-category-products"
      );

      items.forEach(item => {
        content.append(
          renderProduct(item)
        );
      });

      wrapper.append(content);
    }

    return wrapper;
  }

  function updateCategories() {
    if (!categorySelect) return;

    const previous = state.categoryFilter;

    const names = [
      ...new Set(
        state.items.map(
          item =>
            item.category_name_snapshot ||
            "Без категории"
        )
      )
    ].sort((a, b) =>
      a.localeCompare(b, "ru")
    );

    categorySelect.replaceChildren(
      new Option("Все категории", "all")
    );

    names.forEach(name => {
      categorySelect.add(
        new Option(name, name)
      );
    });

    if (
      previous !== "all" &&
      !names.includes(previous)
    ) {
      state.categoryFilter = "all";
    }

    categorySelect.value =
      state.categoryFilter;
  }

  function visibleItems() {
    const q = state.search
      .trim()
      .toLocaleLowerCase("ru-RU");

    return state.items.filter(item => {
      if (
        state.statusFilter === "counted" &&
        !counted(item.id)
      ) return false;

      if (
        state.statusFilter === "missing" &&
        counted(item.id)
      ) return false;

      const category =
        item.category_name_snapshot ||
        "Без категории";

      if (
        state.categoryFilter !== "all" &&
        category !== state.categoryFilter
      ) return false;

      return !q || [
        item.product_name_snapshot,
        item.iiko_code_snapshot,
        category
      ].join(" ")
        .toLocaleLowerCase("ru-RU")
        .includes(q);
    });
  }

  function render() {
    if (!active()) return;

    root.replaceChildren();

    const products = visibleItems();

    if (!products.length) {
      root.append(
        el(
          "div",
          "ri-empty-state",
          state.items.length
            ? "Товары по выбранному фильтру не найдены."
            : "В инвентаризации нет товаров."
        )
      );

      return;
    }

    const groups = new Map();

    for (const item of products) {
      const name =
        item.category_name_snapshot ||
        "Без категории";

      if (!groups.has(name)) {
        groups.set(name, []);
      }

      groups.get(name).push(item);
    }

    for (const [name, items] of groups) {
      root.append(
        renderCategory(name, items)
      );
    }
  }

  async function refresh() {
    if (!active()) return;

    await Promise.allSettled([
      ...state.writeChains.values()
    ]);

    const request = ++state.requestId;

    const [
      session,
      items,
      entries,
      drafts
    ] = await Promise.all([
      service.getSession(sessionId),
      service.getItems(sessionId),
      service.getEntries(sessionId),
      offlineStore?.listDrafts(sessionId) ||
        Promise.resolve([])
    ]);

    if (
      !active() ||
      request !== state.requestId
    ) return;

    await loadActorNames(entries);

    if (
      !active() ||
      request !== state.requestId
    ) return;

    state.session = session;
    state.items = items;
    state.entries = entries;
    state.drafts = drafts;

    for (const draft of drafts) {
      if (
        !entries.some(
          entry => entry.id === draft.entryId
        )
      ) {
        state.newIds.set(
          draft.sessionItemId,
          draft.entryId
        );

        state.newRows.add(
          draft.sessionItemId
        );
      }
    }

    for (
      const [itemId, entryId]
      of [...state.newIds]
    ) {
      if (
        entries.some(
          entry => entry.id === entryId
        ) &&
        !drafts.some(
          draft => draft.entryId === entryId
        )
      ) {
        state.newIds.delete(itemId);
        state.newRows.delete(itemId);
      }
    }

    updateCategories();
    render();

    if (
      typeof onProgressChange === "function"
    ) {
      const progress =
        await service.getProgress(sessionId);

      if (
        active() &&
        request === state.requestId
      ) {
        await onProgressChange(progress);
      }
    }
  }

  searchInput?.addEventListener(
    "input",
    () => {
      state.search = searchInput.value;
      render();
    },
    { signal: controller.signal }
  );

  statusSelect?.addEventListener(
    "change",
    () => {
      state.statusFilter = statusSelect.value;
      render();
    },
    { signal: controller.signal }
  );

  categorySelect?.addEventListener(
    "change",
    () => {
      state.categoryFilter =
        categorySelect.value;
      render();
    },
    { signal: controller.signal }
  );

  root.addEventListener(
    "focusout",
    () => {
      if (!active()) return;

      setTimeout(async () => {
        if (
          !active() ||
          root.contains(document.activeElement)
        ) return;

        if (
          state.timers.size ||
          state.writeChains.size === 0
        ) return;

        try {
          if (
            hasSync() &&
            (await sync.pending()) === 0
          ) {
            await refresh();
          }
        } catch (error) {
          console.warn(
            "Inventory deferred refresh:",
            error
          );
        }
      }, 250);
    },
    { signal: controller.signal }
  );

  if (signal) {
    signal.addEventListener(
      "abort",
      cleanup,
      {
        once: true,
        signal: controller.signal
      }
    );
  }

  function cleanup() {
    if (state.disposed) return;

    state.disposed = true;
    state.requestId++;

    for (const timer of state.timers.values()) {
      clearTimeout(timer);
    }

    state.timers.clear();
    controller.abort();
    root.replaceChildren();
  }

  const ready = refresh().then(async () => {
    if (
      !active() ||
      !editable() ||
      !hasSync()
    ) return;

    const pending = await sync.pending();

    if (
      pending > 0 &&
      navigator.onLine !== false
    ) {
      void flushPending().catch(error => {
        console.error(
          "Inventory resume sync:",
          error
        );

        onDraftStatus({
          status: "error",
          error
        });
      });
    }
  });

  return {
    ready,
    refresh,
    flushPending,
    cleanup
  };
}
