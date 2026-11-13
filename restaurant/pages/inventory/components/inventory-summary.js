
/* ==========================================================
   IZAKAZ v0.3.0
   RESTAURANT INVENTORY — SUMMARY

   - Server progress
   - Total quantities in base units
   - Missing products
   - Final validation
   - Finish inventory
   - Read-only completed/skipped sessions
   ========================================================== */

"use strict";

export function mountInventorySummary({
  container,
  service,
  sessionId,
  signal,
  beforeFinish,
  onFinished,
  onError
}) {
  if (!container || !service || !sessionId) {
    throw new Error(
      "InventorySummary: missing context"
    );
  }

  const controller = new AbortController();

  const state = {
    disposed: false,
    finishing: false,
    requestVersion: 0,
    session: null,
    items: [],
    entries: [],
    progress: null
  };

  const $ = selector =>
    container.querySelector(selector);

  const productsList = $("#riProductsList");
  const actionsFooter = $(".ri-count-actions");
  const finishButton = $("#riFinishInventory");

  if (!productsList || !finishButton) {
    throw new Error(
      "InventorySummary: required elements missing"
    );
  }

  function isActive() {
    return !state.disposed && !signal?.aborted;
  }

  function notify(message, type = "info") {
    if (window.RestaurantUI?.toast) {
      window.RestaurantUI.toast(message, type);
    } else {
      console.log(message);
    }
  }

  function reportError(error) {
    console.error("Inventory summary:", error);

    if (typeof onError === "function") {
      onError(error);
    } else {
      notify(error.message || "Ошибка", "error");
    }
  }

  function el(tag, className = "", text = null) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text !== null && text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function number(value) {
    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 3
    }).format(Number(value) || 0);
  }

  function numeric(value) {
    if (value === null || value === undefined) {
      return null;
    }

    if (value === "") return null;

    const converted = Number(value);

    return Number.isFinite(converted)
      ? converted
      : null;
  }

  function isTerminal() {
    return (
      state.session?.status === "completed" ||
      state.session?.status === "skipped"
    );
  }

  function entriesFor(itemId) {
    return state.entries.filter(
      entry => entry.session_item_id === itemId
    );
  }

  function calculateTotal(item) {
    const entries = entriesFor(item.id);

    if (entries.length === 0) {
      return {
        counted: false,
        total: null,
        unavailable: false
      };
    }

    const perCase = numeric(item.units_per_case);
    const perSleeve = numeric(item.units_per_sleeve);

    let total = 0;
    let unavailable = false;

    for (const entry of entries) {
      const cases = numeric(entry.cases);
      const sleeves = numeric(entry.sleeves);
      const units = numeric(entry.units);

      if (cases !== null) {
        if (cases === 0) {
          // Zero cases contributes zero regardless
          // of the packaging coefficient.
        } else if (perCase !== null && perCase > 0) {
          total += cases * perCase;
        } else {
          unavailable = true;
        }
      }

      if (sleeves !== null) {
        if (sleeves === 0) {
          // Explicit counted zero.
        } else if (
          perSleeve !== null &&
          perSleeve > 0
        ) {
          total += sleeves * perSleeve;
        } else {
          unavailable = true;
        }
      }

      if (units !== null) {
        total += units;
      }
    }

    return {
      counted: true,
      total: unavailable ? null : total,
      unavailable
    };
  }

  function missingItems() {
    const counted = new Set(
      state.entries.map(
        entry => entry.session_item_id
      )
    );

    return state.items.filter(
      item => !counted.has(item.id)
    );
  }

  // ----------------------------------------------------------
  // SUMMARY PANEL
  // ----------------------------------------------------------

  // The full report is available via PDF.
  // Keep progress and finish controls in the compact footer.
  const summary = document.createDocumentFragment();

  function buildHeading() {
    const heading = el(
      "div",
      "ri-category-heading"
    );

    heading.append(
      el(
        "strong",
        "ri-category-title",
        "Итоги инвентаризации"
      )
    );

    const status = el(
      "span",
      "ri-day-status"
    );

    const currentStatus =
      state.session?.status || "in_progress";

    const labels = {
      in_progress: "В работе",
      completed: "Завершено",
      skipped: "Пропущено"
    };

    status.textContent =
      labels[currentStatus] || currentStatus;

    status.dataset.status = currentStatus;

    heading.append(status);

    return heading;
  }

  function buildStatistics() {
    const wrapper = el("div");

    Object.assign(wrapper.style, {
      display: "grid",
      gridTemplateColumns:
        "repeat(auto-fit, minmax(145px, 1fr))",
      gap: "12px",
      padding: "18px"
    });

    const progress = state.progress || {};

    const stats = [
      {
        label: "Всего товаров",
        value: progress.total_products ??
          state.items.length
      },
      {
        label: "Подсчитано",
        value: progress.counted_products ?? 0
      },
      {
        label: "Не заполнено",
        value: progress.missing_products ?? 0
      },
      {
        label: "Выполнение",
        value:
          `${number(progress.completion_percent ?? 0)}%`
      }
    ];

    for (const stat of stats) {
      const card = el("div");

      Object.assign(card.style, {
        padding: "15px",
        background: "var(--ri-muted-bg)",
        borderRadius: "10px"
      });

      const value = el(
        "div",
        "",
        stat.value
      );

      Object.assign(value.style, {
        fontSize: "22px",
        fontWeight: "750",
        fontVariantNumeric: "tabular-nums"
      });

      const label = el(
        "div",
        "",
        stat.label
      );

      Object.assign(label.style, {
        color: "var(--ri-muted)",
        fontSize: "12px",
        marginTop: "5px"
      });

      card.append(value, label);
      wrapper.append(card);
    }

    return wrapper;
  }

  function buildMissingSection() {
    const missing = missingItems();

    const wrapper = el("div");

    Object.assign(wrapper.style, {
      padding: "0 18px 18px"
    });

    if (missing.length === 0) {
      const message = el(
        "p",
        "",
        state.items.length
          ? "Все товары подсчитаны."
          : "Список товаров пуст."
      );

      message.style.color =
        state.items.length
          ? "var(--ri-success)"
          : "var(--ri-muted)";

      wrapper.append(message);
      return wrapper;
    }

    const title = el(
      "strong",
      "",
      `Не заполнено: ${missing.length}`
    );

    title.style.fontSize = "13px";
    wrapper.append(title);

    const list = el("div");

    Object.assign(list.style, {
      display: "flex",
      flexDirection: "column",
      gap: "8px",
      marginTop: "12px"
    });

    for (const item of missing.slice(0, 10)) {
      const row = el(
        "div",
        "",
        item.product_name_snapshot
      );

      Object.assign(row.style, {
        padding: "9px 12px",
        background: "var(--ri-muted-bg)",
        borderRadius: "8px",
        fontSize: "12px",
        overflowWrap: "anywhere"
      });

      list.append(row);
    }

    if (missing.length > 10) {
      list.append(
        el(
          "div",
          "",
          `И ещё ${missing.length - 10} товаров`
        )
      );
    }

    wrapper.append(list);

    return wrapper;
  }

  function buildTotals() {
    const countedItems = state.items
      .map(item => ({
        item,
        result: calculateTotal(item)
      }))
      .filter(row => row.result.counted);

    if (countedItems.length === 0) {
      return null;
    }

    const wrapper = el("div");

    Object.assign(wrapper.style, {
      padding: "0 18px 18px"
    });

    const heading = el(
      "strong",
      "",
      "Сохранённые остатки"
    );

    heading.style.fontSize = "13px";

    wrapper.append(heading);

    const list = el("div");

    Object.assign(list.style, {
      display: "flex",
      flexDirection: "column",
      gap: "8px",
      marginTop: "12px"
    });

    for (const row of countedItems) {
      const itemRow = el("div");

      Object.assign(itemRow.style, {
        display: "flex",
        justifyContent: "space-between",
        gap: "14px",
        padding: "10px 12px",
        border: "1px solid var(--ri-border)",
        borderRadius: "8px",
        fontSize: "12px"
      });

      const name = el(
        "span",
        "",
        row.item.product_name_snapshot
      );

      const value = el(
        "strong",
        "",
        row.result.unavailable
          ? "Нет коэффициента упаковки"
          : `${number(row.result.total)} ${
              row.item.unit_snapshot || "ед."
            }`
      );

      value.style.textAlign = "right";

      itemRow.append(name, value);
      list.append(itemRow);
    }

    wrapper.append(list);

    return wrapper;
  }

  function renderProgress() {
    const progress = state.progress;
    if (!progress) return;

    const percentage = Math.max(
      0,
      Math.min(
        100,
        Number(progress.completion_percent || 0)
      )
    );

    const values = {
      "#riProgressPercent": `${number(percentage)}%`,
      "#riTotalProducts": progress.total_products ?? 0,
      "#riCountedProducts": progress.counted_products ?? 0,
      "#riMissingProducts": progress.missing_products ?? 0
    };

    for (const [selector, value] of Object.entries(values)) {
      const target = $(selector);

      if (target) {
        target.textContent = String(value);
      }
    }

    const bar = $("#riProgressFill");

    if (bar) {
      bar.style.width = `${percentage}%`;
    }

    const statusBox = $("#riCountStatus");

    if (statusBox) {
      const labels = {
        in_progress: "В работе",
        completed: "Завершено",
        skipped: "Пропущено"
      };

      statusBox.textContent =
        labels[state.session?.status] ||
        state.session?.status ||
        "";
    }
  }

  function renderFinishButton() {
    if (!isActive()) return;

    const progress = state.progress;

    const allowed =
      state.session?.status === "in_progress" &&
      progress?.can_finish === true &&
      state.items.length > 0;

    finishButton.hidden = isTerminal();

    finishButton.disabled =
      state.finishing || !allowed;

    finishButton.textContent =
      state.finishing
        ? "Завершение..."
        : "Завершить";
  }

  function render() {
    if (!isActive()) return;
    renderProgress();
    renderFinishButton();
  }

  // ----------------------------------------------------------
  // LOAD SERVER STATE
  // ----------------------------------------------------------

  async function refresh() {
    if (!isActive()) return;

    const request = ++state.requestVersion;

    const [session, items, entries, progress] =
      await Promise.all([
        service.getSession(sessionId),
        service.getItems(sessionId),
        service.getEntries(sessionId),
        service.getProgress(sessionId)
      ]);

    if (!isActive()) return;

    if (request !== state.requestVersion) {
      return;
    }

    state.session = session;
    state.items = items;
    state.entries = entries;
    state.progress = progress;

    render();

    return {
      session,
      items,
      entries,
      progress
    };
  }

  // ----------------------------------------------------------
  // FINISH INVENTORY
  // ----------------------------------------------------------

  async function finish() {
    if (!isActive() || state.finishing) return;

    state.finishing = true;
    renderFinishButton();

    try {
      // Optional hook for integration with
      // pending local edits / offline drafts.
      if (typeof beforeFinish === "function") {
        const allowed = await beforeFinish();

        if (allowed === false) {
          return;
        }
      }

      // Always re-read authoritative server state.
      const current = await refresh();

      if (!isActive()) return;

      if (
        current.session.status !== "in_progress"
      ) {
        throw new Error(
          "Инвентаризация уже закрыта"
        );
      }

      if (
        current.progress?.can_finish !== true ||
        current.progress.missing_products > 0
      ) {
        throw new Error(
          "Не все товары подсчитаны. " +
          "Заполните оставшиеся позиции."
        );
      }

      
        const confirmed = await window.RestaurantUI.confirm({
        title: "Завершить инвентаризацию?",
        message:
            "Все товары подсчитаны. После завершения " +
            "изменить или удалить записи будет невозможно. " +
            "Инвентаризация перейдёт в архив.",
        confirmText: "Завершить",
        cancelText: "Продолжить подсчёт"
        });


      if (!confirmed) return;

      const result = await service.finish(sessionId);

      if (!isActive()) return;

      await refresh();

      notify(
        "Инвентаризация завершена",
        "success"
      );

      if (typeof onFinished === "function") {
        await onFinished(result);
      }

    } catch (error) {
      if (isActive()) {
        reportError(error);
      }
    } finally {
      state.finishing = false;

      if (isActive()) {
        renderFinishButton();
      }
    }
  }

  finishButton.addEventListener(
    "click",
    finish,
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
    state.requestVersion++;
    controller.abort();

    // No summary DOM card to remove.
  }

  const ready = refresh();

  return Object.freeze({
    ready,
    refresh,
    finish,
    cleanup,
    getProgress: () => state.progress,
    getSession: () => state.session
  });
}
