
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Requests History
   8.3.9 / Date-grouped audit timeline
   ========================================================== */

const PAGE_SIZE = 50;
const TIMEZONE = "Asia/Almaty";

const ACTIONS = {
  created: {
    title: "Создана заявка",
    tone: "created"
  },
  payload_updated: {
    title: "Заявка изменена",
    tone: "updated"
  },
  review_started: {
    title: "Взята на рассмотрение",
    tone: "review"
  },
  approved: {
    title: "Заявка одобрена",
    tone: "approved"
  },
  completed: {
    title: "Заявка выполнена",
    tone: "completed"
  },
  rejected: {
    title: "Заявка отклонена",
    tone: "rejected"
  },
  cancelled: {
    title: "Заявка отменена",
    tone: "cancelled"
  }
};

function el(tag, className = "", value = null) {
  const node = document.createElement(tag);

  if (className) node.className = className;
  if (value !== null) node.textContent = String(value);

  return node;
}

function validDate(value) {
  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? null
    : date;
}

function dateKey(value) {
  const date = validDate(value);
  if (!date) return "unknown";

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function dateLabel(value) {
  const date = validDate(value);
  if (!date) return "Дата не указана";

  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(date);
}

function timeLabel(value) {
  const date = validDate(value);
  if (!date) return "—";

  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: TIMEZONE,
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

export function mountRequestsHistory(
  ctx,
  { alive }
) {
  const ui = window.RestaurantUI;

  if (!ui?.openModal) {
    throw new Error("RestaurantUI не загружен");
  }

  const refreshButton =
    ctx.container.querySelector("#rrRefresh");

  if (!refreshButton) {
    throw new Error(
      "Не найдена кнопка обновления заявок"
    );
  }

  // Reuse the existing page button's base styling.
  const historyButton = refreshButton.cloneNode(false);
  historyButton.removeAttribute("id");
  historyButton.type = "button";
  historyButton.textContent = "История";
  historyButton.classList.add("rr-history-trigger");

  refreshButton.before(historyButton);

  let disposed = false;
  let modal = null;
  let loading = false;
  let rows = [];
  let hasMore = false;
  let version = 0;

  const content = el("div", "rr-history-content");

  const intro = el(
    "p",
    "rr-history-intro",
    "Действия по заявкам вашего ресторана"
  );

  const feedback = el(
    "div",
    "rr-history-feedback"
  );

  const list = el(
    "div",
    "rr-history-list"
  );

  const controls = el(
    "div",
    "rr-history-controls"
  );

  const reloadButton = el(
    "button",
    "rr-history-secondary",
    "Обновить"
  );

  const moreButton = el(
    "button",
    "rr-history-primary",
    "Показать ещё"
  );

  const closeButton = el(
    "button",
    "rr-history-secondary",
    "Закрыть"
  );

  for (const button of [
    reloadButton,
    moreButton,
    closeButton
  ]) {
    button.type = "button";
  }

  controls.append(
    reloadButton,
    moreButton,
    closeButton
  );

  content.append(
    intro,
    feedback,
    list,
    controls
  );

  function active() {
    return !disposed && alive();
  }

  function showFeedback(message = "", error = false) {
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.dataset.error = String(error);
  }

  function createEvent(item) {
    const action = ACTIONS[item.event_type];

    const card = el(
      "article",
      "rr-history-event"
    );

    card.dataset.tone = action?.tone || "updated";

    const time = el(
      "time",
      "rr-history-time",
      timeLabel(item.event_created_at)
    );

    if (item.event_created_at) {
      time.dateTime = item.event_created_at;
    }

    const main = el(
      "div",
      "rr-history-event-main"
    );

    const top = el(
      "div",
      "rr-history-event-top"
    );

    const label = el(
      "span",
      "rr-history-action",
      action?.title || item.event_type
    );

    top.append(label);

    const title = el(
      "div",
      "rr-history-request-title",
      item.request_title || "Без названия"
    );

    const shortId = item.request_id
      ? "#" + item.request_id.slice(0, 8)
      : "";

    const author = el(
      "div",
      "rr-history-author",
      (item.actor_name || "Система") +
      (shortId ? " · " + shortId : "")
    );

    main.append(top, title, author);

    const comment = String(
      item.event_comment || ""
    ).trim();

    // Technical/generic audit comments may still be
    // useful, but messages and attachments never enter
    // the history query.
    if (comment) {
      main.append(
        el(
          "p",
          "rr-history-comment",
          comment
        )
      );
    }

    card.append(time, main);

    return card;
  }

  function render() {
    if (!active() || !modal) return;

    list.replaceChildren();

    if (!rows.length) {
      list.append(
        el(
          "p",
          "rr-history-empty",
          loading
            ? "Загрузка истории..."
            : "История заявок пока отсутствует."
        )
      );
    } else {
      const groups = new Map();

      for (const item of rows) {
        const key = dateKey(item.event_created_at);

        if (!groups.has(key)) {
          groups.set(key, {
            date: item.event_created_at,
            items: []
          });
        }

        groups.get(key).items.push(item);
      }

      const fragment =
        document.createDocumentFragment();

      for (const group of groups.values()) {
        const section = el(
          "section",
          "rr-history-day"
        );

        section.append(
          el(
            "h3",
            "rr-history-date",
            dateLabel(group.date)
          )
        );

        const events = el(
          "div",
          "rr-history-day-events"
        );

        for (const item of group.items) {
          events.append(createEvent(item));
        }

        section.append(events);
        fragment.append(section);
      }

      list.append(fragment);
    }

    moreButton.hidden = !hasMore;
    moreButton.disabled = loading;
    reloadButton.disabled = loading;

    moreButton.textContent = loading
      ? "Загрузка..."
      : "Показать ещё";
  }

  async function load(reset = false) {
    if (!active() || !modal || loading) return;

    const currentVersion = version;
    const offset = reset ? 0 : rows.length;

    loading = true;
    showFeedback("");

    if (reset) {
      rows = [];
      hasMore = false;
    }

    render();

    try {
      const { data, error } = await ctx.db.rpc(
        "get_restaurant_request_history",
        {
          p_limit: PAGE_SIZE + 1,
          p_offset: offset
        }
      );

      if (error) throw error;

      if (
        !active() ||
        !modal ||
        currentVersion !== version
      ) {
        return;
      }

      const fetched = data || [];
      const page = fetched.slice(0, PAGE_SIZE);

      hasMore = fetched.length > PAGE_SIZE;

      rows = reset
        ? page
        : [...rows, ...page];

    } catch (error) {
      if (
        !active() ||
        !modal ||
        currentVersion !== version
      ) {
        return;
      }

      console.error(
        "Requests history:",
        error
      );

      showFeedback(
        "Не удалось загрузить историю: " +
        error.message,
        true
      );

      ui.toast?.(
        "Ошибка загрузки истории: " +
        error.message,
        "error"
      );

    } finally {
      if (
        active() &&
        currentVersion === version
      ) {
        loading = false;
        render();
      }
    }
  }

  function close() {
    modal?.close?.();
  }

  function open() {
    if (!active() || modal) return;

    rows = [];
    hasMore = false;
    loading = false;

    feedback.textContent = "";
    feedback.hidden = true;
    list.replaceChildren();

    modal = ui.openModal({
      title: "История заявок",
      subtitle: "Действия по заявкам вашего ресторана",
      content,
      wide: true,
      onClose: () => {
        modal = null;
        version++;
      }
    });

    version++;
    load(true);
  }

  historyButton.addEventListener("click", open);

  reloadButton.addEventListener(
    "click",
    () => load(true)
  );

  moreButton.addEventListener(
    "click",
    () => load(false)
  );

  closeButton.addEventListener("click", close);

  return {
    open,
    refresh: () => load(true),

    cleanup() {
      disposed = true;
      version++;

      if (modal) {
        modal.close?.();
        modal = null;
      }

      historyButton.remove();
    }
  };
}
