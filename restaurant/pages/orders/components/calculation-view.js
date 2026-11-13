
/*
 * IZAKAZ v0.3.0
 * Orders — Calculation View v3
 *
 * Collapsible product cards.
 *
 * Default: collapsed.
 * Expanded: metrics, order input,
 * daily forecast and warnings.
 *
 * Uses the existing order-calculator.js.
 * No Supabase writes.
 */

(function () {
  "use strict";

  const DAYS = [
    "ВС", "ПН", "ВТ", "СР",
    "ЧТ", "ПТ", "СБ"
  ];

  const Calculator =
    window.IZAKAZOrdersCalculator;

  function el(tag, className = "", text) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function format(value) {
    const number = Number(value);

    if (!Number.isFinite(number)) {
      return "—";
    }

    return number.toLocaleString("ru-RU", {
      maximumFractionDigits: 4
    });
  }

  function shortDate(iso) {
    const parts = iso.split("-");

    return parts[2] + "." + parts[1];
  }

  function dayName(iso) {
    const [y, m, d] = iso
      .split("-")
      .map(Number);

    const date = new Date(
      Date.UTC(y, m - 1, d)
    );

    return DAYS[date.getUTCDay()];
  }

  function metric(label, value, unit, accent = false) {
    const card = el(
      "div",
      "ro-v2-metric" +
      (accent ? " ro-v2-metric--accent" : "")
    );

    const title = el(
      "span",
      "ro-v2-metric-label",
      label
    );

    const amount = el(
      "strong",
      "ro-v2-metric-value"
    );

    const number = el(
      "span",
      "",
      format(value)
    );

    amount.append(
      number,
      el("small", "", unit)
    );

    card.append(title, amount);

    return {
      element: card,
      number
    };
  }

  function createDay(day, deliveryDate, unit) {
    const isDelivery =
      day.date === deliveryDate;

    const card = el(
      "div",
      "ro-v2-day" +
      (isDelivery ? " ro-v2-day--delivery" : "")
    );

    const header = el("div", "ro-v2-day-head");

    header.append(
      el("strong", "", dayName(day.date)),
      el("span", "", shortDate(day.date))
    );

    const balance = el(
      "div",
      "ro-v2-day-balance"
    );

    const balanceNumber = el(
      "strong",
      "",
      format(day.closingBalance)
    );

    balance.append(
      balanceNumber,
      el("small", "", unit)
    );

    const usage = el(
      "div",
      "ro-v2-day-usage",
      "Расход: " +
      format(day.usage) +
      " " + unit
    );

    const incoming = el(
      "div",
      "ro-v2-day-incoming"
    );

    incoming.hidden = true;

    const order = el(
      "div",
      "ro-v2-day-order"
    );

    order.hidden = true;

    card.append(
      header,
      el(
        "span",
        "ro-v2-day-label",
        "Остаток"
      ),
      balance,
      usage,
      incoming,
      order
    );

    return {
      card,
      balanceNumber,
      incoming,
      order,
      isDelivery
    };
  }

  function render({
    product,
    forecast,
    unitsPerCase,
    deliveryDate,
    recommendedCases,
    finalCases,
    onCasesChange
  }) {
    if (
      !product ||
      !forecast?.days?.length ||
      !Calculator
    ) {
      throw new Error(
        "CalculationView: invalid data"
      );
    }

    const unit = product.unit || "шт";
    const caseSize = Number(unitsPerCase);

    const hasPackaging =
      unitsPerCase !== null &&
      unitsPerCase !== undefined &&
      Number.isFinite(caseSize) &&
      caseSize > 0;

    const initialCases =
      finalCases ?? recommendedCases ?? 0;

    const root = el(
      "section",
      "ro-v2-product ro-v3-product"
    );

    // =====================================
    // COLLAPSED HEADER
    // =====================================

    const summary = el(
      "div",
      "ro-v3-summary"
    );

    const identity = el(
      "div",
      "ro-v3-identity"
    );

    identity.append(
      el("h3", "", product.name),
      el(
        "span",
        "ro-v3-code",
        product.code || ""
      )
    );

    const dateInfo = el(
      "div",
      "ro-v3-summary-info"
    );

    const dateIcon = el(
      "span",
      "ro-v3-info-icon",
      "▦"
    );

    dateIcon.setAttribute(
      "aria-hidden",
      "true"
    );

    dateInfo.append(
      dateIcon,
      el(
        "span",
        "",
        "Поставка: " +
        shortDate(deliveryDate) +
        " · До " +
        shortDate(forecast.coverageEnd)
      )
    );

    const quantityInfo = el(
      "div",
      "ro-v3-summary-info ro-v3-summary-quantity"
    );

    const quantityIcon = el(
      "span",
      "ro-v3-info-icon",
      "▣"
    );

    quantityIcon.setAttribute(
      "aria-hidden",
      "true"
    );

    const quantityText = el(
      "span",
      "",
      "Заказ: " + format(initialCases) + " CASE"
    );

    quantityInfo.append(
      quantityIcon,
      quantityText
    );

    const toggle = el(
      "button",
      "ro-v3-toggle",
      "Развернуть"
    );

    toggle.type = "button";
    toggle.setAttribute(
      "aria-expanded",
      "false"
    );

    summary.append(
      identity,
      dateInfo,
      quantityInfo,
      toggle
    );

    // =====================================
    // EXPANDED BODY
    // =====================================

    const details = el(
      "div",
      "ro-v3-details"
    );

    details.hidden = true;

    const top = el(
      "div",
      "ro-v3-details-top"
    );

    const metrics = el(
      "div",
      "ro-v2-metrics"
    );

    const stockMetric = metric(
      "Факт. остаток",
      forecast.initialStock,
      unit
    );

    const usageMetric = metric(
      "Расход за период",
      forecast.totalUsage,
      unit
    );

    const caseMetric = metric(
      "1 CASE",
      hasPackaging ? caseSize : NaN,
      unit
    );

    const afterMetric = metric(
      "Остаток после",
      forecast.finalBalance,
      unit,
      true
    );

    metrics.append(
      stockMetric.element,
      usageMetric.element,
      caseMetric.element,
      afterMetric.element
    );

    // =====================================
    // ORDER BOX
    // =====================================

    const orderBox = el(
      "div",
      "ro-v2-order-box"
    );

    const orderLabel = el(
      "span",
      "ro-v2-order-label",
      "ЗАКАЗАТЬ"
    );

    const inputRow = el(
      "div",
      "ro-v2-order-input-row"
    );

    const caseInput = el(
      "input",
      "ro-v2-case-input"
    );

    caseInput.type = "number";
    caseInput.min = "0";
    caseInput.step = "1";
    caseInput.inputMode = "numeric";
    caseInput.value = String(initialCases);
    caseInput.disabled = !hasPackaging;

    inputRow.append(
      caseInput,
      el(
        "strong",
        "ro-v2-case-unit",
        "CASE"
      )
    );

    const orderVolume = el(
      "div",
      "ro-v2-order-volume"
    );

    orderBox.append(
      orderLabel,
      inputRow,
      orderVolume
    );

    top.append(
      metrics,
      orderBox
    );

    // =====================================
    // FORECAST
    // =====================================

    const forecastHeading = el(
      "div",
      "ro-v2-forecast-heading"
    );

    forecastHeading.append(
      el(
        "h4",
        "",
        "ПРОГНОЗ ПО ДНЯМ"
      ),
      el(
        "span",
        "",
        shortDate(forecast.countDate) +
        " — " +
        shortDate(forecast.coverageEnd)
      )
    );

    const daysContainer = el(
      "div",
      "ro-v2-days"
    );

    const dayViews = forecast.days.map(day => {
      const view = createDay(
        day,
        deliveryDate,
        unit
      );

      daysContainer.append(view.card);

      return view;
    });

    const warning = el(
      "div",
      "ro-v2-warning"
    );

    warning.hidden = true;

    details.append(
      top,
      forecastHeading,
      daysContainer,
      warning
    );

    root.append(
      summary,
      details
    );

    // =====================================
    // COLLAPSE / EXPAND
    // =====================================

    function setExpanded(expanded) {
      details.hidden = !expanded;

      root.classList.toggle(
        "ro-v3-product--expanded",
        expanded
      );

      toggle.textContent = expanded
        ? "Свернуть"
        : "Развернуть";

      toggle.setAttribute(
        "aria-expanded",
        String(expanded)
      );
    }

    toggle.addEventListener(
      "click",
      () => {
        setExpanded(details.hidden);
      }
    );

    // All products start collapsed.
    setExpanded(false);

    // =====================================
    // LIVE ORDER FORECAST
    // =====================================

    function updateForecast(cases) {
      if (!hasPackaging) return;

      const orderedUnits =
        cases * caseSize;

      const projected =
        Calculator.projectWithOrder(
          forecast,
          deliveryDate,
          orderedUnits
        );

      quantityText.textContent =
        "Заказ: " +
        format(cases) +
        " CASE";

      orderVolume.textContent =
        format(orderedUnits) +
        " " + unit;

      const lastDay =
        projected[projected.length - 1];

      const finalBalance =
        lastDay?.projectedBalance ??
        forecast.finalBalance;

      afterMetric.number.textContent =
        format(finalBalance);

      afterMetric.element.classList.toggle(
        "ro-v2-metric--negative",
        finalBalance < 0
      );

      let shortageBeforeArrival = false;

      projected.forEach((day, index) => {
        const view = dayViews[index];

        view.balanceNumber.textContent =
          format(day.projectedBalance);

        view.card.classList.toggle(
          "ro-v2-day--negative",
          day.projectedBalance < 0
        );

        if (day.incoming > 0) {
          view.incoming.textContent =
            "+ Поставка: " +
            format(day.incoming) +
            " " + unit;

          view.incoming.hidden = false;
        } else {
          view.incoming.hidden = true;
        }

        if (view.isDelivery) {
          view.order.textContent =
            "+ Заказ: " +
            format(orderedUnits) +
            " " + unit;

          view.order.hidden = false;
        } else {
          view.order.hidden = true;
        }

        if (
          day.date <= deliveryDate &&
          day.projectedBalance < 0
        ) {
          shortageBeforeArrival = true;
        }
      });

      if (shortageBeforeArrival) {
        warning.hidden = false;
        warning.textContent =
          "Внимание: до поступления заказа " +
          "прогнозируется отрицательный остаток. " +
          "Новая поставка не покрывает расход " +
          "за предыдущие дни.";
      } else if (finalBalance < 0) {
        warning.hidden = false;
        warning.textContent =
          "Заказанного количества недостаточно " +
          "до конца периода.";
      } else {
        warning.hidden = true;
      }
    }

    caseInput.addEventListener(
      "input",
      () => {
        const raw = caseInput.value.trim();
        const cases = Number(raw);

        const valid =
          raw !== "" &&
          Number.isSafeInteger(cases) &&
          cases >= 0;

        caseInput.classList.toggle(
          "is-invalid",
          !valid
        );

        if (!valid) {
          warning.hidden = false;
          warning.textContent = "Укажите целое количество кейсов от 0.";
          if (typeof onCasesChange === "function") {
            onCasesChange({ productId: product.id, finalCases: null });
          }
          return;
        }

        updateForecast(cases);

        if (
          typeof onCasesChange === "function"
        ) {
          onCasesChange({
            productId: product.id,
            finalCases: cases
          });
        }
      }
    );

    if (!hasPackaging) {
      orderVolume.textContent =
        "Нет данных";

      quantityText.textContent =
        "Заказ: нет упаковки";

      warning.hidden = false;

      warning.textContent =
        "Не указан размер кейса. " +
        "Проверьте настройки товара.";
    } else {
      updateForecast(
        Number(initialCases)
      );
    }

    return root;
  }

  window.IZAKAZOrdersCalculationView =
    Object.freeze({
      render
    });
})();
