
/* ==========================================================
   IZAKAZ v0.3.0
   Restaurant Settings — Delivery Schedule
   Version: 8.4.5

   READ ONLY:
   - Uses authenticated restaurant_id
   - Loads delivery_schedules from Supabase
   - Groups schedules by supplier
   - Shared UI styles and components
   - No INSERT / UPDATE / DELETE
   ========================================================== */

const WEEKDAYS = Object.freeze([
  "",
  "Понедельник",
  "Вторник",
  "Среда",
  "Четверг",
  "Пятница",
  "Суббота",
  "Воскресенье"
]);

const SHORT_DAYS = Object.freeze([
  "",
  "Пн",
  "Вт",
  "Ср",
  "Чт",
  "Пт",
  "Сб",
  "Вс"
]);

const SUPPLIER_NAMES = Object.freeze({
  abl: "ABL / General",
  cola: "Cola"
});

function createElement(
  tag,
  className = "",
  text = null
) {
  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== null) {
    element.textContent = String(text);
  }

  return element;
}

function supplierLabel(value) {
  const code = String(value ?? "")
    .trim()
    .toLowerCase();

  return SUPPLIER_NAMES[code] ||
    String(value ?? "").trim() ||
    "Неизвестный поставщик";
}

function getDayName(value) {
  const day = Number(value);

  return Number.isInteger(day) &&
    day >= 1 &&
    day <= 7
    ? WEEKDAYS[day]
    : "Неизвестный день";
}

function getShortDay(value) {
  const day = Number(value);

  return Number.isInteger(day) &&
    day >= 1 &&
    day <= 7
    ? SHORT_DAYS[day]
    : "—";
}

function groupBySupplier(rows) {
  const groups = new Map();

  for (const row of rows) {
    const code = String(row.supplier ?? "")
      .trim()
      .toLowerCase();

    if (!groups.has(code)) {
      groups.set(code, []);
    }

    groups.get(code).push(row);
  }

  const result = [...groups.entries()];

  // Standard suppliers first.
  const order = {
    abl: 0,
    cola: 1
  };

  result.sort((a, b) => {
    const aOrder = order[a[0]] ?? 99;
    const bOrder = order[b[0]] ?? 99;

    return aOrder - bOrder ||
      a[0].localeCompare(b[0], "ru");
  });

  for (const [, items] of result) {
    items.sort((a, b) =>
      a.order_day - b.order_day ||
      a.delivery_day - b.delivery_day
    );
  }

  return result;
}

function makeTable(rows) {
  const wrapper = createElement(
    "div",
    "ui-table-wrap rs-schedule-table-wrap"
  );

  const table = createElement(
    "table",
    "ui-table rs-schedule-table"
  );

  const thead = createElement("thead");
  const header = createElement("tr");

  for (const title of [
    "День заказа",
    "День поставки"
  ]) {
    header.append(
      createElement("th", "", title)
    );
  }

  thead.append(header);

  const tbody = createElement("tbody");

  for (const item of rows) {
    const tr = createElement("tr");

    const orderCell = createElement("td");
    const deliveryCell = createElement("td");

    const orderDay = createElement(
      "span",
      "rs-schedule-day"
    );

    const deliveryDay = createElement(
      "span",
      "rs-schedule-day rs-schedule-delivery-day"
    );

    const orderShort = createElement(
      "span",
      "rs-schedule-day-short",
      getShortDay(item.order_day)
    );

    const deliveryShort = createElement(
      "span",
      "rs-schedule-day-short",
      getShortDay(item.delivery_day)
    );

    orderDay.append(
      orderShort,
      document.createTextNode(
        getDayName(item.order_day)
      )
    );

    deliveryDay.append(
      deliveryShort,
      document.createTextNode(
        getDayName(item.delivery_day)
      )
    );

    orderCell.append(orderDay);
    deliveryCell.append(deliveryDay);

    tr.append(orderCell, deliveryCell);
    tbody.append(tr);
  }

  table.append(thead, tbody);
  wrapper.append(table);

  return wrapper;
}

export function mountSettingsSchedule(ctx) {
  const {
    container,
    db,
    restaurantId,
    signal
  } = ctx;

  if (!container || !db || !restaurantId) {
    throw new Error(
      "Settings Schedule: отсутствует контекст ресторана"
    );
  }

  const ui = window.RestaurantUI;

  let disposed = false;
  let loading = false;
  let requestVersion = 0;

  // Mounted into the existing Settings page.
  // A dedicated root prevents CSS / DOM conflicts.
  const root = createElement(
    "section",
    "rs-schedule"
  );

  root.setAttribute(
    "aria-label",
    "График поставок"
  );

  const header = createElement(
    "div",
    "rs-schedule-header"
  );

  const headerText = createElement(
    "div",
    "rs-schedule-header-text"
  );

  headerText.append(
    createElement(
      "h3",
      "",
      "График поставок"
    ),
    createElement(
      "p",
      "",
      "Расписание заказов и поставок вашего ресторана"
    )
  );

  const headerActions = createElement(
    "div",
    "rs-schedule-header-actions"
  );

  const readOnly = ui.status(
    "Только просмотр",
    "neutral"
  );

  const refreshButton = ui.button(
    "Обновить",
    "outline"
  );

  refreshButton.classList.add("btn-sm");

  headerActions.append(
    readOnly,
    refreshButton
  );

  header.append(
    headerText,
    headerActions
  );

  const stats = createElement(
    "div",
    "rs-schedule-stats"
  );

  const suppliersStat = createElement(
    "div",
    "rs-schedule-stat"
  );

  const deliveriesStat = createElement(
    "div",
    "rs-schedule-stat"
  );

  const supplierCount = createElement(
    "strong",
    "",
    "0"
  );

  const deliveryCount = createElement(
    "strong",
    "",
    "0"
  );

  suppliersStat.append(
    createElement(
      "span",
      "",
      "Поставщиков"
    ),
    supplierCount
  );

  deliveriesStat.append(
    createElement(
      "span",
      "",
      "Записей графика"
    ),
    deliveryCount
  );

  stats.append(
    suppliersStat,
    deliveriesStat
  );

  const error = createElement(
    "div",
    "ui-error"
  );

  error.hidden = true;
  error.setAttribute("role", "alert");

  const content = createElement(
    "div",
    "rs-schedule-content"
  );

  const footer = createElement(
    "div",
    "rs-schedule-info"
  );

  footer.append(
    createElement(
      "span",
      "",
      "Изменения графика выполняются администратором."
    )
  );

  root.append(
    header,
    stats,
    error,
    content,
    footer
  );

  // The module owns only its own content.
  container.replaceChildren(root);

  function alive() {
    return !disposed &&
      !signal?.aborted &&
      container.isConnected;
  }

  function showError(message = "") {
    error.textContent = message;
    error.hidden = !message;
  }

  function renderEmpty() {
    content.replaceChildren();

    const empty = createElement(
      "div",
      "ui-empty",
      "График поставок пока не настроен."
    );

    content.append(empty);
  }

  function renderLoading() {
    content.replaceChildren(
      createElement(
        "div",
        "ui-empty",
        "Загрузка графика поставок..."
      )
    );
  }

  function renderSchedule(rows) {
    content.replaceChildren();

    const groups = groupBySupplier(rows);

    supplierCount.textContent = String(
      groups.length
    );

    deliveryCount.textContent = String(
      rows.length
    );

    if (!groups.length) {
      renderEmpty();
      return;
    }

    for (const [supplier, items] of groups) {
      const card = createElement(
        "section",
        "rs-schedule-card"
      );

      const cardHeader = createElement(
        "div",
        "rs-schedule-card-header"
      );

      const name = createElement(
        "h4",
        "",
        supplierLabel(supplier)
      );

      const count = ui.status(
        `${items.length} записей`,
        "info"
      );

      cardHeader.append(
        name,
        count
      );

      card.append(
        cardHeader,
        makeTable(items)
      );

      content.append(card);
    }
  }

  async function refresh() {
    if (!alive() || loading) {
      return;
    }

    loading = true;
    const currentVersion = ++requestVersion;

    refreshButton.disabled = true;
    refreshButton.textContent = "Загрузка...";

    showError("");
    renderLoading();

    try {
      const { data, error: fetchError } = await db
        .from("delivery_schedules")
        .select(
          "id,supplier,order_day,delivery_day"
        )
        .eq("restaurant_id", restaurantId)
        .order("supplier")
        .order("order_day")
        .order("delivery_day");

      if (fetchError) {
        throw fetchError;
      }

      if (!alive() ||
          currentVersion !== requestVersion) {
        return;
      }

      const rows = data || [];

      const invalid = rows.some(row =>
        !Number.isInteger(Number(row.order_day)) ||
        !Number.isInteger(Number(row.delivery_day)) ||
        Number(row.order_day) < 1 ||
        Number(row.order_day) > 7 ||
        Number(row.delivery_day) < 1 ||
        Number(row.delivery_day) > 7
      );

      if (invalid) {
        throw new Error(
          "В графике обнаружены некорректные дни недели."
        );
      }

      renderSchedule(rows);

    } catch (fetchError) {
      if (!alive()) return;

      console.error(
        "Settings Schedule:",
        fetchError
      );

      showError(
        "Не удалось загрузить график поставок: " +
        fetchError.message
      );

      content.replaceChildren();

      ui.toast(
        "Ошибка загрузки графика поставок",
        "error"
      );

    } finally {
      if (alive() &&
          currentVersion === requestVersion) {
        loading = false;

        refreshButton.disabled = false;
        refreshButton.textContent = "Обновить";
      }
    }
  }

  refreshButton.addEventListener(
    "click",
    refresh
  );

  const ready = refresh();

  const cleanup = () => {
    if (disposed) return;

    disposed = true;
    requestVersion++;

    refreshButton.removeEventListener(
      "click",
      refresh
    );
  };

  if (signal) {
    if (signal.aborted) {
      cleanup();
    } else {
      signal.addEventListener(
        "abort",
        cleanup,
        { once: true }
      );
    }
  }

  return {
    ready,
    refresh,
    cleanup,
    hasUnsavedChanges() {
      return false;
    }
  };
}
