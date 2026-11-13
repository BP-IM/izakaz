
/* ==========================================================
   IZAKAZ v0.3.0
   RESTAURANT INVENTORY — MAIN CONTROLLER
   AUTO-SAVE + OFFLINE SYNC
   ========================================================== */

(function () {
  "use strict";

  const scriptUrl = document.currentScript?.src;

  if (!scriptUrl) {
    throw new Error(
      "Inventory: невозможно определить путь модуля"
    );
  }

  const path = (folder, name) =>
    new URL(`./${folder}/${name}`, scriptUrl).href;

  const PATHS = Object.freeze({
    service: path(
      "services",
      "inventory-service.js"
    ),
    calendar: path(
      "components",
      "inventory-calendar.js"
    ),
    count: path(
      "components",
      "inventory-count-view.js"
    ),
    summary: path(
      "components",
      "inventory-summary.js"
    ),
    offline: path(
      "services",
      "inventory-offline-store.js"
    ),
    sync: path(
      "services",
      "inventory-sync.js"
    ),
    print: path(
      "services",
      "inventory-print.js"
    )
  });

  let active = null;
  let importsPromise = null;

  function importModules() {
    if (!importsPromise) {
      importsPromise = Promise.all([
        import(PATHS.service),
        import(PATHS.calendar),
        import(PATHS.count),
        import(PATHS.summary),
        import(PATHS.offline),
        import(PATHS.sync),
        import(PATHS.print)
      ]).then(([
        service,
        calendar,
        count,
        summary,
        offline,
        sync,
        print
      ]) => ({
        service,
        calendar,
        count,
        summary,
        offline,
        sync,
        print
      })).catch(error => {
        importsPromise = null;
        throw error;
      });
    }

    return importsPromise;
  }

  function $(ctx, selector) {
    return ctx.container.querySelector(selector);
  }

  function alive(ctx) {
    return active === ctx &&
      !ctx.disposed &&
      !ctx.signal?.aborted;
  }

  function notify(message, type = "info") {
    if (window.RestaurantUI?.toast) {
      window.RestaurantUI.toast(message, type);
    } else {
      console.log(`[Inventory] ${message}`);
    }
  }

  function errorMessage(error) {
    const message =
      error?.message || "Неизвестная ошибка";

    if (message.includes(
      "Previous day not completed"
    )) {
      return "Предыдущий день не завершён " +
        "Для перехода требуется PIN-код";
    }

    if (message.includes(
      "Date outside allowed calendar"
    )) {
      return "Выбранная дата недоступна";
    }

    if (message.includes(
      "No eligible inventory products"
    )) {
      return "Для этой даты нет товаров в списке";
    }

    if (message.includes("permission denied")) {
      return "Недостаточно прав для операции";
    }

    if (message.includes(
      "INVENTORY_VERSION_CONFLICT"
    )) {
      return "Конфликт версий " +
        "Другие изменения уже сохранены на сервере";
    }

    return message;
  }

  function showError(ctx, error) {
    if (!alive(ctx)) return;

    console.error("[Inventory]", error);

    const message = errorMessage(error);
    const element = $(ctx, "#riError");

    if (element) {
      element.hidden = false;
      element.textContent = message;
    }

    notify(message, "error");
  }

  function clearError(ctx) {
    const element = $(ctx, "#riError");

    if (element) {
      element.hidden = true;
      element.textContent = "";
    }
  }

  function setSaveIndicator(
    ctx,
    message,
    status = ""
  ) {
    if (!alive(ctx)) return;

    const indicator = $(
      ctx,
      "#riSaveIndicator"
    );

    if (!indicator) return;

    indicator.textContent = message;

    indicator.classList.remove(
      "is-saved",
      "is-error",
      "is-saving"
    );

    if (status) {
      indicator.classList.add(
        `is-${status}`
      );
    }
  }

  function setBusy(ctx, busy) {
    if (!alive(ctx)) return;

    ctx.busy = busy;

    for (const selector of [
      "#riRefresh",
      "#riSaveInventory",
      "#riDownloadPdf"
    ]) {
      const button = $(ctx, selector);

      if (button) {
        button.disabled = busy;
      }
    }
  }

  async function execute(ctx, action) {
    if (!alive(ctx) || ctx.busy) return;

    setBusy(ctx, true);
    clearError(ctx);

    try {
      return await action();
    } catch (error) {
      showError(ctx, error);
      return null;
    } finally {
      if (alive(ctx)) {
        setBusy(ctx, false);
      }
    }
  }

  // --------------------------------------------------
  // CALENDAR
  // --------------------------------------------------

  async function loadCalendar(ctx) {
    if (!alive(ctx)) return;

    const today =
      ctx.modules.calendar.inventoryToday();

    const monthStart =
      today.slice(0, 7) + "-01";

    const [year, month] = today
      .slice(0, 7)
      .split("-")
      .map(Number);

    const monthEnd = new Date(
      Date.UTC(year, month, 0)
    ).toISOString().slice(0, 10);

    const sessions =
      await ctx.service.getSessions(
        monthStart,
        monthEnd
      );

    if (!alive(ctx)) return;

    const progressEntries = await Promise.all(
      sessions
        .filter(
          session =>
            session.status === "in_progress"
        )
        .map(async session => {
          const progress =
            await ctx.service.getProgress(
              session.id
            );

          return [
            session.count_date,
            progress
          ];
        })
    );

    if (!alive(ctx)) return;

    ctx.calendar.update({
      sessions,
      progressByDate: new Map(
        progressEntries
      )
    });
  }

  function showCalendar(ctx) {
    const calendarScreen = $(
      ctx,
      "#riCalendarScreen"
    );

    const countScreen = $(
      ctx,
      "#riCountScreen"
    );

    if (calendarScreen) {
      calendarScreen.hidden = false;
    }

    if (countScreen) {
      countScreen.hidden = true;
    }
  }

  function showCount(ctx) {
    const calendarScreen = $(
      ctx,
      "#riCalendarScreen"
    );

    const countScreen = $(
      ctx,
      "#riCountScreen"
    );

    if (calendarScreen) {
      calendarScreen.hidden = true;
    }

    if (countScreen) {
      countScreen.hidden = false;
    }
  }

  // --------------------------------------------------
  // SYNC STATUS
  // --------------------------------------------------

  function handleSyncStatus(
    ctx,
    sessionId,
    event
  ) {
    if (
      !alive(ctx) ||
      ctx.currentSessionId !== sessionId
    ) return;

    const messages = {
      local: [
        "Сохранено локально — ожидает синхронизации",
        "saving"
      ],
      syncing: [
        "Синхронизация с сервером...",
        "saving"
      ],
      synced: [
        "Все изменения сохранены на сервере",
        "saved"
      ],
      offline: [
        "Нет интернета — сохранено локально",
        "saving"
      ],
      conflict: [
        "Конфликт версий — требуется проверка",
        "error"
      ],
      blocked: [
        "Инвентаризация закрыта — синхронизация заблокирована",
        "error"
      ],
      error: [
        "Ошибка синхронизации — черновик сохранён",
        "error"
      ],
      invalid: [
        "Проверьте введённое количество",
        "error"
      ]
    };

    const [message, status] =
      messages[event.status] ||
      [String(event.status), ""];

    setSaveIndicator(
      ctx,
      message,
      status
    );
  }

  function cleanupCount(ctx) {
    if (ctx.onlineHandler) {
      window.removeEventListener(
        "online",
        ctx.onlineHandler
      );
    }

    ctx.onlineHandler = null;

    ctx.sync?.stop?.();
    ctx.sync = null;

    ctx.count?.cleanup?.();
    ctx.summary?.cleanup?.();

    ctx.count = null;
    ctx.summary = null;
    ctx.currentSessionId = null;
  }

  async function countUpdated(ctx) {
    if (
      !alive(ctx) ||
      !ctx.currentSessionId
    ) return;

    try {
      await ctx.summary?.refresh();

      if (!alive(ctx)) return;

      const pending = ctx.sync
        ? await ctx.sync.pending()
        : 0;

      if (pending === 0) {
        setSaveIndicator(
          ctx,
          "Подсчёт сохранён на сервере",
          "saved"
        );
      }
    } catch (error) {
      showError(ctx, error);
    }
  }

  // --------------------------------------------------
  // OPEN INVENTORY SESSION
  // --------------------------------------------------

  async function openSession(
    ctx,
    sessionId,
    date
  ) {
    if (!alive(ctx)) return;

    cleanupCount(ctx);

    const session =
      await ctx.service.getSession(sessionId);

    if (!alive(ctx)) return;

    ctx.currentSessionId = sessionId;

    const title = $(
      ctx,
      "#riCountDateTitle"
    );

    if (title) {
      title.textContent =
        "Инвентаризация — " +
        ctx.modules.calendar
          .inventoryFormatDate(date);
    }

    showCount(ctx);

    setSaveIndicator(
      ctx,
      "Загрузка данных...",
      "saving"
    );

    const isReadOnly =
      session.status !== "in_progress";

    // SUMMARY
    const summary =
      ctx.modules.summary.mountInventorySummary({
        container: ctx.container,
        service: ctx.service,
        sessionId,
        signal: ctx.signal,

        beforeFinish: async () => {
          if (ctx.count?.flushPending) {
            await ctx.count.flushPending();
          }

          const pending = ctx.offline
            ? await ctx.offline.countDrafts(
                sessionId
              )
            : 0;

          if (pending > 0) {
            notify(
              "Есть несохранённые черновики " +
              "Сначала синхронизируйте записи",
              "error"
            );
            return false;
          }

          return true;
        },

        onFinished: async () => {
          if (!alive(ctx)) return;

          ctx.sync?.stop?.();

          await ctx.count?.refresh();
          await loadCalendar(ctx);

          setSaveIndicator(
            ctx,
            "Инвентаризация завершена",
            "saved"
          );
        },

        onError: error => {
          showError(ctx, error);
        }
      });

    ctx.summary = summary;

    // AUTO-SAVE ENGINE
    ctx.sync = null;

    if (
      !isReadOnly &&
      ctx.offline &&
      ctx.userId
    ) {
      ctx.sync =
        ctx.modules.sync.createInventorySync({
          offlineStore: ctx.offline,
          service: ctx.service,
          sessionId,

          onStatus: event => {
            handleSyncStatus(
              ctx,
              sessionId,
              event
            );
          }
        });
    }

    // COUNT VIEW
    const count =
      ctx.modules.count.mountInventoryCountView({
        container: ctx.container,
        service: ctx.service,
        sessionId,
        signal: ctx.signal,
        db: ctx.db,

        userId: ctx.userId,
        sync: ctx.sync,
        offlineStore: ctx.offline,

        onDraftStatus: event => {
          if (!alive(ctx)) return;

          if (event.status === "invalid") {
            setSaveIndicator(
              ctx,
              "Проверьте введённое количество",
              "error"
            );
          }

          if (event.status === "error") {
            setSaveIndicator(
              ctx,
              "Ошибка локального сохранения",
              "error"
            );
          }
        },

        onProgressChange: async () => {
          await countUpdated(ctx);
        }
      });

    ctx.count = count;

    await Promise.all([
      summary.ready,
      count.ready
    ]);

    if (!alive(ctx)) return;

    const saveButton = $(
      ctx,
      "#riSaveInventory"
    );

    if (saveButton) {
      saveButton.hidden = isReadOnly;
    }

    if (isReadOnly) {
      setSaveIndicator(
        ctx,
        "Просмотр закрытой инвентаризации",
        "saved"
      );
    } else if (!ctx.sync) {
      setSaveIndicator(
        ctx,
        "Автосохранение недоступно",
        "error"
      );
    } else {
      const pending =
        await ctx.sync.pending();

      if (!alive(ctx)) return;

      if (pending > 0) {
        setSaveIndicator(
          ctx,
          "Есть локальные записи для синхронизации",
          "saving"
        );
      } else {
        setSaveIndicator(
          ctx,
          "Автосохранение включено",
          "saved"
        );
      }
    }

    // RECONNECT
    if (ctx.sync) {
      ctx.onlineHandler = () => {
        if (
          alive(ctx) &&
          ctx.currentSessionId === sessionId
        ) {
          void ctx.count
            ?.flushPending?.()
            .catch(error => {
              console.error(
                "[Inventory] Reconnect sync:",
                error
              );

              setSaveIndicator(
                ctx,
                "Ошибка повторной синхронизации",
                "error"
              );
            });
        }
      };

      window.addEventListener(
        "online",
        ctx.onlineHandler
      );
    }

    // RESTORE LOCAL DRAFTS
    if (ctx.offline) {
      try {
        const drafts =
          await ctx.offline.listDrafts(
            sessionId
          );

        if (!alive(ctx)) return;

        if (drafts.length > 0) {
          notify(
            `Локальных черновиков: ${drafts.length}`,
            "info"
          );
        }
      } catch (error) {
        console.warn(
          "[Inventory] Offline drafts:",
          error
        );
      }
    }
  }

  // --------------------------------------------------
  // START INVENTORY
  // --------------------------------------------------

  async function handleStart(
    ctx,
    selection
  ) {
    await execute(ctx, async () => {
      const { date, session } = selection;

      if (!session) {
        const confirmed =
          await window.RestaurantUI.confirm({
            title: "Начать инвентаризацию?",
            message:
              "Дата: " +
              ctx.modules.calendar
                .inventoryFormatDate(date) +
              ". Список товаров будет зафиксирован " +
              "на момент начала инвентаризации.",
            confirmText: "Начать",
            cancelText: "Отмена"
          });

        if (!confirmed) return;
      }

      const result =
        await ctx.service.start(date);

      if (!alive(ctx)) return;

      await openSession(
        ctx,
        result.session_id,
        date
      );

      await loadCalendar(ctx);
    });
  }

  // --------------------------------------------------
  // PIN MODAL
  // --------------------------------------------------

  function askInventoryPin(dateLabel) {
    return new Promise(resolve => {
      let settled = false;

      const content =
        document.createElement("div");

      const body =
        document.createElement("div");

      body.className = "ui-modal-body";

      const description =
        document.createElement("p");

      description.className =
        "ui-modal-message";

      description.textContent =
        "Для перехода на " +
        dateLabel +
        " необходимо ввести PIN-код " +
        "Незавершённые предыдущие дни " +
        "получат статус «Пропущено».";

      const input =
        document.createElement("input");

      input.type = "password";
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.maxLength = 20;
      input.placeholder = "Введите PIN-код";

      input.setAttribute(
        "aria-label",
        "PIN-код"
      );

      Object.assign(input.style, {
        width: "100%",
        height: "44px",
        padding: "0 14px",
        marginTop: "15px",
        border:
          "1px solid var(--border-color, #ddd)",
        borderRadius: "10px",
        font: "inherit"
      });

      body.append(
        description,
        input
      );

      const footer =
        document.createElement("div");

      footer.className =
        "ui-modal-footer";

      const cancel =
        window.RestaurantUI.button(
          "Отмена",
          "secondary"
        );

      const submit =
        window.RestaurantUI.button(
          "Подтвердить",
          "primary"
        );

      footer.append(
        cancel,
        submit
      );

      content.append(
        body,
        footer
      );

      function settle(value) {
        if (settled) return;
        settled = true;
        resolve(value);
      }

      const modal =
        window.RestaurantUI.openModal({
          title:
            "Подтверждение PIN-кода",
          content,
          onClose: () => settle(null)
        });

      cancel.addEventListener(
        "click",
        () => {
          settle(null);
          modal.close();
        }
      );

      function submitPin() {
        const pin =
          input.value.trim();

        if (!pin) {
          input.focus();
          return;
        }

        settle(pin);
        modal.close();
      }

      submit.addEventListener(
        "click",
        submitPin
      );

      input.addEventListener(
        "keydown",
        event => {
          if (event.key === "Enter") {
            event.preventDefault();
            submitPin();
          }
        }
      );
    });
  }

  // --------------------------------------------------
  // UNLOCK INVENTORY WITH PIN
  // --------------------------------------------------

  async function handleUnlock(
    ctx,
    selection
  ) {
    await execute(ctx, async () => {
      const { date } = selection;

      const pin =
        await askInventoryPin(
          ctx.modules.calendar
            .inventoryFormatDate(date)
        );

      if (pin === null) return;

      const result =
        await ctx.service.skipWithPin(
          date,
          pin
        );

      if (!alive(ctx)) return;

      notify(
        result.skipped_days > 0
          ? `Пропущено дней: ${result.skipped_days}`
          : "Дата разблокирована",
        "success"
      );

      await loadCalendar(ctx);

      const confirmed =
        await window.RestaurantUI.confirm({
          title: "Дата разблокирована",
          message:
            "Начать инвентаризацию за " +
            ctx.modules.calendar
              .inventoryFormatDate(date) +
            "?",
          confirmText: "Начать",
          cancelText: "Позже"
        });

      if (!confirmed) return;

      const started =
        await ctx.service.start(date);

      if (!alive(ctx)) return;

      await openSession(
        ctx,
        started.session_id,
        date
      );

      await loadCalendar(ctx);
    });
  }

  // --------------------------------------------------
  // REFRESH
  // --------------------------------------------------

  async function refreshCurrent(ctx) {
    await execute(ctx, async () => {
      if (ctx.currentSessionId) {
        if (ctx.sync) {
          await ctx.count?.flushPending?.();
        }

        await ctx.count?.refresh();
        await ctx.summary?.refresh();

        if (!alive(ctx)) return;

        const pending = ctx.sync
          ? await ctx.sync.pending()
          : 0;

        if (pending === 0) {
          setSaveIndicator(
            ctx,
            "Данные обновлены с сервера",
            "saved"
          );
        } else {
          setSaveIndicator(
            ctx,
            "Есть несинхронизированные записи",
            "saving"
          );
        }
      }

      await loadCalendar(ctx);

      if (alive(ctx)) {
        notify(
          "Данные обновлены",
          "success"
        );
      }
    });
  }

  // --------------------------------------------------
  // PDF
  // --------------------------------------------------

  async function handlePrint(ctx) {
    if (
      !alive(ctx) ||
      !ctx.currentSessionId
    ) return;

    try {
      clearError(ctx);

      await ctx.modules.print.printInventory({
        service: ctx.service,
        sessionId:
          ctx.currentSessionId,
        restaurantName:
          ctx.access.restaurant?.name ||
          "Ресторан"
      });
    } catch (error) {
      showError(ctx, error);
    }
  }

  // --------------------------------------------------
  // EVENTS
  // --------------------------------------------------

  function bindEvents(ctx) {
    const signal = ctx.signal;

    const refreshButton = $(
      ctx,
      "#riRefresh"
    );

    refreshButton?.addEventListener(
      "click",
      () => refreshCurrent(ctx),
      { signal }
    );

    const backButton = $(
      ctx,
      "#riBackToCalendar"
    );

    backButton?.addEventListener(
      "click",
      async () => {
        if (!alive(ctx)) return;

        cleanupCount(ctx);
        showCalendar(ctx);

        try {
          await loadCalendar(ctx);
        } catch (error) {
          showError(ctx, error);
        }
      },
      { signal }
    );

    const saveButton = $(
      ctx,
      "#riSaveInventory"
    );

    if (saveButton) {
      saveButton.textContent =
        "Обновить данные";

      saveButton.addEventListener(
        "click",
        () => refreshCurrent(ctx),
        { signal }
      );
    }

    const printButton = $(
      ctx,
      "#riDownloadPdf"
    );

    printButton?.addEventListener(
      "click",
      () => handlePrint(ctx),
      { signal }
    );
  }

  // --------------------------------------------------
  // INITIALIZATION
  // --------------------------------------------------

  async function init({
    container,
    access,
    db,
    signal
  }) {
    cleanup();

    if (
      !container ||
      !db ||
      !access?.restaurant?.id
    ) {
      throw new Error(
        "Inventory: отсутствует контекст ресторана"
      );
    }

    const ctx = {
      container,
      access,
      db,
      signal,

      restaurantId:
        access.restaurant.id,

      modules: null,
      service: null,
      calendar: null,
      count: null,
      summary: null,

      offline: null,
      sync: null,
      userId: null,
      onlineHandler: null,

      currentSessionId: null,

      busy: false,
      disposed: false
    };

    active = ctx;

    const restaurantElement = $(
      ctx,
      "#riRestaurantName"
    );

    if (restaurantElement) {
      restaurantElement.textContent =
        access.restaurant.name ||
        "Ежедневный подсчёт остатков";
    }

    try {
      ctx.modules = await importModules();

      if (!alive(ctx)) return;

      ctx.service =
        ctx.modules.service
          .createInventoryService(
            db,
            ctx.restaurantId
          );

      // INDEXEDDB
      try {
        const {
          data: authData,
          error: authError
        } = await db.auth.getUser();

        if (authError) {
          throw authError;
        }

        const userId =
          authData?.user?.id;

        if (userId && alive(ctx)) {
          ctx.userId = userId;

          ctx.offline =
            ctx.modules.offline
              .createInventoryOfflineStore({
                restaurantId:
                  ctx.restaurantId,
                userId
              });
        }
      } catch (error) {
        console.warn(
          "[Inventory] Offline unavailable:",
          error
        );
      }

      if (!alive(ctx)) return;

      const today =
        ctx.modules.calendar
          .inventoryToday();

      ctx.calendar =
        ctx.modules.calendar
          .mountInventoryCalendar({
            container,
            sessions: [],
            selectedDate: today,
            signal,

            onSelect: () => {
              clearError(ctx);
            },

            onStart: selection =>
              handleStart(
                ctx,
                selection
              ),

            onUnlock: selection =>
              handleUnlock(
                ctx,
                selection
              )
          });

      bindEvents(ctx);
      showCalendar(ctx);

      await loadCalendar(ctx);
    } catch (error) {
      if (alive(ctx)) {
        showError(ctx, error);
        throw error;
      }
    }
  }

  // --------------------------------------------------
  // CLEANUP
  // --------------------------------------------------

  function cleanup() {
    if (!active) return;

    const ctx = active;
    ctx.disposed = true;

    try {
      if (ctx.onlineHandler) {
        window.removeEventListener(
          "online",
          ctx.onlineHandler
        );
      }

      ctx.onlineHandler = null;

      ctx.sync?.stop?.();
      ctx.count?.cleanup?.();
      ctx.summary?.cleanup?.();
      ctx.calendar?.cleanup?.();

      if (ctx.offline) {
        Promise.resolve(
          ctx.offline.close()
        ).catch(error => {
          console.warn(
            "[Inventory] Offline close:",
            error
          );
        });
      }
    } catch (error) {
      console.error(
        "[Inventory] Cleanup:",
        error
      );
    }

    active = null;
  }

  // --------------------------------------------------
  // PAGE REGISTRATION
  // --------------------------------------------------

  window.RestaurantPageLoader.register(
    "inventory",
    {
      init,
      cleanup
    }
  );
})();
