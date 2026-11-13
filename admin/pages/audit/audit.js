
/* =====================================================
   IZAKAZ v0.3.0 — AUDIT HISTORY
   Stage 7.7.2

   - Read-only audit history
   - Restaurant / module / actor / date filters
   - Server-side paging: 50 rows
   - Search within loaded records
   - Human-readable old/new comparison
   - Asia/Almaty display timezone
   ===================================================== */

(function () {
  "use strict";

  let current = null;

  const PAGE_SIZE = 50;
  const TIMEZONE = "Asia/Almaty";

  const ACTIONS = {
    employee_created: ["Создан сотрудник", "employees"],
    employee_updated: ["Изменены данные сотрудника", "employees"],
    employee_deleted: ["Удалён сотрудник", "employees"],
    employee_blocked: ["Сотрудник заблокирован", "employees"],
    employee_activated: ["Сотрудник активирован", "employees"],
    password_changed: ["Изменён пароль сотрудника", "employees"],
    restaurant_changed: ["Сотрудник переведён", "employees"],

    product_updated: ["Изменены данные товара", "products"],
    product_packaging_updated: ["Изменена упаковка товара", "products"],
    product_deleted: ["Удалён товар", "products"],

    restaurant_product_assigned: ["Товар привязан к ресторану", "products"],
    restaurant_product_unassigned: ["Товар отвязан от ресторана", "products"],
    restaurant_product_activated: ["Товар активирован в ресторане", "products"],
    restaurant_product_deactivated: ["Товар деактивирован в ресторане", "products"],

    delivery_schedule_created: ["Добавлен день поставки", "schedules"],
    delivery_schedule_updated: ["Изменён график поставки", "schedules"],
    delivery_schedule_deleted: ["Удалён день поставки", "schedules"]
  };

  const FIELD_LABELS = {
    id: "ID",
    full_name: "ФИО",
    name: "Наименование",
    iiko_code: "Код iiko",
    code: "Код",
    is_active: "Статус",
    role: "Роль",
    restaurant_id: "Ресторан",
    category_id: "Категория",
    unit: "Единица измерения",
    units_per_case: "Количество в кейсе",
    units_per_sleeve: "Количество в сливсе",
    supplier: "Поставщик",
    delivery_day: "День поставки",
    order_day: "День заказа",
    restaurant_assignments_removed: "Удалено привязок",
    email: "Email",
    product_id: "ID товара",
    schedule_id: "ID графика",
    user_id: "ID пользователя",
    target_user_id: "ID сотрудника"
  };

  const DAY_NAMES = [
    "", "Понедельник", "Вторник", "Среда",
    "Четверг", "Пятница", "Суббота", "Воскресенье"
  ];

  function moduleOf(action) {
    return ACTIONS[action]?.[1] || "other";
  }

  function actionName(action) {
    return ACTIONS[action]?.[0] ||
      action.replaceAll("_", " ");
  }

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector("#" + id);

    const state = {
      active: true,
      loading: false,
      rows: [],
      restaurants: new Map(),
      users: new Map(),
      categories: new Map(),
      knownActions: [],
      expanded: new Set(),
      offset: 0,
      hasMore: false,
      version: 0,
      events: new AbortController()
    };

    current = state;

    const list = $("auditList");
    const errorBox = $("auditError");
    const loadMoreButton = $("auditLoadMore");
    const refreshButton = $("auditRefresh");

    const alive = () =>
      state.active && !signal?.aborted;

    function node(tag, className = "", text = null) {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text !== null) {
        element.textContent = String(text);
      }
      return element;
    }

    function showError(message = "") {
      errorBox.textContent = message;
      errorBox.hidden = !message;
    }

    function errorText(error) {
      return error?.message || "Неизвестная ошибка";
    }

    function prettyDate(value) {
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
      if (!id) return "Все рестораны";
      const restaurant = state.restaurants.get(id);

      return restaurant
        ? restaurant.name
        : `Ресторан ${String(id).slice(0, 8)}`;
    }

    function userName(id) {
      if (!id) return "Системное действие";
      return state.users.get(id) ||
        `Пользователь ${String(id).slice(0, 8)}`;
    }

    function formatValue(key, value) {
      if (value === null || value === undefined || value === "") {
        return "—";
      }

      if (typeof value === "boolean") {
        return value ? "Активен / Да" : "Неактивен / Нет";
      }

      if (key === "delivery_day" || key === "order_day") {
        return DAY_NAMES[Number(value)] || String(value);
      }

      if (key === "supplier") {
        return String(value).toUpperCase();
      }

      if (key === "unit") {
        return ({
          pcs: "шт",
          kg: "кг",
          l: "л"
        })[value] || String(value);
      }

      if (key === "restaurant_id") {
        return restaurantName(value);
      }

      if (key === "category_id") {
        return state.categories.get(value) ||
          String(value);
      }

      if (key === "user_id" || key === "target_user_id") {
        return userName(value);
      }

      if (Array.isArray(value)) {
        return value.map(v => String(v)).join(", ");
      }

      if (typeof value === "object") {
        return JSON.stringify(value, null, 2);
      }

      return String(value);
    }

    function getContext(row) {
      const data = row.new_data || row.old_data || {};
      const action = row.action;

      if (moduleOf(action) === "schedules") {
        const supplier = String(
          data.supplier || ""
        ).toUpperCase();

        const day = data.delivery_day
          ? DAY_NAMES[Number(data.delivery_day)]
          : "";

        return [supplier, day].filter(Boolean).join(" · ");
      }

      if (moduleOf(action) === "products") {
        const name = data.name || data.product_name;
        const code = data.iiko_code;

        if (name || code) {
          return [name, code].filter(Boolean).join(" · ");
        }

        if (data.product_id) {
          return `Товар ${String(data.product_id).slice(0, 8)}`;
        }
      }

      if (moduleOf(action) === "employees") {
        const name = data.full_name ||
          data.employee_name ||
          state.users.get(row.target_user_id);

        if (name) return name;
        if (row.target_user_id) {
          return `Сотрудник ${row.target_user_id.slice(0, 8)}`;
        }
      }

      return row.action;
    }

    function getDiffs(row) {
      const oldData = row.old_data || {};
      const newData = row.new_data || {};

      const isCreate = row.old_data == null;
      const isDelete = row.new_data == null;

      const keys = Array.from(
        new Set([
          ...Object.keys(oldData),
          ...Object.keys(newData)
        ])
      );

      const metadata = new Set([
        "id", "product_id", "schedule_id",
        "user_id", "target_user_id"
      ]);

      const diffs = [];

      for (const key of keys) {
        if (metadata.has(key)) continue;

        const before = oldData[key] ?? null;
        const after = newData[key] ?? null;

        if (
          !isCreate &&
          !isDelete &&
          JSON.stringify(before) === JSON.stringify(after)
        ) {
          continue;
        }

        // Nested packaging is still visible as JSON
        // rather than silently omitted.
        diffs.push({
          key,
          label: FIELD_LABELS[key] || key,
          before,
          after
        });
      }

      return diffs;
    }

    function renderDiffs(row, parent) {
      const details = node("div", "audit-event-details");

      details.appendChild(
        node("div", "audit-diff-title", "ЧТО ИЗМЕНИЛОСЬ")
      );

      const diffs = getDiffs(row);

      if (!diffs.length) {
        details.appendChild(
          node(
            "p",
            "audit-event-meta",
            "Подробные изменения не указаны."
          )
        );
      }

      for (const diff of diffs) {
        const item = node("div", "audit-diff-row");

        item.appendChild(
          node("div", "audit-diff-label", diff.label)
        );

        const values = node("div", "audit-diff-values");

        values.append(
          node(
            "span",
            "audit-old-value",
            formatValue(diff.key, diff.before)
          ),
          node("span", "audit-arrow", "→"),
          node(
            "span",
            "audit-new-value",
            formatValue(diff.key, diff.after)
          )
        );

        item.appendChild(values);
        details.appendChild(item);
      }

      details.appendChild(
        node(
          "div",
          "audit-technical",
          `Action: ${row.action} · ID: ${row.id}`
        )
      );

      parent.appendChild(details);
    }

    function filteredRows() {
      const search = $("auditSearch").value
        .trim().toLowerCase();

      if (!search) return state.rows;

      return state.rows.filter(row => {
        const text = [
          row.action,
          actionName(row.action),
          getContext(row),
          restaurantName(row.restaurant_id),
          userName(row.actor_id),
          JSON.stringify(row.old_data || {}),
          JSON.stringify(row.new_data || {})
        ].join(" ").toLowerCase();

        return text.includes(search);
      });
    }

    function render() {
      if (!alive()) return;

      list.replaceChildren();

      const rows = filteredRows();

      $("auditLoaded").textContent = String(
        state.rows.length
      );

      $("auditResultInfo").textContent =
        `Показано: ${rows.length} из ${state.rows.length} загруженных`;

      $("auditEmpty").hidden = rows.length > 0;

      refreshButton.disabled = state.loading;
      loadMoreButton.disabled = state.loading;
      loadMoreButton.hidden = !state.hasMore;

      for (const row of rows) {
        const card = node("div", "audit-event");
        const head = node("div", "audit-event-head");

        const category = moduleOf(row.action);
        const symbol = {
          employees: "👤",
          products: "📦",
          schedules: "📅",
          other: "◉"
        }[category];

        head.appendChild(
          node("div", "audit-event-symbol", symbol)
        );

        const main = node("div", "audit-event-main");

        main.append(
          node(
            "div",
            "audit-event-title",
            actionName(row.action)
          ),
          node(
            "div",
            "audit-event-subtitle",
            getContext(row)
          ),
          node(
            "div",
            "audit-event-meta",
            `${userName(row.actor_id)} · ` +
            `${restaurantName(row.restaurant_id)}`
          )
        );

        head.appendChild(main);

        head.appendChild(
          node(
            "div",
            "audit-event-date",
            prettyDate(row.created_at)
          )
        );

        card.appendChild(head);

        const bottom = node("div", "audit-event-bottom");
        const detailsButton = node(
          "button",
          "audit-details-button",
          state.expanded.has(row.id)
            ? "Скрыть детали"
            : "Подробнее"
        );

        detailsButton.type = "button";

        detailsButton.addEventListener("click", () => {
          if (state.expanded.has(row.id)) {
            state.expanded.delete(row.id);
          } else {
            state.expanded.add(row.id);
          }

          render();
        }, { signal: state.events.signal });

        bottom.appendChild(detailsButton);
        card.appendChild(bottom);

        if (state.expanded.has(row.id)) {
          renderDiffs(row, card);
        }

        list.appendChild(card);
      }
    }

    function buildQuery(start, end) {
      let query = db
        .from("audit_logs")
        .select(
          "id,actor_id,target_user_id,action," +
          "restaurant_id,old_data,new_data,created_at"
        )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, end);

      const restaurant = $("auditRestaurant").value;
      const action = $("auditAction").value;
      const actor = $("auditActor").value;
      const module = $("auditModule").value;
      const from = $("auditDateFrom").value;
      const to = $("auditDateTo").value;

      if (restaurant !== "all") {
        query = query.eq("restaurant_id", restaurant);
      }

      if (action !== "all") {
        query = query.eq("action", action);
      } else if (module !== "all") {
        const actions = state.knownActions.filter(
          value => moduleOf(value) === module
        );

        if (actions.length) {
          query = query.in("action", actions);
        } else {
          query = query.eq(
            "action",
            "__no_matching_action__"
          );
        }
      }

      if (actor !== "all") {
        query = query.eq("actor_id", actor);
      }

      // Local calendar dates are interpreted
      // in Kazakhstan time (UTC+05:00).
      if (from) {
        query = query.gte(
          "created_at",
          new Date(`${from}T00:00:00+05:00`).toISOString()
        );
      }

      if (to) {
        const nextDay = new Date(`${to}T00:00:00+05:00`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);

        query = query.lt(
          "created_at",
          nextDay.toISOString()
        );
      }

      return query.abortSignal(signal);
    }

    async function loadPage(reset = false) {
      if (!alive() || state.loading) return;

      const fromValue = $("auditDateFrom").value;
      const toValue = $("auditDateTo").value;

      if (
        fromValue &&
        toValue &&
        fromValue > toValue
      ) {
        showError("Дата «с» не может быть позже даты «по».");
        return;
      }

      const version = ++state.version;
      const start = reset ? 0 : state.offset;

      state.loading = true;
      refreshButton.disabled = true;
      loadMoreButton.disabled = true;
      showError("");

      try {
        // Request one extra row to determine
        // whether more pages are available.
        const { data, error } = await buildQuery(
          start,
          start + PAGE_SIZE
        );

        if (error) throw error;

        if (!alive() || version !== state.version) {
          return;
        }

        const received = data || [];
        const pageRows = received.slice(0, PAGE_SIZE);

        state.rows = reset
          ? pageRows
          : [...state.rows, ...pageRows];

        state.offset = start + pageRows.length;
        state.hasMore = received.length > PAGE_SIZE;

        if (reset) state.expanded.clear();

      } catch (error) {
        if (!alive()) return;

        console.error("Audit history:", error);

        showError(
          "Ошибка загрузки истории: " + errorText(error)
        );

      } finally {
        state.loading = false;
        if (alive()) render();
      }
    }

    async function loadMetadata() {
      const restaurantsResult = await db
        .from("restaurants")
        .select("id,code,name,is_active")
        .order("name")
        .abortSignal(signal);

      if (restaurantsResult.error) {
        throw restaurantsResult.error;
      }

      for (const r of restaurantsResult.data || []) {
        state.restaurants.set(r.id, r);
      }

      const restaurantSelect = $("auditRestaurant");
      restaurantSelect.replaceChildren(
        new Option("Все рестораны", "all")
      );

      for (const r of restaurantsResult.data || []) {
        restaurantSelect.appendChild(
          new Option(
            `${r.name}${r.is_active ? "" : " (неактивен)"}`,
            r.id
          )
        );
      }

      // Profiles may have additional RLS restrictions.
      // If unavailable, show shortened UUIDs rather
      // than blocking the entire audit module.
      const profilesResult = await db
        .from("profiles")
        .select("id,full_name")
        .abortSignal(signal);

      if (profilesResult.error) {
        console.warn(
          "Audit profiles unavailable:",
          profilesResult.error
        );
      } else {
        for (const p of profilesResult.data || []) {
          state.users.set(
            p.id,
            p.full_name || `Пользователь ${p.id.slice(0, 8)}`
          );
        }
      }

      const actors = await db
        .from("audit_logs")
        .select("actor_id")
        .not("actor_id", "is", null)
        .limit(1000)
        .abortSignal(signal);

      const actorIds = new Set(
        (actors.data || [])
          .map(r => r.actor_id)
          .filter(Boolean)
      );

      const actorSelect = $("auditActor");
      actorSelect.replaceChildren(
        new Option("Все пользователи", "all")
      );

      for (const id of actorIds) {
        actorSelect.appendChild(
          new Option(userName(id), id)
        );
      }

      // Action types: based on known application events.
      // Unknown future actions are handled as "Прочее".
      const actionSelect = $("auditAction");
      state.knownActions = Object.keys(ACTIONS);

      actionSelect.replaceChildren(
        new Option("Все действия", "all")
      );

      for (const action of state.knownActions) {
        actionSelect.appendChild(
          new Option(actionName(action), action)
        );
      }

      // Category names are optional supporting metadata.
      const categoryResult = await db
        .from("product_categories")
        .select("id,name")
        .abortSignal(signal);

      if (!categoryResult.error) {
        for (const c of categoryResult.data || []) {
          state.categories.set(c.id, c.name);
        }
      }
    }

    async function loadStats() {
      const last24h = new Date(
        Date.now() - 24 * 60 * 60 * 1000
      ).toISOString();

      const [all, today] = await Promise.all([
        db.from("audit_logs")
          .select("id", { count: "exact", head: true })
          .abortSignal(signal),

        db.from("audit_logs")
          .select("id", { count: "exact", head: true })
          .gte("created_at", last24h)
          .abortSignal(signal)
      ]);

      if (!alive()) return;

      $("auditTotal").textContent =
        all.error ? "—" : String(all.count ?? 0);

      $("auditToday").textContent =
        today.error ? "—" : String(today.count ?? 0);
    }

    function resetFilters() {
      $("auditModule").value = "all";
      $("auditRestaurant").value = "all";
      $("auditAction").value = "all";
      $("auditActor").value = "all";
      $("auditDateFrom").value = "";
      $("auditDateTo").value = "";
      $("auditSearch").value = "";

      loadPage(true).catch(console.error);
    }

    const options = { signal: state.events.signal };

    $("auditSearch").addEventListener(
      "input",
      render,
      options
    );

    for (const id of [
      "auditModule",
      "auditRestaurant",
      "auditAction",
      "auditActor",
      "auditDateFrom",
      "auditDateTo"
    ]) {
      $(id).addEventListener(
        "change",
        () => {
          if (id === "auditModule") {
            $("auditAction").value = "all";
          }

          loadPage(true).catch(console.error);
        },
        options
      );
    }

    $("auditReset").addEventListener(
      "click",
      resetFilters,
      options
    );

    refreshButton.addEventListener(
      "click",
      async () => {
        await loadPage(true);
        await loadStats();
      },
      options
    );

    loadMoreButton.addEventListener(
      "click",
      () => loadPage(false).catch(console.error),
      options
    );

    try {
      await loadMetadata();

      if (!alive()) return;

      await Promise.all([
        loadPage(true),
        loadStats()
      ]);
    } catch (error) {
      if (!alive()) return;

      console.error("Audit initialization:", error);

      showError(
        "Не удалось загрузить историю: " +
        errorText(error)
      );
    }
  }

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.version++;
    current.events.abort();

    window.AdminUI.closeModal();
    current = null;
  }

  window.AdminPageLoader.register("audit", {
    init,
    cleanup
  });
})();
