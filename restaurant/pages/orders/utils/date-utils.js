
/*
 * IZAKAZ v0.3.0
 * Orders — Date Utilities
 */

(function () {
  "use strict";

  const TIME_ZONE = "Asia/Almaty";

  const DAY_NAMES = [
    "Вс", "Пн", "Вт", "Ср",
    "Чт", "Пт", "Сб"
  ];

  function todayISO() {
    const parts = new Intl.DateTimeFormat(
      "en-CA",
      {
        timeZone: TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }
    ).formatToParts(new Date());

    const values = Object.fromEntries(
      parts.map(part => [
        part.type,
        part.value
      ])
    );

    return [
      values.year,
      values.month,
      values.day
    ].join("-");
  }

  function parseDate(iso) {
    if (
      typeof iso !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(iso)
    ) {
      return null;
    }

    const date = new Date(
      iso + "T12:00:00Z"
    );

    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== iso
    ) {
      return null;
    }

    const weekday = date.getUTCDay();

    return {
      iso,
      day: weekday === 0 ? 7 : weekday
    };
  }

  function addDays(iso, amount) {
    const parsed = parseDate(iso);

    if (!parsed || !Number.isInteger(amount)) {
      throw new Error(
        "Некорректная дата или количество дней"
      );
    }

    const date = new Date(
      iso + "T12:00:00Z"
    );

    date.setUTCDate(
      date.getUTCDate() + amount
    );

    return date.toISOString().slice(0, 10);
  }

  function pretty(iso) {
    if (!parseDate(iso)) return "—";

    const [year, month, day] = iso.split("-");

    return `${day}.${month}.${year}`;
  }

  function weekdayName(day) {
    const n = Number(day);

    if (!Number.isInteger(n) || n < 1 || n > 7) {
      return "—";
    }

    return DAY_NAMES[n % 7];
  }

  function daysBetween(start, end) {
    if (!parseDate(start) || !parseDate(end)) {
      throw new Error("Некорректный период");
    }

    const a = Date.parse(start + "T12:00:00Z");
    const b = Date.parse(end + "T12:00:00Z");

    return Math.round(
      (b - a) / 86400000
    );
  }

  window.IZAKAZOrdersDate = Object.freeze({
    TIME_ZONE,
    todayISO,
    parseDate,
    addDays,
    pretty,
    weekdayName,
    daysBetween
  });
})();
