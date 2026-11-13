
/*
 * IZAKAZ v0.3.0
 * Orders — Home Component
 *
 * Responsibilities:
 * - Order date picker
 * - Cola / ABL supplier cards
 * - Schedule-based button availability
 *
 * No Supabase calls.
 */

(function () {
  "use strict";

  const DateUtils = window.IZAKAZOrdersDate;
  const Schedule = window.IZAKAZOrdersSchedule;

  if (!DateUtils || !Schedule) {
    throw new Error(
      "OrderHome: date-utils or schedule-service not loaded"
    );
  }

  const SUPPLIERS = ["Cola", "ABL"];

  function element(tag, className, text) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function createDatePicker(ctx, onDateChange) {
    const refresh = ctx.container.querySelector(
      "#roRefresh"
    );

    if (!refresh?.parentElement) {
      throw new Error(
        "OrderHome: roRefresh not found"
      );
    }

    const existing = ctx.container.querySelector(
      "#roOrderDate"
    );

    if (existing) {
      existing.value = ctx.selectedDate.iso;
      return existing;
    }

    const wrapper = element("label");
    wrapper.className = "ro-order-date";

    const label = element(
      "span",
      "",
      "Дата заказа:"
    );

    const input = element(
      "input",
      "ui-input"
    );

    input.id = "roOrderDate";
    input.type = "date";
    input.value = ctx.selectedDate.iso;

    wrapper.append(label, input);

    refresh.parentElement.insertBefore(
      wrapper,
      refresh
    );

    input.addEventListener(
      "change",
      () => {
        const selected = DateUtils.parseDate(
          input.value
        );

        if (!selected) {
          input.value = ctx.selectedDate.iso;

          ctx.ui?.toast?.(
            "Некорректная дата заказа",
            "warning"
          );

          return;
        }

        onDateChange(selected);
      },
      { signal: ctx.signal }
    );

    return input;
  }

  function makeSupplierCard(
    ctx,
    supplier,
    onOpen
  ) {
    const schedules = ctx.schedules || [];

    const supplierRows = Schedule.forSupplier(
      schedules,
      supplier
    );

    const dates = Schedule.targets(
      schedules,
      supplier,
      ctx.selectedDate.iso
    );

    const enabled = dates.length > 0;

    const card = element(
      "article",
      "ro-supplier-card"
    );

    card.append(
      element("h3", "", supplier)
    );

    const meta = element(
      "div",
      "ro-supplier-meta"
    );

    const days = Schedule.orderDays(
      schedules,
      supplier
    )
      .map(day => DateUtils.weekdayName(day))
      .join(", ");

    meta.append(
      element(
        "span",
        "ro-muted",
        "Дни заказа: " +
          (days || "График не задан")
      )
    );

    if (!supplierRows.length) {
      meta.append(
        element(
          "strong",
          "",
          "Для поставщика не задан график"
        )
      );
    } else if (enabled) {
      meta.append(
        element(
          "strong",
          "",
          "Выбранная дата — день заказа"
        )
      );

      meta.append(
        element(
          "span",
          "",
          "Поставка: " +
            dates
              .map(row =>
                DateUtils.pretty(row.deliveryDate)
              )
              .join(", ")
        )
      );
    } else {
      const nextDate = Schedule.nextOrderDate(
        schedules,
        supplier,
        ctx.selectedDate.iso
      );

      meta.append(
        element(
          "strong",
          "",
          "На выбранную дату заказ недоступен"
        )
      );

      meta.append(
        element(
          "span",
          "ro-muted",
          "Следующий день заказа: " +
            DateUtils.pretty(nextDate)
        )
      );
    }

    card.append(meta);

    const button = element(
      "button",
      enabled
        ? "btn btn-primary"
        : "btn btn-outline",
      enabled
        ? "Создать заказ"
        : "Не день заказа"
    );

    button.type = "button";
    button.disabled = !enabled;

    button.addEventListener(
      "click",
      () => {
        if (!Schedule.canOrder(
          ctx.schedules,
          supplier,
          ctx.selectedDate.iso
        )) {
          return;
        }

        onOpen(supplier);
      },
      { signal: ctx.signal }
    );

    card.append(button);

    return card;
  }

  function render(ctx, callbacks = {}) {
    const {
      onOpen = () => {},
      onDateChange = () => {}
    } = callbacks;

    const home = ctx.container.querySelector(
      "#roHome"
    );

    const count = ctx.container.querySelector(
      "#roCount"
    );

    const cards = ctx.container.querySelector(
      "#roSupplierCards"
    );

    if (!home || !count || !cards) {
      throw new Error(
        "OrderHome: required HTML elements missing"
      );
    }

    home.hidden = false;
    count.hidden = true;

    const dateInput = ctx.container.querySelector(
      "#roOrderDate"
    );

    if (dateInput) {
      dateInput.value = ctx.selectedDate.iso;
    }

    cards.replaceChildren(
      ...SUPPLIERS.map(supplier =>
        makeSupplierCard(
          ctx,
          supplier,
          onOpen
        )
      )
    );
  }

  function init(ctx, callbacks = {}) {
    const onDateChange =
      callbacks.onDateChange || (() => {});

    createDatePicker(
      ctx,
      onDateChange
    );

    render(ctx, callbacks);
  }

  window.IZAKAZOrdersHome = Object.freeze({
    init,
    render
  });
})();
