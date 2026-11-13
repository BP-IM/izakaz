
/* ==========================================================
   IZAKAZ v0.3.0 — ADMIN REQUESTS
   Version 7.6.8.6

   - Requests list / filters / pagination
   - Request details and history
   - Product add / product change
   - Status transitions
   - Test requests
   - Details / Discussion tabs
   - Request chat integration
   - Unread message counters
   - Realtime unread updates
   ========================================================== */

(function () {
  "use strict";

  let current = null;

  const SCRIPT_URL = document.currentScript?.src;
  const PAGE_SIZE = 50;
  const TIMEZONE = "Asia/Almaty";

  const CATEGORIES = {
    product_add: "Товары",
    product_change: "Изменение товара",
    other: "Прочее"
  };

  const STATUSES = {
    new: ["Новая", "info"],
    in_review: ["На рассмотрении", "warning"],
    approved: ["Одобрена", "success"],
    completed: ["Выполнена", "success"],
    rejected: ["Отклонена", "danger"],
    cancelled: ["Отменена", "inactive"]
  };

  const EVENTS = {
    created: "Заявка создана",
    review_started: "Принята на рассмотрение",
    approved: "Одобрена",
    completed: "Выполнена",
    rejected: "Отклонена",
    cancelled: "Отменена",
    comment_added: "Добавлен комментарий",
    payload_updated: "Данные товара изменены"
  };

  const FIELDS = {
    product_id: "Товар",
    product_name: "Наименование товара",
    category_id: "Категория",
    operation: "Операция",
    unit: "Единица измерения",
    units_per_case: "Количество в кейсе",
    units_per_sleeve: "Количество в сливсе",
    name: "Наименование",
    iiko_code: "Код iiko",
    supplier: "Поставщик",
    delivery_day: "День поставки",
    order_day: "День заказа",
    field: "Изменяемое поле",
    old_value: "Текущее значение",
    new_value: "Предлагаемое значение",
    schedule_id: "График",
    test_only: "Тестовая заявка"
  };

  const DAYS = [
    "",
    "Понедельник",
    "Вторник",
    "Среда",
    "Четверг",
    "Пятница",
    "Суббота",
    "Воскресенье"
  ];

  // ========================================================
  // LAZY MODULES
  // ========================================================

  const modules = new Map();

  function loadModule(filename) {
    if (!SCRIPT_URL) {
      return Promise.reject(
        new Error("Не удалось определить путь requests.js")
      );
    }

    if (!modules.has(filename)) {
      const url = new URL(
        "modules/" + filename,
        SCRIPT_URL
      ).href;

      const promise = import(url).catch(error => {
        modules.delete(filename);
        throw error;
      });

      modules.set(filename, promise);
    }

    return modules.get(filename);
  }

  const loadProductEditor = () =>
    loadModule("requests-products.js");

  const loadProductChangeModule = () =>
    loadModule("requests-product-changes.js");

  const loadRequestChatModule = () =>
    loadModule("requests-chat.js");

  // ========================================================
  // INIT
  // ========================================================

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector("#" + id);

    const state = {
      active: true,
      busy: false,
      loading: false,

      rows: [],
      offset: 0,
      hasMore: false,

      requestVersion: 0,
      modalVersion: 0,

      restaurants: new Map(),
      profiles: new Map(),

      unreadCounts: new Map(),
      unreadVersion: 0,
      unreadTimer: null,
      unreadChannel: null,

      chatCleanup: null,

      events: new AbortController(),
      db
    };

    current = state;

    const list = $("rqList");
    const errorBox = $("rqError");

    const alive = () =>
      state.active && !signal?.aborted;

    // ======================================================
    // UTILITIES
    // ======================================================

    function el(tag, className = "", text = null) {
      const node = document.createElement(tag);

      if (className) {
        node.className = className;
      }

      if (text !== null) {
        node.textContent = String(text);
      }

      return node;
    }

    function errorText(error) {
      return error?.message || "Неизвестная ошибка";
    }

    function showError(message = "") {
      errorBox.textContent = message;
      errorBox.hidden = !message;
    }

    function formatDate(value) {
      if (!value) return "—";

      return new Intl.DateTimeFormat("ru-RU", {
        timeZone: TIMEZONE,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date(value));
    }

    function restaurantName(id) {
      return state.restaurants.get(id) ||
        `Ресторан ${String(id || "").slice(0, 8)}`;
    }

    function personName(id) {
      if (!id) return "Система";

      return state.profiles.get(id) ||
        `Пользователь ${String(id).slice(0, 8)}`;
    }

    function statusNode(status) {
      const config = STATUSES[status] ||
        [status, "neutral"];

      return ui.status(config[0], config[1]);
    }

    function button(label, variant = "secondary") {
      const node = ui.button(label, variant);
      node.classList.add("btn-sm");
      return node;
    }

    function makeField(label, control) {
      const wrapper = el("label", "ui-field");

      wrapper.append(
        el("span", "", label),
        control
      );

      return wrapper;
    }

    function detailItem(label, value) {
      const item = el("div", "rq-detail-item");

      item.append(
        el("span", "", label),
        el("strong", "", value)
      );

      return item;
    }

    function section(title, content) {
      const node = el("section", "rq-detail-section");

      node.append(
        el("h3", "", title),
        content
      );

      return node;
    }

    function formatValue(key, input) {
      if (input === null || input === undefined) {
        return "—";
      }

      if (key === "test_only") {
        return input ? "Да" : "Нет";
      }

      if (key === "supplier") {
        return String(input).toUpperCase();
      }

      if (
        key === "delivery_day" ||
        key === "order_day"
      ) {
        return DAYS[Number(input)] || String(input);
      }

      if (typeof input === "boolean") {
        return input ? "Да" : "Нет";
      }

      if (typeof input === "object") {
        return JSON.stringify(input);
      }

      return String(input);
    }

    // ======================================================
    // MODAL MANAGEMENT
    // ======================================================

    function clearChat() {
      state.chatCleanup?.();
      state.chatCleanup = null;
    }

    function invalidateModal() {
      state.modalVersion++;
      clearChat();
    }

    function openSharedModal({
      title,
      subtitle = "",
      wide = false,
      build
    }) {
      invalidateModal();

      const shell = el("div", "rq-modal-shell");
      const body = el("div", "ui-modal-body");
      const footer = el("div", "ui-modal-footer");

      shell.append(body, footer);

      build(body, footer);

      ui.openModal({
        title,
        subtitle,
        wide,
        content: shell
      });

      return { shell, body, footer };
    }

    function closeModal() {
      invalidateModal();
      ui.closeModal();
      scheduleUnreadRefresh(0);
    }

    // ======================================================
    // UNREAD COUNTERS
    // ======================================================

    async function loadUnreadCounts() {
      if (!alive()) return;

      const version = ++state.unreadVersion;

      const ids = [
        ...new Set(state.rows.map(row => row.id))
      ];

      if (!ids.length) {
        state.unreadCounts.clear();
        render();
        return;
      }

      try {
        const chunks = [];

        // RPC limit: 200 IDs.
        for (let i = 0; i < ids.length; i += 200) {
          chunks.push(ids.slice(i, i + 200));
        }

        const results = await Promise.all(
          chunks.map(async chunk => {
            const { data, error } = await db.rpc(
              "get_requests_unread_counts",
              { p_request_ids: chunk }
            );

            if (error) throw error;

            return data || [];
          })
        );

        if (
          !alive() ||
          version !== state.unreadVersion
        ) {
          return;
        }

        const counts = new Map();

        for (const rows of results) {
          for (const row of rows) {
            counts.set(
              row.request_id,
              Number(row.unread_count) || 0
            );
          }
        }

        state.unreadCounts = counts;
        render();

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Unread messages:",
          error
        );
      }
    }

    function scheduleUnreadRefresh(delay = 300) {
      if (!alive()) return;

      if (state.unreadTimer !== null) {
        clearTimeout(state.unreadTimer);
      }

      state.unreadTimer = setTimeout(() => {
        state.unreadTimer = null;

        loadUnreadCounts().catch(error => {
          console.error(
            "Unread refresh:",
            error
          );
        });
      }, delay);
    }

    function subscribeUnreadRealtime() {
      if (!alive() || state.unreadChannel) {
        return;
      }

      const channel = db.channel(
        "izakaz-admin-unread-" +
        crypto.randomUUID()
      );

      channel.on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_messages"
        },
        payload => {
          if (!alive()) return;

          const requestId = payload.new?.request_id;

          if (!requestId) return;

          const visible = state.rows.some(
            row => row.id === requestId
          );

          if (visible) {
            scheduleUnreadRefresh(350);
          }
        }
      );

      channel.subscribe(status => {
        if (!alive()) return;

        if (status === "SUBSCRIBED") {
          scheduleUnreadRefresh(0);
        }

        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT"
        ) {
          console.warn(
            "Unread Realtime:",
            status
          );
        }
      });

      state.unreadChannel = channel;
    }

    // ======================================================
    // SEARCH
    // ======================================================

    function searchMatches(request) {
      const query = $("rqSearch").value
        .trim()
        .toLowerCase();

      if (!query) return true;

      const source = [
        request.id,
        request.title,
        request.description || "",
        CATEGORIES[request.category] || "",
        restaurantName(request.restaurant_id),
        personName(request.created_by)
      ].join(" ").toLowerCase();

      return source.includes(query);
    }

    // ======================================================
    // RENDER REQUEST CARDS
    // ======================================================

    function render() {
      if (!alive()) return;

      list.replaceChildren();

      
      const matching = state.rows
        .filter(searchMatches)
        .sort((a, b) => {
          const unreadA = state.unreadCounts.get(a.id) || 0;
          const unreadB = state.unreadCounts.get(b.id) || 0;

          // Непрочитанные заявки — наверх.
          if (Boolean(unreadA) !== Boolean(unreadB)) {
            return unreadB > 0 ? 1 : -1;
          }

          // Остальные — по дате создания.
          const dateA = new Date(a.created_at).getTime() || 0;
          const dateB = new Date(b.created_at).getTime() || 0;

          return dateB - dateA;
      });


      const totalUnread = state.rows.reduce(
        (sum, request) =>
          sum +
          (state.unreadCounts.get(request.id) || 0),
        0
      );

      $("rqInfo").textContent =
        `Показано ${matching.length} из ` +
        `${state.rows.length} загруженных заявок` +
        (totalUnread > 0
          ? ` · Непрочитанных сообщений: ${totalUnread}`
          : "");

      $("rqEmpty").hidden = matching.length > 0;
      $("rqLoadMore").hidden = !state.hasMore;
      $("rqLoadMore").disabled = state.loading;
      $("rqRefresh").disabled = state.loading;

      for (const request of matching) {
        const card = el("article", "rq-card");
        const main = el("div", "rq-card-main");
        const top = el("div", "rq-card-top");

        top.append(
          el(
            "span",
            "rq-card-id",
            "#" + request.id.slice(0, 8)
          ),
          el(
            "span",
            "rq-category",
            CATEGORIES[request.category] ||
              request.category
          ),
          statusNode(request.status)
        );

        if (request.payload?.test_only === true) {
          top.append(
            ui.status("Тест", "warning")
          );
        }

        const unread =
          state.unreadCounts.get(request.id) || 0;

        if (unread > 0) {
          const badge = el(
            "span",
            "rq-unread-badge",
            unread + " новых"
          );

          badge.title =
            `Непрочитанных сообщений: ${unread}`;

          top.append(badge);
        }

        const info = el("div", "rq-card-info");

        info.append(
          el(
            "span",
            "",
            restaurantName(request.restaurant_id)
          ),
          el(
            "span",
            "",
            personName(request.created_by)
          ),
          el(
            "span",
            "",
            formatDate(request.created_at)
          )
        );

        main.append(
          top,
          el("h3", "", request.title),
          info
        );

        if (request.description) {
          const description =
            request.description.length > 180
              ? request.description.slice(0, 180) + "..."
              : request.description;

          main.append(
            el(
              "p",
              "rq-card-description",
              description
            )
          );
        }

        const actions = el("div", "rq-card-actions");

        const open = button("Подробнее", "outline");

        open.addEventListener(
          "click",
          () => openRequest(request.id),
          { signal: state.events.signal }
        );

        actions.append(open);

        card.append(main, actions);
        list.append(card);
      }
    }

    // ======================================================
    // DATABASE
    // ======================================================

    function buildQuery(start) {
      let query = db
        .from("requests")
        .select(
          "id,restaurant_id,created_by,category," +
          "title,description,payload,status," +
          "reviewed_by,reviewed_at,resolution_note," +
          "created_at,updated_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, start + PAGE_SIZE);

      const restaurant = $("rqRestaurant").value;
      const category = $("rqCategory").value;
      const status = $("rqStatus").value;

      if (restaurant !== "all") {
        query = query.eq("restaurant_id", restaurant);
      }

      if (category !== "all") {
        query = query.eq("category", category);
      }

      if (status !== "all") {
        query = query.eq("status", status);
      }

      return query.abortSignal(signal);
    }

    async function loadPage(reset = false) {
      if (!alive()) return;

      const version = ++state.requestVersion;
      const start = reset ? 0 : state.offset;

      state.loading = true;

      showError("");
      render();

      try {
        const { data, error } =
          await buildQuery(start);

        if (error) throw error;

        if (
          !alive() ||
          version !== state.requestVersion
        ) {
          return;
        }

        const received = data || [];
        const rows = received.slice(0, PAGE_SIZE);

        state.rows = reset
          ? rows
          : [...state.rows, ...rows];

        state.offset = start + rows.length;
        state.hasMore = received.length > PAGE_SIZE;

      } catch (error) {
        if (
          !alive() ||
          version !== state.requestVersion
        ) {
          return;
        }

        console.error(
          "Requests loading:",
          error
        );

        showError(
          "Не удалось загрузить заявки: " +
          errorText(error)
        );

      } finally {
        if (version === state.requestVersion) {
          state.loading = false;
          render();
          scheduleUnreadRefresh(0);
        }
      }
    }

    async function loadStats() {
      const results = await Promise.all([
        db.from("requests")
          .select("id", {
            head: true,
            count: "exact"
          })
          .abortSignal(signal),

        db.from("requests")
          .select("id", {
            head: true,
            count: "exact"
          })
          .eq("status", "new")
          .abortSignal(signal),

        db.from("requests")
          .select("id", {
            head: true,
            count: "exact"
          })
          .eq("status", "in_review")
          .abortSignal(signal)
      ]);

      if (!alive()) return;

      $("rqStatAll").textContent =
        results[0].error
          ? "—"
          : results[0].count ?? 0;

      $("rqStatNew").textContent =
        results[1].error
          ? "—"
          : results[1].count ?? 0;

      $("rqStatReview").textContent =
        results[2].error
          ? "—"
          : results[2].count ?? 0;
    }

    async function loadMetadata() {
      const [restaurants, profiles] =
        await Promise.all([
          db.from("restaurants")
            .select("id,name,is_active")
            .order("name")
            .abortSignal(signal),

          db.from("profiles")
            .select("id,full_name")
            .abortSignal(signal)
        ]);

      if (restaurants.error) {
        throw restaurants.error;
      }

      if (profiles.error) {
        console.warn(
          "Requests profiles:",
          profiles.error
        );
      }

      if (!alive()) return;

      const select = $("rqRestaurant");

      select.replaceChildren(
        new Option("Все рестораны", "all")
      );

      for (const restaurant of restaurants.data || []) {
        state.restaurants.set(
          restaurant.id,
          restaurant.name
        );

        select.append(
          new Option(
            restaurant.name +
              (restaurant.is_active
                ? ""
                : " (неактивен)"),
            restaurant.id
          )
        );
      }

      for (const profile of profiles.data || []) {
        state.profiles.set(
          profile.id,
          profile.full_name ||
            `Пользователь ${profile.id.slice(0, 8)}`
        );
      }
    }

    // ======================================================
    // REQUEST DETAILS
    // ======================================================

    function buildDetails(
      request,
      events,
      body,
      footer
    ) {
      const root = el("div", "rq-detail");
      const grid = el("div", "rq-detail-grid");

      grid.append(
        detailItem(
          "Ресторан",
          restaurantName(request.restaurant_id)
        ),
        detailItem(
          "Категория",
          CATEGORIES[request.category] ||
            request.category
        ),
        detailItem(
          "Автор",
          personName(request.created_by)
        ),
        detailItem(
          "Дата создания",
          formatDate(request.created_at)
        ),
        detailItem(
          "Статус",
          STATUSES[request.status]?.[0] ||
            request.status
        ),
        detailItem(
          "ID заявки",
          request.id
        )
      );

      root.append(grid);

      if (request.payload?.test_only === true) {
        root.append(
          el(
            "div",
            "rq-test-note",
            "Тестовая заявка. Данные товаров " +
            "и графики поставок не изменяются."
          )
        );
      }

      root.append(
        section(
          "Описание",
          el(
            "div",
            "rq-description",
            request.description ||
              "Описание не указано."
          )
        )
      );

      const payload = el("div", "rq-payload");
      const entries = Object.entries(
        request.payload || {}
      );

      if (!entries.length) {
        payload.append(
          el(
            "div",
            "rq-payload-row",
            "Нет дополнительных данных."
          )
        );
      }

      for (const [key, value] of entries) {
        const row = el("div", "rq-payload-row");

        row.append(
          el("span", "", FIELDS[key] || key),
          el(
            "strong",
            "",
            formatValue(key, value)
          )
        );

        payload.append(row);
      }

      root.append(
        section("Данные заявки", payload)
      );

      if (request.resolution_note) {
        root.append(
          section(
            "Решение администратора",
            el(
              "div",
              "rq-description",
              request.resolution_note
            )
          )
        );
      }

      const timeline = el("div", "rq-timeline");

      if (!events.length) {
        timeline.append(
          el(
            "p",
            "",
            "История пока отсутствует."
          )
        );
      }

      for (const event of events) {
        const item = el("div", "rq-event");

        item.append(
          el(
            "strong",
            "",
            EVENTS[event.event_type] ||
              event.event_type
          )
        );

        if (event.comment) {
          item.append(
            el("p", "", event.comment)
          );
        }

        item.append(
          el(
            "small",
            "",
            formatDate(event.created_at) +
              " · " +
              personName(event.actor_id)
          )
        );

        timeline.append(item);
      }

      root.append(
        section("История заявки", timeline)
      );

      body.append(root);

      // ====================================================
      // FOOTER ACTIONS
      // ====================================================

      const close = button("Закрыть");

      close.addEventListener(
        "click",
        closeModal
      );

      footer.append(close);

      // ====================================================
      // PRODUCT ADD
      // ====================================================

      if (
        request.category === "product_add" &&
        ["new", "in_review"].includes(request.status) &&
        request.payload?.test_only !== true &&
        request.payload?.operation === "create_product"
      ) {
        const edit = button(
          "Изменить данные",
          "outline"
        );

        edit.addEventListener("click", async () => {
          if (!alive() || state.busy) return;

          edit.disabled = true;

          try {
            const module = await loadProductEditor();

            if (!alive()) return;

            invalidateModal();

            await module.openProductEditor({
              request,
              db,
              ui,
              alive,

              onCancel: () => openRequest(request.id),

              onSaved: async () => {
                if (!alive()) return;

                await Promise.all([
                  loadPage(true),
                  loadStats()
                ]);

                if (alive()) {
                  await openRequest(request.id);
                }
              }
            });

          } catch (error) {
            if (alive()) {
              ui.toast(
                "Не удалось открыть редактор: " +
                errorText(error)
              );
            }

          } finally {
            if (edit.isConnected) {
              edit.disabled = false;
            }
          }
        });

        footer.append(edit);

        const approve = button(
          "Одобрить",
          "primary"
        );

        approve.addEventListener("click", async () => {
          if (!alive() || state.busy) return;

          approve.disabled = true;

          try {
            const module = await loadProductEditor();

            if (!alive()) return;

            state.busy = true;
            invalidateModal();

            await module.approveProductRequest({
              request,
              db,
              ui,
              alive,

              onRefresh: async () => {
                if (!alive()) return;

                await Promise.all([
                  loadPage(true),
                  loadStats()
                ]);
              },

              onReturn: async () => {
                if (alive()) {
                  await openRequest(request.id);
                }
              }
            });

          } catch (error) {
            if (alive()) {
              ui.toast(
                "Не удалось одобрить товар: " +
                errorText(error)
              );

              await openRequest(request.id);
            }

          } finally {
            state.busy = false;

            if (approve.isConnected) {
              approve.disabled = false;
            }
          }
        });

        footer.append(approve);
      }

      // ====================================================
      // PRODUCT CHANGE
      // ====================================================

      if (
        request.category === "product_change" &&
        ["new", "in_review"].includes(request.status) &&
        request.payload?.test_only !== true &&
        request.payload?.operation === "update_product"
      ) {
        const edit = button(
          "Изменить данные",
          "outline"
        );

        edit.addEventListener("click", async () => {
          if (!alive() || state.busy) return;

          edit.disabled = true;

          try {
            const module =
              await loadProductChangeModule();

            if (!alive()) return;

            invalidateModal();

            await module.openProductChangeEditor({
              request,
              db,
              ui,
              alive,

              onCancel: () => openRequest(request.id),

              onSaved: async () => {
                if (!alive()) return;

                await Promise.all([
                  loadPage(true),
                  loadStats()
                ]);

                if (alive()) {
                  await openRequest(request.id);
                }
              }
            });

          } catch (error) {
            if (alive()) {
              ui.toast(
                "Не удалось открыть редактор: " +
                errorText(error)
              );
            }

          } finally {
            if (edit.isConnected) {
              edit.disabled = false;
            }
          }
        });

        footer.append(edit);

        const approve = button(
          "Одобрить",
          "primary"
        );

        approve.addEventListener("click", async () => {
          if (!alive() || state.busy) return;

          approve.disabled = true;

          try {
            const module =
              await loadProductChangeModule();

            if (!alive()) return;

            state.busy = true;
            invalidateModal();

            await module.approveProductChangeRequest({
              request,
              db,
              ui,
              alive,

              onRefresh: async () => {
                if (!alive()) return;

                await Promise.all([
                  loadPage(true),
                  loadStats()
                ]);
              },

              onReturn: async () => {
                if (alive()) {
                  await openRequest(request.id);
                }
              }
            });

          } catch (error) {
            if (alive()) {
              ui.toast(
                "Не удалось изменить товар: " +
                errorText(error)
              );

              await openRequest(request.id);
            }

          } finally {
            state.busy = false;

            if (approve.isConnected) {
              approve.disabled = false;
            }
          }
        });

        footer.append(approve);
      }

      // ====================================================
      // STATUS ACTIONS
      // ====================================================

      if (request.status === "new") {
        const review = button(
          "На рассмотрении",
          "primary"
        );

        review.addEventListener("click", () => {
          runTransition(
            request,
            "start_review",
            null
          );
        });

        footer.append(review);
      }

      if (
        ["new", "in_review"].includes(request.status)
      ) {
        const reject = button(
          "Отклонить",
          "danger"
        );

        reject.addEventListener("click", () => {
          openDecision(request, "reject");
        });

        footer.append(reject);
      }

      if (
        request.category === "other" &&
        request.status === "in_review"
      ) {
        const complete = button(
          "Завершить",
          "primary"
        );

        complete.addEventListener("click", () => {
          openDecision(
            request,
            "complete_other"
          );
        });

        footer.append(complete);
      }
    }

    // ======================================================
    // OPEN REQUEST — TWO TABS
    // ======================================================

    async function openRequest(id) {
      if (!alive()) return;

      invalidateModal();
      const version = state.modalVersion;

      try {
        const [requestResult, eventsResult] =
          await Promise.all([
            db.from("requests")
              .select("*")
              .eq("id", id)
              .single()
              .abortSignal(signal),

            db.from("request_events")
              .select("*")
              .eq("request_id", id)
              .order("created_at", {
                ascending: true
              })
              .abortSignal(signal)
          ]);

        if (requestResult.error) {
          throw requestResult.error;
        }

        if (eventsResult.error) {
          throw eventsResult.error;
        }

        if (
          !alive() ||
          version !== state.modalVersion
        ) {
          return;
        }

        const request = requestResult.data;

        openSharedModal({
          title: request.title,
          subtitle:
            "Заявка #" + id.slice(0, 8),
          wide: true,

          build(body, footer) {
            const tabs = el("div", "rq-tabs");

            const detailsTab = el(
              "button",
              "rq-tab rq-tab-active",
              "Детали заявки"
            );

            const chatTab = el(
              "button",
              "rq-tab",
              "Обсуждение"
            );

            detailsTab.type = "button";
            chatTab.type = "button";

            const detailsPane = el(
              "div",
              "rq-tab-pane"
            );

            const chatPane = el(
              "div",
              "rq-tab-pane rq-chat-pane"
            );

            chatPane.hidden = true;

            tabs.append(
              detailsTab,
              chatTab
            );

            body.append(
              tabs,
              detailsPane,
              chatPane
            );

            buildDetails(
              request,
              eventsResult.data || [],
              detailsPane,
              footer
            );

            let chatInitialized = false;

            function selectDetails() {
              detailsTab.classList.add(
                "rq-tab-active"
              );

              chatTab.classList.remove(
                "rq-tab-active"
              );

              detailsPane.hidden = false;
              chatPane.hidden = true;
              footer.hidden = false;

              scheduleUnreadRefresh(0);
            }

            async function selectChat() {
              if (!alive()) return;

              chatTab.classList.add(
                "rq-tab-active"
              );

              detailsTab.classList.remove(
                "rq-tab-active"
              );

              detailsPane.hidden = true;
              chatPane.hidden = false;
              footer.hidden = true;

              if (chatInitialized) {
                return;
              }

              chatInitialized = true;

              chatPane.replaceChildren(
                el(
                  "p",
                  "rq-chat-empty",
                  "Загрузка чата..."
                )
              );

              const chatVersion = state.modalVersion;

              try {
                const module =
                  await loadRequestChatModule();

                if (
                  !alive() ||
                  chatVersion !== state.modalVersion ||
                  !chatPane.isConnected
                ) {
                  return;
                }

                const cleanup =
                  await module.mountRequestChat({
                    request,
                    db,
                    ui,
                    container: chatPane,
                    alive,
                    personName
                  });

                if (
                  !alive() ||
                  chatVersion !== state.modalVersion ||
                  !chatPane.isConnected
                ) {
                  cleanup?.();
                  return;
                }

                state.chatCleanup = cleanup;

                // Chat marks messages as read.
                state.unreadCounts.set(request.id, 0);
                render();

                // Recalculate using actual server state.
                scheduleUnreadRefresh(500);

              } catch (error) {
                if (
                  !alive() ||
                  chatVersion !== state.modalVersion ||
                  !chatPane.isConnected
                ) {
                  return;
                }

                console.error(
                  "Request chat:",
                  error
                );

                chatPane.replaceChildren(
                  el(
                    "div",
                    "rq-modal-feedback",
                    "Не удалось загрузить чат: " +
                    errorText(error)
                  )
                );

                chatInitialized = false;
              }
            }

            detailsTab.addEventListener(
              "click",
              selectDetails
            );

            chatTab.addEventListener(
              "click",
              selectChat
            );
          }
        });

      } catch (error) {
        if (
          !alive() ||
          version !== state.modalVersion
        ) {
          return;
        }

        console.error(
          "Open request:",
          error
        );

        ui.toast(
          "Ошибка открытия заявки: " +
          errorText(error)
        );
      }
    }

    // ======================================================
    // STATUS TRANSITIONS
    // ======================================================

    async function runTransition(
      request,
      action,
      comment,
      skipConfirm = false
    ) {
      if (!alive() || state.busy) {
        return false;
      }

      if (!skipConfirm) {
        const confirmed = await ui.confirm({
          title: "Подтвердить действие",
          message:
            action === "start_review"
              ? "Взять заявку на рассмотрение?"
              : "Сохранить решение по заявке?",
          confirmText: "Подтвердить",
          danger: action === "reject"
        });

        if (!confirmed || !alive()) {
          if (alive()) {
            await openRequest(request.id);
          }

          return false;
        }
      }

      if (!alive()) return false;

      state.busy = true;

      try {
        const { error } = await db.rpc(
          "transition_request",
          {
            p_request_id: request.id,
            p_action: action,
            p_comment: comment
          }
        );

        if (error) throw error;
        if (!alive()) return false;

        closeModal();
        ui.toast("Статус заявки обновлён.");

        await Promise.all([
          loadPage(true),
          loadStats()
        ]);

        if (alive()) {
          await openRequest(request.id);
        }

        return true;

      } catch (error) {
        if (!alive()) return false;

        console.error(
          "Request transition:",
          error
        );

        ui.toast(
          "Не удалось выполнить действие: " +
          errorText(error)
        );

        await openRequest(request.id);
        return false;

      } finally {
        state.busy = false;
      }
    }

    // ======================================================
    // DECISION MODAL
    // ======================================================

    function openDecision(request, action) {
      const isReject = action === "reject";

      openSharedModal({
        title: isReject
          ? "Отклонение заявки"
          : "Завершение заявки",

        subtitle: request.title,

        build(body, footer) {
          const form = el("form", "rq-modal-form");

          const input = el(
            "textarea",
            "ui-textarea"
          );

          input.rows = 4;
          input.maxLength = 2000;
          input.required = true;

          input.placeholder = isReject
            ? "Укажите причину отклонения"
            : "Опишите выполненную работу";

          const feedback = el(
            "p",
            "rq-modal-feedback"
          );

          form.append(
            makeField(
              isReject
                ? "Причина отклонения"
                : "Результат выполнения",
              input
            ),
            feedback
          );

          body.append(form);

          const cancel = button(
            "Отмена",
            "secondary"
          );

          cancel.addEventListener(
            "click",
            () => openRequest(request.id)
          );

          const submit = button(
            isReject
              ? "Отклонить заявку"
              : "Завершить заявку",
            isReject ? "danger" : "primary"
          );

          submit.type = "submit";

          footer.append(cancel, submit);

          form.addEventListener(
            "submit",
            async event => {
              event.preventDefault();

              const comment = input.value.trim();

              if (!comment) {
                feedback.textContent =
                  "Комментарий обязателен.";
                return;
              }

              submit.disabled = true;

              const success = await runTransition(
                request,
                action,
                comment,
                true
              );

              if (!success && form.isConnected) {
                submit.disabled = false;
              }
            }
          );

          submit.addEventListener(
            "click",
            event => {
              event.preventDefault();
              form.requestSubmit();
            }
          );
        }
      });
    }

    // ======================================================
    // CREATE TEST REQUEST
    // ======================================================

    function createTestRequest() {
      openSharedModal({
        title: "Тестовая заявка",
        subtitle:
          "Проверка системы без изменения товаров",

        build(body, footer) {
          const form = el("form", "rq-modal-form");

          const note = el(
            "div",
            "rq-test-note",
            "Будет создана запись в Supabase " +
            "с признаком test_only. Товары и " +
            "графики не изменятся. " +
            "Тестовая запись останется в истории."
          );

          const restaurant = el(
            "select",
            "ui-select"
          );

          const category = el(
            "select",
            "ui-select"
          );

          const title = el(
            "input",
            "ui-input"
          );

          const description = el(
            "textarea",
            "ui-textarea"
          );

          restaurant.required = true;
          title.required = true;
          title.maxLength = 180;

          for (const [id, name] of state.restaurants) {
            restaurant.append(
              new Option(name, id)
            );
          }

          for (const [code, label] of
            Object.entries(CATEGORIES)) {
            category.append(
              new Option(label, code)
            );
          }

          title.value =
            "[TEST] Проверка системы заявок";

          description.value =
            "Тестовая заявка для проверки Admin Panel.";

          description.rows = 3;

          const feedback = el(
            "p",
            "rq-modal-feedback"
          );

          form.append(
            note,
            makeField("Ресторан", restaurant),
            makeField("Категория", category),
            makeField("Название", title),
            makeField("Описание", description),
            feedback
          );

          body.append(form);

          const cancel = button(
            "Отмена",
            "secondary"
          );

          cancel.addEventListener(
            "click",
            closeModal
          );

          const submit = button(
            "Создать заявку",
            "primary"
          );

          submit.type = "submit";

          footer.append(cancel, submit);

          form.addEventListener(
            "submit",
            async event => {
              event.preventDefault();

              if (state.busy || !alive()) return;

              const cleanTitle = title.value.trim();

              if (!restaurant.value) {
                feedback.textContent =
                  "Выберите ресторан.";
                return;
              }

              if (cleanTitle.length < 3) {
                feedback.textContent =
                  "Название должно содержать минимум 3 символа.";
                return;
              }

              state.busy = true;
              submit.disabled = true;
              feedback.textContent = "";

              try {
                const {
                  data: userData,
                  error: userError
                } = await db.auth.getUser();

                if (userError) throw userError;

                if (!userData?.user?.id) {
                  throw new Error(
                    "Сессия не найдена."
                  );
                }

                const { error } = await db
                  .from("requests")
                  .insert({
                    restaurant_id: restaurant.value,
                    created_by: userData.user.id,
                    category: category.value,
                    title: cleanTitle,
                    description:
                      description.value.trim(),
                    payload: {
                      test_only: true
                    }
                  });

                if (error) throw error;
                if (!alive()) return;

                closeModal();

                ui.toast(
                  "Тестовая заявка создана."
                );

                await Promise.all([
                  loadPage(true),
                  loadStats()
                ]);

              } catch (error) {
                if (!alive()) return;

                console.error(
                  "Create test request:",
                  error
                );

                feedback.textContent =
                  "Ошибка: " + errorText(error);

              } finally {
                state.busy = false;

                if (alive() && form.isConnected) {
                  submit.disabled = false;
                }
              }
            }
          );

          submit.addEventListener(
            "click",
            event => {
              event.preventDefault();
              form.requestSubmit();
            }
          );
        }
      });
    }

    // ======================================================
    // EVENTS
    // ======================================================

    const options = {
      signal: state.events.signal
    };

    for (const id of [
      "rqRestaurant",
      "rqCategory",
      "rqStatus"
    ]) {
      $(id).addEventListener(
        "change",
        () => {
          loadPage(true).catch(console.error);
        },
        options
      );
    }

    $("rqSearch").addEventListener(
      "input",
      render,
      options
    );

    $("rqRefresh").addEventListener(
      "click",
      () => {
        Promise.all([
          loadPage(true),
          loadStats()
        ]).catch(console.error);
      },
      options
    );

    $("rqLoadMore").addEventListener(
      "click",
      () => {
        if (!state.loading && state.hasMore) {
          loadPage(false).catch(console.error);
        }
      },
      options
    );

    $("rqCreateTest").addEventListener(
      "click",
      createTestRequest,
      options
    );

    // Refresh counters when returning to browser tab.
    const handleVisibility = () => {
      if (
        document.visibilityState === "visible" &&
        alive()
      ) {
        scheduleUnreadRefresh(0);
      }
    };

    document.addEventListener(
      "visibilitychange",
      handleVisibility,
      options
    );

    // ======================================================
    // INITIAL LOAD
    // ======================================================

    try {
      await loadMetadata();

      if (!alive()) return;

      await Promise.all([
        loadPage(true),
        loadStats()
      ]);

      if (!alive()) return;

      subscribeUnreadRealtime();

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Requests initialization:",
        error
      );

      showError(
        "Ошибка инициализации: " +
        errorText(error)
      );
    }
  }

  // ========================================================
  // CLEANUP
  // ========================================================

  function cleanup() {
    if (!current) return;

    const state = current;

    state.active = false;
    state.requestVersion++;
    state.unreadVersion++;
    state.modalVersion++;

    state.events.abort();

    if (state.unreadTimer !== null) {
      clearTimeout(state.unreadTimer);
      state.unreadTimer = null;
    }

    if (state.unreadChannel) {
      state.db.removeChannel(
        state.unreadChannel
      ).catch(error => {
        console.warn(
          "Unread Realtime cleanup:",
          error
        );
      });

      state.unreadChannel = null;
    }

    state.chatCleanup?.();
    state.chatCleanup = null;

    window.AdminUI.closeModal();

    current = null;
  }

  window.AdminPageLoader.register("requests", {
    init,
    cleanup
  });

})();
