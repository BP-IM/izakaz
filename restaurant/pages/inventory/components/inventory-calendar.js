
/* ==========================================================
   IZAKAZ v0.3.0
   INVENTORY CALENDAR COMPONENT
   ========================================================== */

"use strict";

const TIME_ZONE = "Asia/Almaty";

const STATUS_LABELS = Object.freeze({
  not_started: "Не начато",
  in_progress: "В работе",
  saved: "Сохранено",
  completed: "Завершено",
  skipped: "Пропущено",
  locked: "Заблокировано"
});

export function inventoryToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const get = type =>
    parts.find(part => part.type === type)?.value;

  return [
    get("year"),
    get("month"),
    get("day")
  ].join("-");
}

export function inventoryAddDays(value, days) {
  const date = new Date(`${value}T00:00:00Z`);

  date.setUTCDate(
    date.getUTCDate() + days
  );

  return date.toISOString().slice(0, 10);
}

export function inventoryFormatDate(value) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${value}T00:00:00Z`));
}

function getMonthBounds(today) {
  const [year, month] = today
    .split("-")
    .map(Number);

  const start =
    `${year}-${String(month).padStart(2, "0")}-01`;

  const end = new Date(
    Date.UTC(year, month, 0)
  ).toISOString().slice(0, 10);

  return { start, end };
}

export function mountInventoryCalendar({
  container,
  sessions = [],
  progressByDate = new Map(),
  selectedDate = null,
  signal,
  onSelect,
  onStart,
  onUnlock
}) {
  if (!container) {
    throw new Error(
      "InventoryCalendar: container is required"
    );
  }

  const controller = new AbortController();

  const root = container.querySelector(
    "#riCalendarGrid"
  );

  const monthTitle = container.querySelector(
    "#riMonthTitle"
  );

  const todayLabel = container.querySelector(
    "#riTodayLabel"
  );

  const selectedPanel = container.querySelector(
    "#riSelectedDay"
  );

  const selectedTitle = container.querySelector(
    "#riSelectedDateTitle"
  );

  const selectedStatus = container.querySelector(
    "#riSelectedDateStatus"
  );

  const selectedDescription = container.querySelector(
    "#riSelectedDateDescription"
  );

  const openButton = container.querySelector(
    "#riOpenDay"
  );

  const unlockButton = container.querySelector(
    "#riUnlockDay"
  );

  if (
    !root ||
    !selectedPanel ||
    !openButton ||
    !unlockButton
  ) {
    throw new Error(
      "InventoryCalendar: required HTML elements missing"
    );
  }

  const today = inventoryToday();
  const tomorrow = inventoryAddDays(today, 1);
  const month = getMonthBounds(today);

  const state = {
    selectedDate: selectedDate || today,
    sessions: new Map(),
    progress: new Map(),
    disposed: false,
    busy: false
  };

  function isActive() {
    return !state.disposed && !signal?.aborted;
  }

  function setSessions(rows) {
    state.sessions = new Map(
      (rows || []).map(session => [
        session.count_date,
        session
      ])
    );
  }

  function setProgress(value) {
    state.progress = value instanceof Map
      ? new Map(value)
      : new Map(Object.entries(value || {}));
  }

  function sessionFor(date) {
    return state.sessions.get(date) || null;
  }

  function statusFor(date) {
    const session = sessionFor(date);

    if (session) {
      if (session.status === "completed") {
        return "completed";
      }

      if (session.status === "skipped") {
        return "skipped";
      }

      const progress = state.progress.get(date);

      const hasSaved = Boolean(
        progress?.total_entries > 0 ||
        progress?.counted_products > 0
      );

      return hasSaved
        ? "saved"
        : "in_progress";
    }

    if (date > tomorrow) {
      return "locked";
    }

    if (date < today) {
      return "locked";
    }

    if (date === today) {
      return "not_started";
    }

    const previous = sessionFor(
      inventoryAddDays(date, -1)
    );

    return previous?.status === "completed"
      ? "not_started"
      : "locked";
  }

  function createElement(
    tag,
    className = "",
    text = ""
  ) {
    const element = document.createElement(tag);

    if (className) {
      element.className = className;
    }

    element.textContent = text;

    return element;
  }

  function renderGrid() {
    if (!isActive()) return;

    root.replaceChildren();

    if (monthTitle) {
      monthTitle.textContent =
        new Intl.DateTimeFormat("ru-RU", {
          month: "long",
          year: "numeric",
          timeZone: "UTC"
        }).format(
          new Date(`${month.start}T00:00:00Z`)
        );
    }

    if (todayLabel) {
      todayLabel.textContent =
        `Сегодня: ${inventoryFormatDate(today)}`;
    }

    const firstDate = new Date(
      `${month.start}T00:00:00Z`
    );

    const weekday =
      (firstDate.getUTCDay() + 6) % 7;

    for (let index = 0; index < weekday; index++) {
      root.append(
        createElement(
          "div",
          "ri-calendar-empty"
        )
      );
    }

    const daysInMonth =
      Number(month.end.slice(-2));

    for (let day = 1; day <= daysInMonth; day++) {
      const date =
        month.start.slice(0, 8) +
        String(day).padStart(2, "0");

      const status = statusFor(date);

      const button = createElement(
        "button",
        "ri-calendar-day"
      );

      button.type = "button";
      button.dataset.date = date;
      button.dataset.status = status;

      if (date === today) {
        button.classList.add("is-today");
      }

      if (date === state.selectedDate) {
        button.classList.add("is-selected");
      }

      if (date > today) {
        button.classList.add("is-future");
      }

      if (status === "locked") {
        button.classList.add("is-locked");
      }

      if (status === "completed") {
        button.classList.add("is-completed");
      }

      if (status === "skipped") {
        button.classList.add("is-skipped");
      }

      const number = createElement(
        "span",
        "ri-day-number",
        String(day)
      );

      const badge = createElement(
        "span",
        "ri-day-status",
        STATUS_LABELS[status]
      );

      badge.dataset.status = status;

      button.append(number, badge);

      // All existing sessions remain viewable.
      // Future dates beyond tomorrow are unavailable.
      button.disabled = date > tomorrow;

      button.addEventListener(
        "click",
        () => selectDate(date),
        { signal: controller.signal }
      );

      root.append(button);
    }
  }

  function renderSelected() {
    if (!isActive()) return;

    const date = state.selectedDate;

    if (!date) {
      selectedPanel.hidden = true;
      return;
    }

    selectedPanel.hidden = false;

    const session = sessionFor(date);
    const status = statusFor(date);

    if (selectedTitle) {
      selectedTitle.textContent =
        inventoryFormatDate(date);
    }

    if (selectedStatus) {
      selectedStatus.replaceChildren();

      const badge = createElement(
        "span",
        "ri-day-status",
        STATUS_LABELS[status]
      );

      badge.dataset.status = status;
      selectedStatus.append(badge);
    }

    if (selectedDescription) {
      if (status === "completed") {
        selectedDescription.textContent =
          "Инвентаризация завершена. " +
          "Доступен просмотр результатов.";
      } else if (status === "skipped") {
        selectedDescription.textContent =
          "Инвентаризация пропущена. " +
          "Сохранённые данные доступны для просмотра.";
      } else if (session) {
        selectedDescription.textContent =
          "Можно продолжить подсчёт " +
          "и изменить сохранённые записи.";
      } else if (status === "locked") {
        selectedDescription.textContent =
          "Для перехода к этой дате " +
          "может потребоваться PIN-код.";
      } else {
        selectedDescription.textContent =
          "Инвентаризация ещё не начата.";
      }
    }

    openButton.hidden =
      !session && status === "locked";

    openButton.textContent = session
      ? "Открыть инвентаризацию"
      : "Начать инвентаризацию";

    // PIN is only relevant for a missing
    // permitted calendar date.
    unlockButton.hidden =
      Boolean(session) ||
      status !== "locked" ||
      date < today ||
      date > tomorrow;

    openButton.disabled = state.busy;
    unlockButton.disabled = state.busy;
  }

  function render() {
    renderGrid();
    renderSelected();
  }

  function selectDate(date) {
    if (!isActive()) return;

    if (date < month.start || date > month.end) {
      return;
    }

    state.selectedDate = date;

    render();

    if (typeof onSelect === "function") {
      onSelect({
        date,
        status: statusFor(date),
        session: sessionFor(date)
      });
    }
  }

  async function runAction(callback) {
    if (!isActive() || state.busy) return;

    if (typeof callback !== "function") {
      return;
    }

    state.busy = true;
    renderSelected();

    try {
      await callback({
        date: state.selectedDate,
        status: statusFor(state.selectedDate),
        session: sessionFor(state.selectedDate)
      });
    } finally {
      state.busy = false;

      if (isActive()) {
        renderSelected();
      }
    }
  }

  openButton.addEventListener(
    "click",
    () => {
      runAction(onStart).catch(console.error);
    },
    { signal: controller.signal }
  );

  unlockButton.addEventListener(
    "click",
    () => {
      runAction(onUnlock).catch(console.error);
    },
    { signal: controller.signal }
  );

  function update({
    sessions: nextSessions,
    progressByDate: nextProgress,
    selectedDate: nextSelected
  } = {}) {
    if (!isActive()) return;

    if (nextSessions !== undefined) {
      setSessions(nextSessions);
    }

    if (nextProgress !== undefined) {
      setProgress(nextProgress);
    }

    if (nextSelected !== undefined) {
      state.selectedDate = nextSelected;
    }

    render();
  }

  function cleanup() {
    if (state.disposed) return;

    state.disposed = true;
    controller.abort();
  }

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

  setSessions(sessions);
  setProgress(progressByDate);
  render();

  return Object.freeze({
    update,
    selectDate,
    statusFor,
    cleanup,
    getSelectedDate: () => state.selectedDate
  });
}
