
/*
 * IZAKAZ v0.3.0
 * ORDERS
 *
 * Stock counting + offline-first autosave
 * + daily order calculation.
 *
 * Calculation + single-transaction order confirmation.
 */

(function () {
  "use strict";

  const PAGE = "orders";
  const source = document.currentScript?.src;

  if (!source) {
    throw new Error("Orders: script URL not found");
  }

  const BASE = new URL(".", source);
  const loadedScripts = new Map();

  const DEPENDENCIES = [
    "utils/date-utils.js",
    "services/schedule-service.js",
    "utils/quantity-utils.js",
    "services/order-data-service.js",
    "components/order-home.js",
    "components/stock-table.js",
    "services/offline-store.js",
    "services/stock-service.js",
    "components/save-status.js",

    // Calculation modules
    "utils/order-calculator.js",
    "services/order-calculation-service.js",
    "components/calculation-view.js",
    "services/order-confirmation-service.js",
    "components/confirmation-view.js"
  ];

  const SYNC_DELAY = 900;

  let active = null;

  // ==========================================
  // MODULE LOADER
  // ==========================================

  function loadScript(path) {
    const url = new URL(path, BASE).href;

    if (loadedScripts.has(url)) {
      return loadedScripts.get(url);
    }

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");

      script.src = url;
      script.async = false;

      script.onload = resolve;

      script.onerror = () => {
        script.remove();
        reject(new Error("Не удалось загрузить " + path));
      };

      document.head.append(script);
    });

    loadedScripts.set(url, promise);

    promise.catch(() => loadedScripts.delete(url));

    return promise;
  }

  async function loadDependencies(ctx) {
    for (const path of DEPENDENCIES) {
      if (!isActive(ctx)) return false;
      await loadScript(path);
    }

    const names = [
      "IZAKAZOrdersDate",
      "IZAKAZOrdersSchedule",
      "IZAKAZOrdersQuantity",
      "IZAKAZOrdersData",
      "IZAKAZOrdersHome",
      "IZAKAZOrdersStockTable",
      "IZAKAZOrdersOfflineStore",
      "IZAKAZOrdersStockService",
      "IZAKAZOrdersSaveStatus",
      "IZAKAZOrdersCalculator",
      "IZAKAZOrdersCalculationService",
      "IZAKAZOrdersCalculationView",
      "IZAKAZOrdersConfirmationService",
      "IZAKAZOrdersConfirmationView"
    ];

    for (const name of names) {
      if (!window[name]) {
        throw new Error("Модуль не загружен: " + name);
      }
    }

    return isActive(ctx);
  }

  // ==========================================
  // HELPERS
  // ==========================================

  function isActive(ctx) {
    return active === ctx && !ctx.signal?.aborted;
  }

  function currentSession(ctx, session) {
    return isActive(ctx) && ctx.stockSession === session;
  }

  function showError(ctx, message) {
    if (!isActive(ctx)) return;

    const node = ctx.$("#roError");
    if (!node) return;

    node.hidden = !message;
    node.textContent = message || "";
  }

  function toast(ctx, message, type = "info") {
    if (!isActive(ctx)) return;
    ctx.ui?.toast?.(message, type);
  }

  function saveStatus(ctx, status, message) {
    if (!isActive(ctx)) return;

    window.IZAKAZOrdersSaveStatus.setStatus(
      ctx,
      status,
      message
    );
  }

  function identityFor(ctx, supplier, date) {
    return {
      userId: ctx.userId,
      restaurantId: ctx.access.restaurant.id,
      supplier,
      countDate: date
    };
  }

  function currentIdentity(ctx) {
    return identityFor(
      ctx,
      ctx.supplier,
      ctx.selectedDate.iso
    );
  }

  function valuesToItems(ctx) {
    return ctx.currentProducts.map(product => {
      const values = ctx.values.get(product.id) || {};

      return {
        productId: product.id,
        cases: values.cases ?? "",
        sleeves: values.sleeves ?? "",
        units: values.units ?? ""
      };
    });
  }

  function restoreValues(ctx, record) {
    ctx.values = new Map();

    for (const item of record?.items || []) {
      ctx.values.set(item.productId, {
        cases: item.cases ?? "",
        sleeves: item.sleeves ?? "",
        units: item.units ?? ""
      });
    }

    ctx.included = record?.deliveryIncluded ?? null;
  }

  function numeric(value, fallback = 0) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      return fallback;
    }

    const number = Number(value);

    return Number.isFinite(number)
      ? number
      : NaN;
  }

  function stockTotal(product, values) {
    const cases = numeric(values?.cases);
    const sleeves = numeric(values?.sleeves);
    const units = numeric(values?.units);

    const caseSize = numeric(product.unitsPerCase);
    const sleeveSize = numeric(product.unitsPerSleeve);

    if (
      ![cases, sleeves, units, caseSize, sleeveSize]
        .every(Number.isFinite)
    ) {
      throw new Error(
        "Некорректные остатки товара: " + product.name
      );
    }

    if (
      cases < 0 ||
      sleeves < 0 ||
      units < 0 ||
      (cases > 0 && caseSize <= 0) ||
      (sleeves > 0 && sleeveSize <= 0)
    ) {
      throw new Error(
        "Некорректная упаковка товара: " + product.name
      );
    }

    return (
      cases * caseSize +
      sleeves * sleeveSize +
      units
    );
  }

  // ==========================================
  // PROGRESS / NEXT BUTTON
  // ==========================================

  function getReadiness(ctx) {
    const Quantity = window.IZAKAZOrdersQuantity;

    const progress = Quantity.getProgress(
      ctx.currentProducts,
      ctx.values
    );

    const deliveryBox = ctx.$("#roTodayDelivery");

    const deliveryRequired =
      deliveryBox && !deliveryBox.hidden;

    const deliveryOk =
      !deliveryRequired ||
      ctx.included !== null;

    const valid = ctx.invalidFields.size === 0;

    return {
      progress,
      deliveryOk,
      valid,
      ready:
        progress.complete &&
        deliveryOk &&
        valid &&
        ctx.syncState === "synced"
    };
  }

  function updateNext(ctx) {
    if (!isActive(ctx) || !ctx.supplier) return;

    const state = getReadiness(ctx);
    const button = ctx.$("#roNext");
    const note = ctx.$("#roDraftNote");

    button.disabled =
      !state.ready ||
      ctx.calculationLoading;

    if (!state.valid) {
      note.textContent =
        "Исправьте некорректные значения.";
    } else if (!state.progress.complete) {
      note.textContent =
        `Заполнено: ${state.progress.completed}/` +
        `${state.progress.total}.`;
    } else if (!state.deliveryOk) {
      note.textContent =
        "Укажите, учтена ли поставка в остатках.";
    } else if (ctx.syncState === "synced") {
      note.textContent =
        "Все остатки сохранены. Можно перейти к расчёту.";
    } else if (ctx.syncState === "conflict") {
      note.textContent =
        "Конфликт с сервером. Расчёт недоступен.";
    } else if (ctx.syncState === "error") {
      note.textContent =
        "Ошибка сохранения. Проверьте статус.";
    } else {
      note.textContent =
        "Ожидается синхронизация остатков.";
    }
  }

  // ==========================================
  // AUTOSAVE
  // ==========================================

  function scheduleSync(ctx, session) {
    if (!currentSession(ctx, session)) return;

    clearTimeout(ctx.syncTimer);

    ctx.syncTimer = setTimeout(() => {
      void synchronizeCurrent(ctx, session);
    }, SYNC_DELAY);
  }

  async function synchronizeCurrent(ctx, session) {
    if (!currentSession(ctx, session)) return;

    const Stock = window.IZAKAZOrdersStockService;
    const identity = currentIdentity(ctx);

    try {
      await ctx.localSaveChain;

      if (!currentSession(ctx, session)) return;

      if (ctx.syncState === "conflict") {
        return;
      }

      ctx.syncState = "syncing";
      saveStatus(ctx, "syncing");
      updateNext(ctx);

      const result = await Stock.syncOne(
        ctx.db,
        identity
      );

      if (!currentSession(ctx, session)) return;

      const latest = await Stock.getLocal(identity);

      if (!currentSession(ctx, session)) return;

      if (
        result.status === "synced" &&
        latest?.status === "synced"
      ) {
        ctx.syncState = "synced";
        saveStatus(ctx, "synced");

      } else if (result.status === "conflict") {
        ctx.syncState = "conflict";
        saveStatus(ctx, "conflict");

      } else if (result.status === "offline") {
        ctx.syncState = "offline";
        saveStatus(ctx, "offline");

      } else if (result.status === "error") {
        ctx.syncState = "error";

        saveStatus(
          ctx,
          "error",
          "Ошибка синхронизации: " +
          (result.message || "неизвестная ошибка")
        );

      } else {
        ctx.syncState = "pending";
        saveStatus(ctx, "pending");
      }

      updateNext(ctx);

    } catch (error) {
      if (!currentSession(ctx, session)) return;

      ctx.syncState = "error";

      saveStatus(
        ctx,
        "error",
        "Ошибка: " + error.message
      );

      updateNext(ctx);
    }
  }

  function queueLocalSave(ctx) {
    if (!isActive(ctx) || !ctx.supplier) return;

    const session = ctx.stockSession;
    const identity = currentIdentity(ctx);

    const snapshot = {
      deliveryIncluded: ctx.included,
      items: valuesToItems(ctx)
    };

    ctx.syncState = "saving_local";
    saveStatus(ctx, "saving_local");
    updateNext(ctx);

    const saveTask = ctx.localSaveChain.then(
      () => window.IZAKAZOrdersStockService
        .saveLocal(identity, snapshot)
    );

    void saveTask.then(
      () => {
        if (!currentSession(ctx, session)) return;

        ctx.syncState = "pending";
        saveStatus(ctx, "pending");
        scheduleSync(ctx, session);
        updateNext(ctx);
      },
      error => {
        if (!currentSession(ctx, session)) return;

        ctx.syncState = "error";

        saveStatus(
          ctx,
          "error",
          "Не удалось сохранить на устройстве: " +
          error.message
        );

        updateNext(ctx);
      }
    );

    ctx.localSaveChain = saveTask.catch(error => {
      console.error("Orders local save:", error);
    });
  }

  // ==========================================
  // STOCK TABLE
  // ==========================================

  function stockCallbacks(ctx) {
    return {
      onChange: () => {
        if (!isActive(ctx)) return;

        queueLocalSave(ctx);
        updateNext(ctx);
      },

      onValidityChange: ({
        productId,
        field,
        valid
      }) => {
        const key = productId + ":" + field;

        if (valid) {
          ctx.invalidFields.delete(key);
        } else {
          ctx.invalidFields.add(key);
        }

        updateNext(ctx);
      },

      onProgressChange: () => {
        updateNext(ctx);
      }
    };
  }

  function renderStock(ctx) {
    window.IZAKAZOrdersStockTable.render(
      ctx,
      stockCallbacks(ctx)
    );

    updateNext(ctx);
  }

  // ==========================================
  // DELIVERY STATUS
  // ==========================================

  function configureDelivery(ctx) {
    const Schedule = window.IZAKAZOrdersSchedule;

    const required = Schedule.hasDeliveryOn(
      ctx.schedules,
      ctx.supplier,
      ctx.selectedDate.iso
    );

    const box = ctx.$("#roTodayDelivery");

    box.hidden = !required;

    if (!required) {
      ctx.included = null;
    }

    renderDeliverySelection(ctx);
  }

  function renderDeliverySelection(ctx) {
    ctx.$("#roTodayDelivery")
      .querySelectorAll("[data-ro-included]")
      .forEach(button => {
        const selected =
          ctx.included !== null &&
          (button.dataset.roIncluded === "yes") ===
            ctx.included;

        button.classList.toggle(
          "is-selected",
          selected
        );

        button.setAttribute(
          "aria-pressed",
          String(selected)
        );
      });
  }

  // ==========================================
  // DELIVERY DATES / COVERAGE
  // ==========================================

  function getCoverage(ctx) {
    const Schedule = window.IZAKAZOrdersSchedule;
    const Calculator = window.IZAKAZOrdersCalculator;

    const countDate = ctx.selectedDate.iso;

    const currentTargets = Schedule.targets(
      ctx.schedules,
      ctx.supplier,
      countDate
    );

    const deliveryDates = currentTargets
      .map(item => item.deliveryDate)
      .filter(Boolean)
      .sort();

    const deliveryDate = deliveryDates[0];

    if (!deliveryDate) {
      throw new Error(
        "Не найдена дата поставки по графику"
      );
    }

    // Find the next delivery AFTER the current one.
    // Example: Monday order -> Tuesday delivery,
    // next delivery on Friday.
    let nextDeliveryDate = null;

    for (let offset = 1; offset <= 28; offset++) {
      const candidateOrderDate = Calculator.addDays(
        countDate,
        offset
      );

      if (!Schedule.canOrder(
        ctx.schedules,
        ctx.supplier,
        candidateOrderDate
      )) {
        continue;
      }

      const targets = Schedule.targets(
        ctx.schedules,
        ctx.supplier,
        candidateOrderDate
      );

      for (const target of targets) {
        const candidate = target.deliveryDate;

        if (
          candidate > deliveryDate &&
          (
            !nextDeliveryDate ||
            candidate < nextDeliveryDate
          )
        ) {
          nextDeliveryDate = candidate;
        }
      }
    }

    if (!nextDeliveryDate) {
      throw new Error(
        "Не найдена следующая поставка в графике"
      );
    }

    if (
      Calculator.addDays(countDate, 60) <
      nextDeliveryDate
    ) {
      throw new Error(
        "Слишком большой период расчёта"
      );
    }

    return {
      countDate,
      deliveryDate,
      coverageStart: countDate,
      coverageEnd: nextDeliveryDate
    };
  }

  // ==========================================
  // CALCULATION CONTAINER
  // ==========================================

  function getCalculationScreen(ctx) {
    let screen = ctx.$("#roCalculationScreen");

    if (screen) return screen;

    screen = document.createElement("section");
    screen.id = "roCalculationScreen";
    screen.hidden = true;

    screen.style.cssText =
      "display:flex;" +
      "flex-direction:column;" +
      "gap:18px;";

    const header = document.createElement("div");
    header.className = "ro-heading";

    header.style.cssText =
      "display:flex;" +
      "align-items:center;" +
      "justify-content:space-between;" +
      "flex-wrap:wrap;" +
      "gap:12px;";

    const heading = document.createElement("div");

    const title = document.createElement("h2");
    title.id = "roCalcTitle";
    title.textContent = "Расчёт заказа";

    const subtitle = document.createElement("p");
    subtitle.id = "roCalcSubtitle";
    subtitle.style.margin = "5px 0 0";
    subtitle.style.opacity = ".75";

    heading.append(title, subtitle);

    const backButton = document.createElement("button");

    backButton.id = "roCalcBack";
    backButton.type = "button";
    backButton.className = "ui-btn ui-btn-secondary";
    backButton.textContent = "← Назад к остаткам";

    backButton.addEventListener("click", () => {
      if (ctx.calculation?.confirmedOrder) {
        showHome(ctx);
      } else {
        showCount(ctx);
      }
    }, { signal: ctx.signal });

    header.append(heading, backButton);

    const info = document.createElement("div");
    info.id = "roCalcInfo";
    info.className = "ro-save-status ro-save--pending";

    const list = document.createElement("div");
    list.id = "roCalcList";

    list.style.cssText =
      "display:flex;" +
      "flex-direction:column;" +
      "gap:16px;";

    const footer = document.createElement("div");
    footer.className = "ro-save-status ro-save--idle";

    footer.id = "roCalcFooter";
    footer.textContent = "Проверьте количество и подтвердите заказ.";

    screen.append(header, info, list, footer);

    ctx.$("#roCount").insertAdjacentElement(
      "afterend",
      screen
    );

    return screen;
  }

  function showCount(ctx) {
    if (!isActive(ctx)) return;

    const screen = ctx.$("#roCalculationScreen");

    if (screen) {
      screen.hidden = true;
      screen.style.display = "none";
    }

    ctx.$("#roHome").hidden = true;
    ctx.$("#roCount").hidden = false;

    ctx.calculationLoading = false;
    updateNext(ctx);
  }

  function showCalculation(ctx) {
    const screen = getCalculationScreen(ctx);

    ctx.$("#roHome").hidden = true;
    ctx.$("#roCount").hidden = true;

    screen.hidden = false;
    screen.style.display = "flex";
  }

  function calculationInfo(ctx, message, isError = false) {
    const node = ctx.$("#roCalcInfo");

    if (!node) return;

    node.textContent = message;

    node.className =
      "ro-save-status " +
      (isError ? "ro-save--error" : "ro-save--pending");
  }

  function calculationWarning(text) {
    const warning = document.createElement("div");
    warning.className = "ro-calc-warning";
    warning.style.cssText =
      "padding:14px;" +
      "border:1px solid #efb5b5;" +
      "border-radius:10px;";

    warning.textContent = text;
    return warning;
  }

  // ==========================================
  // RUN CALCULATION
  // ==========================================

  async function openCalculation(ctx) {
    if (!isActive(ctx) || ctx.calculationLoading) {
      return;
    }

    if (!getReadiness(ctx).ready) {
      toast(
        ctx,
        "Сначала завершите и сохраните подсчёт",
        "warning"
      );
      return;
    }

    ctx.calculationLoading = true;
    updateNext(ctx);

    const session = ctx.stockSession;

    try {
      const coverage = getCoverage(ctx);

      const Service =
        window.IZAKAZOrdersCalculationService;

      const Calculator =
        window.IZAKAZOrdersCalculator;

      const View =
        window.IZAKAZOrdersCalculationView;

      const data = await Service.loadCalculationData(
        ctx.db,
        {
          restaurantId: ctx.access.restaurant.id,
          supplier: ctx.supplier,
          products: ctx.currentProducts,
          fromDate: coverage.countDate,
          toDate: coverage.coverageEnd,

          // Answer saved in stock_counts
          todayDeliveryIncluded: ctx.included
        }
      );

      if (!currentSession(ctx, session)) return;

      // Verify the count is still synchronized
      // before showing the calculation.
      const identity = currentIdentity(ctx);

      const local =
        await window.IZAKAZOrdersStockService
          .getLocal(identity);

      if (!currentSession(ctx, session)) return;

      if (local?.status !== "synced") {
        throw new Error(
          "Остатки ещё не синхронизированы"
        );
      }

      const Confirmation = window.IZAKAZOrdersConfirmationService;
      const stockCount = await Confirmation.getStockCount(
        ctx.db, ctx.access.restaurant.id, ctx.supplier, coverage.countDate
      );
      if (!currentSession(ctx, session)) return;

      const existingOrder = await Confirmation.findOrder(
        ctx.db, stockCount.id, coverage.deliveryDate
      );
      if (!currentSession(ctx, session)) return;

      if (existingOrder?.status === "confirmed") {
        const confirmedDetails =
          await Confirmation.loadConfirmedDetails(
            ctx.db,
            existingOrder.id
          );

        if (!currentSession(ctx, session)) return;

        ctx.calculation = {
          coverage,
          results: [],
          errors: [],
          confirmedOrder: existingOrder,
          confirmedDetails,
          stockCount,
          finalCases: new Map()
        };

        renderCalculation(ctx);
        showCalculation(ctx);
        return;
      }
      if (existingOrder?.status === "cancelled") {
        throw new Error("Заказ отменён. Повторное создание недоступно");
      }

      const results = [];
      const errors = [];

      for (const product of ctx.currentProducts) {
        const values = ctx.values.get(product.id);

        if (!values) {
          errors.push(
            product.name + ": отсутствуют остатки"
          );
          continue;
        }

        const input = data.byProductId.get(product.id);

        if (!input) {
          errors.push(
            product.name + ": нет данных о товаре"
          );
          continue;
        }

        // Missing usage must not silently
        // turn into zero.
        let date = coverage.countDate;
        let hasMissingUsage = false;

        while (date <= coverage.coverageEnd) {
          const weekday = Calculator.dayNumber(date);

          const names = [
            null,
            "monday",
            "tuesday",
            "wednesday",
            "thursday",
            "friday",
            "saturday",
            "sunday"
          ];

          const dayName = names[weekday];

          if (input.weeklyUsage[dayName] === null) {
            hasMissingUsage = true;
            break;
          }

          date = Calculator.addDays(date, 1);
        }

        if (hasMissingUsage) {
          errors.push(
            product.name +
            ": не заполнена реализация на дни расчёта"
          );
          continue;
        }

        try {
          const initialStock = stockTotal(
            product,
            values
          );

          // The service preserves every confirmed order's product and
          // delivery date. Future deliveries remain in the forecast, while
          // count-day stock is added only when it was not counted already.
          const deliveries = (
            data.forecastDeliveries || []
          )
            .filter(
              delivery =>
                delivery.productId === product.id
            )
            .map(delivery => ({
              deliveryDate: delivery.deliveryDate,
              quantity: delivery.quantity,
              includedInStock: false
            }));

          const forecast = Calculator.calculateForecast({
            countDate: coverage.countDate,
            coverageEnd: coverage.coverageEnd,
            initialStock,
            weeklyUsage: input.weeklyUsage,
            coefficient: input.coefficient,
            deliveries
          });

          let recommendedCases = null;

          if (
            input.unitsPerCase !== null &&
            input.unitsPerCase > 0
          ) {
            recommendedCases =
              Calculator.recommendCases(
                forecast.requiredUnits,
                input.unitsPerCase
              ).recommendedCases;
          }

          results.push({
            product,
            input,
            forecast,
            recommendedCases
          });

        } catch (error) {
          errors.push(
            product.name + ": " + error.message
          );
        }
      }

      ctx.calculation = {
        coverage,
        results,
        errors,
        confirmedOrders: data.confirmedOrders,
        stockCount,
        finalCases: new Map()
      };

      renderCalculation(ctx);

      showCalculation(ctx);

    } catch (error) {
      if (!currentSession(ctx, session)) return;

      console.error(
        "Orders calculation:",
        error
      );

      toast(
        ctx,
        "Ошибка расчёта: " + error.message,
        "error"
      );

      showError(
        ctx,
        "Ошибка расчёта: " + error.message
      );

    } finally {
      if (currentSession(ctx, session)) {
        ctx.calculationLoading = false;
        updateNext(ctx);
      }
    }
  }

  async function submitConfirmation(ctx, calculation) {
    if (!isActive(ctx) || ctx.calculation !== calculation) {
      throw new Error("Расчёт больше не актуален");
    }
    if (!navigator.onLine || ctx.syncState !== "synced") {
      throw new Error("Необходимо подключение к сети и сохранённые остатки");
    }
    const Confirmation = window.IZAKAZOrdersConfirmationService;
    Confirmation.readSummary(calculation);
    const stock = await Confirmation.getStockCount(
      ctx.db, ctx.access.restaurant.id, ctx.supplier,
      calculation.coverage.countDate
    );
    if (!isActive(ctx) || ctx.calculation !== calculation) {
      throw new Error("Расчёт больше не актуален");
    }
    if (stock.id !== calculation.stockCount.id ||
        Number(stock.revision) !== Number(calculation.stockCount.revision)) {
      throw new Error("Остатки изменились. Выполните расчёт заново");
    }
    const result = await Confirmation.confirm(ctx.db, {
      stockCount: stock,
      expectedRevision: Number(calculation.stockCount.revision),
      calculation
    });
    if (!isActive(ctx) || ctx.calculation !== calculation) return;
    calculation.confirmedOrder = { id: result.order_id, status: "confirmed" };

    try {
        calculation.confirmedDetails =
          await Confirmation.loadConfirmedDetails(
            ctx.db,
            result.order_id
          );
      } catch (error) {
        console.warn(
          "Confirmed order details unavailable:",
          error
        );
      }

      if (
        !isActive(ctx) ||
        ctx.calculation !== calculation
      ) {
        return;
      }

    toast(ctx, "Заказ подтверждён", "success");
    renderCalculation(ctx);
  }

  function renderCalculation(ctx) {
    const calculation = ctx.calculation;

    if (!calculation) return;

    const { coverage, results, errors } = calculation;

    const screen = getCalculationScreen(ctx);

    // Показываем кнопку «Назад к остаткам»
    // только до подтверждения заказа.

    const backButton = screen.querySelector("#roCalcBack");

      if (backButton) {
        backButton.style.display = "";

        backButton.textContent = calculation.confirmedOrder
          ? "← Назад к заказам"
          : "← Назад к остаткам";
     }

    screen.querySelector("#roCalcTitle").textContent =
      ctx.supplier + " — Расчёт заказа";

    screen.querySelector("#roCalcSubtitle").textContent =
      "Подсчёт: " + coverage.countDate +
      " · Поставка: " + coverage.deliveryDate +
      " · Прогноз до: " + coverage.coverageEnd;

    const list = screen.querySelector("#roCalcList");
    list.replaceChildren();
    const footer = screen.querySelector("#roCalcFooter");
    footer.replaceChildren();

    
    if (calculation.confirmedOrder) {
      calculationInfo(
        ctx,
        "Заказ подтверждён. " +
        "Актуальные количества загружены из Supabase."
      );

      const openDeliveries = () => {
        // Поставки будут загружать актуальный
        // заказ из той же базы данных.
        window.location.hash = "#/deliveries";
      };

      if (calculation.confirmedDetails) {
        const confirmedView =
          window.IZAKAZOrdersConfirmationView
            .renderConfirmedDetails({
              details: calculation.confirmedDetails,
              onOpenDeliveries: openDeliveries
            });

        list.append(confirmedView);

      } else {
        list.append(
          calculationWarning(
            "Заказ № " +
            calculation.confirmedOrder.id +
            " подтверждён, но не удалось " +
            "загрузить его состав. " +
            "Откройте страницу заново."
          )
        );
      }

      return;
    }


    if (errors.length > 0) {
      calculationInfo(
        ctx,
        "Не для всех товаров удалось выполнить расчёт. " +
        "Проверьте предупреждения ниже.",
        true
      );

      const warning = calculationWarning(
        "Расчёт неполный. " +
        "Товары с отсутствующей реализацией " +
        "или некорректными данными требуют исправления."
      );

      list.append(warning);

      for (const error of errors) {
        list.append(calculationWarning(error));
      }

    } else {
      calculationInfo(
        ctx,
        "Предварительный прогноз рассчитан. " +
        "Поставка текущего заказа не включена в остаток."
      );
    }

    for (const item of results) {
      const previous = calculation.finalCases.get(
        item.product.id
      );

      const card =
        window.IZAKAZOrdersCalculationView.render({
          product: item.product,
          forecast: item.forecast,
          unitsPerCase: item.input.unitsPerCase,
          deliveryDate: coverage.deliveryDate,

          recommendedCases: item.recommendedCases,

          finalCases:
            previous ?? item.recommendedCases,

          onCasesChange: ({
            productId,
            finalCases
          }) => {
            calculation.finalCases.set(productId, finalCases);
            updateConfirmationSummary(ctx, calculation);
          }
        });

      list.append(card);
    }

    if (!results.length) {
      list.append(calculationWarning("Нет товаров, готовых к расчёту."));
    }
    updateConfirmationSummary(ctx, calculation);
  }

  function updateConfirmationSummary(ctx, calculation) {
    if (!isActive(ctx) || ctx.calculation !== calculation) return;
    const footer = ctx.$("#roCalcFooter");
    if (!footer || calculation.confirmedOrder) return;
    footer.replaceChildren();
    try {
      if (calculation.results.length !== ctx.currentProducts.length) {
        throw new Error("Не все товары рассчитаны");
      }
      const Confirmation = window.IZAKAZOrdersConfirmationService;
      const summary = Confirmation.readSummary(calculation);
      footer.append(window.IZAKAZOrdersConfirmationView.renderSummary({
        calculation, summary,
        onConfirm: () => {
          // Revalidate at click time, not only when rendering the button.
          try {
            const current = Confirmation.readSummary(calculation);
            window.IZAKAZOrdersConfirmationView.openConfirmModal({
              supplier: ctx.supplier,
              coverage: calculation.coverage,
              summary: current,
              onSubmit: () => submitConfirmation(ctx, calculation)
            });
          } catch (error) { toast(ctx, error.message, "warning"); }
        }
      }));
    } catch (error) {
      footer.append(calculationWarning("Подтверждение недоступно: " + error.message));
    }
  }

  // ==========================================
  // OPEN STOCK COUNT
  // ==========================================

  async function openSupplier(ctx, supplier) {
    if (!isActive(ctx)) return;

    const Schedule = window.IZAKAZOrdersSchedule;
    const Dates = window.IZAKAZOrdersDate;
    const Stock = window.IZAKAZOrdersStockService;

    if (!Schedule.canOrder(
      ctx.schedules,
      supplier,
      ctx.selectedDate.iso
    )) {
      toast(
        ctx,
        "На выбранную дату заказ недоступен",
        "warning"
      );
      return;
    }

    clearTimeout(ctx.syncTimer);

    const session = ++ctx.stockSession;

    ctx.supplier = supplier;

    ctx.currentProducts = ctx.products.filter(
      product => Schedule.supplierMatches(
        product.supplier,
        supplier
      )
    );

    ctx.values = new Map();
    ctx.invalidFields.clear();

    ctx.category = null;
    ctx.included = null;
    ctx.calculation = null;
    ctx.calculationLoading = false;

    const calcScreen = ctx.$("#roCalculationScreen");

    if (calcScreen) {
      calcScreen.hidden = true;
      calcScreen.style.display = "none";
    }

    ctx.$("#roHome").hidden = true;
    ctx.$("#roCount").hidden = false;

    ctx.$("#roCountTitle").textContent =
      supplier + " — Подсчёт остатков";

    const targets = Schedule.targets(
      ctx.schedules,
      supplier,
      ctx.selectedDate.iso
    );

    ctx.$("#roCountSubtitle").textContent =
      "Поставка: " +
      targets.map(item =>
        Dates.pretty(item.deliveryDate)
      ).join(", ");

    ctx.$("#roCountDate").textContent =
      "Дата подсчёта: " +
      Dates.pretty(ctx.selectedDate.iso);

    configureDelivery(ctx);

    window.IZAKAZOrdersSaveStatus.mount(ctx);

    ctx.syncState = "syncing";

    saveStatus(
      ctx,
      "syncing",
      "Загрузка сохранённых остатков…"
    );

    const identity = currentIdentity(ctx);

    try {
      const state = await Stock.prepareCount(
        ctx.db,
        identity
      );

      if (!currentSession(ctx, session)) return;

      // A confirmed order is read-only in «Заказы».
      // It is shown before permitting any new stock input.
      const currentCoverage = getCoverage(ctx);
      let savedCount = null;
      try {
        savedCount = await window.IZAKAZOrdersConfirmationService.getStockCount(
          ctx.db, ctx.access.restaurant.id, supplier, ctx.selectedDate.iso
        );
      } catch (error) {
        if (!/не найден/.test(error.message)) throw error;
      }
      if (!currentSession(ctx, session)) return;
      if (savedCount) {
        const existing = await window.IZAKAZOrdersConfirmationService.findOrder(
          ctx.db, savedCount.id, currentCoverage.deliveryDate
        );
        if (!currentSession(ctx, session)) return;
        if (existing?.status === "confirmed") {
        const confirmedDetails =
          await window
            .IZAKAZOrdersConfirmationService
            .loadConfirmedDetails(
              ctx.db,
              existing.id
            );

        if (!currentSession(ctx, session)) return;

        ctx.calculation = {
          coverage: currentCoverage,
          results: [],
          errors: [],
          confirmedOrder: existing,
          confirmedDetails,
          stockCount: savedCount,
          finalCases: new Map()
        };

        renderCalculation(ctx);
        showCalculation(ctx);
        return;
      }
      }

      restoreValues(ctx, state.local);

      configureDelivery(ctx);

      if (!ctx.$("#roTodayDelivery").hidden) {
        ctx.included =
          state.local?.deliveryIncluded ?? null;
      }

      renderDeliverySelection(ctx);

      ctx.syncState = state.status;

      if (state.status === "empty") {
        ctx.syncState = "idle";
        saveStatus(ctx, "idle");

      } else if (state.status === "synced") {
        saveStatus(ctx, "synced");

      } else if (state.status === "pending") {
        saveStatus(ctx, "pending");

      } else if (state.status === "offline") {
        saveStatus(
          ctx,
          state.local ? "offline" : "error",
          state.local
            ? undefined
            : "Нет сети и сохранённых остатков"
        );

      } else if (state.status === "conflict") {
        saveStatus(ctx, "conflict");

      } else {
        saveStatus(
          ctx,
          "error",
          state.message || "Не удалось загрузить остатки"
        );
      }

      renderStock(ctx);

      if (
        state.status === "pending" &&
        state.canSync
      ) {
        scheduleSync(ctx, session);
      }

    } catch (error) {
      if (!currentSession(ctx, session)) return;

      ctx.syncState = "error";

      saveStatus(ctx, "error", error.message);

      showError(
        ctx,
        "Ошибка загрузки остатков: " +
        error.message
      );

      renderStock(ctx);
    }
  }

  // ==========================================
  // HOME
  // ==========================================

  function showHome(ctx) {
    if (!isActive(ctx)) return;

    clearTimeout(ctx.syncTimer);

    ctx.stockSession++;
    ctx.supplier = null;

    ctx.calculation = null;
    ctx.calculationLoading = false;

    const screen = ctx.$("#roCalculationScreen");

    if (screen) {
      screen.hidden = true;
      screen.style.display = "none";
    }

    showError(ctx, "");

    window.IZAKAZOrdersHome.render(
      ctx,
      homeCallbacks(ctx)
    );
  }

  function homeCallbacks(ctx) {
    return {
      onOpen: supplier => {
        void openSupplier(ctx, supplier);
      },

      onDateChange: date => {
        if (!isActive(ctx)) return;

        ctx.selectedDate = date;
        showHome(ctx);
      }
    };
  }

  // ==========================================
  // DATA / EVENTS
  // ==========================================

  async function loadData(ctx) {
    const Data = window.IZAKAZOrdersData;

    const result = await Data.loadRestaurantData(
      ctx.db,
      ctx.access.restaurant.id
    );

    if (!isActive(ctx)) return;

    ctx.schedules = result.schedules;
    ctx.products = result.products;
  }

  function setupEvents(ctx) {
    ctx.$("#roBack").addEventListener(
      "click",
      () => showHome(ctx),
      { signal: ctx.signal }
    );

    ctx.$("#roNext").addEventListener(
      "click",
      () => {
        void openCalculation(ctx);
      },
      { signal: ctx.signal }
    );

    ctx.$("#roRefresh").addEventListener(
      "click",
      async () => {
        const button = ctx.$("#roRefresh");
        button.disabled = true;

        try {
          await loadData(ctx);

          if (!isActive(ctx)) return;

          showHome(ctx);
          toast(ctx, "Данные обновлены", "success");

        } catch (error) {
          showError(ctx, error.message);

        } finally {
          if (isActive(ctx)) {
            button.disabled = false;
          }
        }
      },
      { signal: ctx.signal }
    );

    ctx.$("#roTodayDelivery")
      .querySelectorAll("[data-ro-included]")
      .forEach(button => {
        button.addEventListener(
          "click",
          () => {
            if (!ctx.supplier) return;

            ctx.included =
              button.dataset.roIncluded === "yes";

            renderDeliverySelection(ctx);

            queueLocalSave(ctx);
            updateNext(ctx);
          },
          { signal: ctx.signal }
        );
      });

    window.addEventListener(
      "online",
      () => {
        if (!isActive(ctx)) return;

        if (ctx.supplier) {
          scheduleSync(ctx, ctx.stockSession);
        }

        void window.IZAKAZOrdersStockService
          .syncPending(
            ctx.db,
            ctx.userId,
            ctx.access.restaurant.id
          )
          .catch(error => {
            console.warn(
              "Orders pending sync:",
              error
            );
          });
      },
      { signal: ctx.signal }
    );
  }

  // ==========================================
  // INIT / CLEANUP
  // ==========================================

  async function init({
    container,
    access,
    db,
    signal,
    ui
  }) {
    if (
      !container ||
      !db ||
      !access?.restaurant?.id
    ) {
      throw new Error(
        "Orders: отсутствует контекст ресторана"
      );
    }

    const ctx = {
      container,
      access,
      db,
      signal,
      ui,

      userId: null,
      selectedDate: null,

      schedules: [],
      products: [],
      currentProducts: [],

      supplier: null,
      category: null,
      included: null,

      values: new Map(),
      invalidFields: new Set(),

      stockSession: 0,
      syncTimer: null,
      localSaveChain: Promise.resolve(),
      syncState: "idle",

      calculation: null,
      calculationLoading: false
    };

    ctx.$ = selector =>
      container.querySelector(selector);

    active = ctx;

    try {
      const loaded = await loadDependencies(ctx);

      if (!loaded || !isActive(ctx)) return;

      const { data, error } =
        await db.auth.getUser();

      if (error || !data?.user?.id) {
        throw new Error(
          "Не удалось определить пользователя"
        );
      }

      if (!isActive(ctx)) return;

      ctx.userId = data.user.id;

      const Dates = window.IZAKAZOrdersDate;

      ctx.selectedDate = Dates.parseDate(
        Dates.todayISO()
      );

      ctx.$("#roRestaurant").textContent =
        access.restaurant.name || "Ресторан";

      setupEvents(ctx);

      await loadData(ctx);

      if (!isActive(ctx)) return;

      window.IZAKAZOrdersHome.init(
        ctx,
        homeCallbacks(ctx)
      );

    } catch (error) {
      if (!isActive(ctx)) return;

      console.error("Orders init:", error);

      showError(
        ctx,
        "Ошибка загрузки: " +
        error.message
      );

      throw error;
    }
  }

  function cleanup() {
    if (active) {
      clearTimeout(active.syncTimer);
      active.stockSession++;
    }

    active = null;
  }

  window.RestaurantPageLoader.register(PAGE, {
    init,
    cleanup
  });
})();
