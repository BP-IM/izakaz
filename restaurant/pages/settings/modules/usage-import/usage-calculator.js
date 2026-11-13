
/* ==========================================================
   IZAKAZ v0.3.0
   Smart Import — Weekly Usage Calculator
   No database writes
   ========================================================== */

const DAYS = [
  "monday", "tuesday", "wednesday", "thursday",
  "friday", "saturday", "sunday"
];

function parseQuantity(value) {
  if (
    value === null ||
    value === undefined ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const text = String(value)
    .replace(/\u00A0/g, "")
    .replace(/\s/g, "")
    .replace(",", ".");

  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
    throw new Error(
      `Некорректное количество: ${value}`
    );
  }

  const number = Number(text);

  if (!Number.isFinite(number)) {
    throw new Error(
      `Некорректное количество: ${value}`
    );
  }

  return number;
}

function toConsumption(number, signMode) {
  if (number === null) return null;

  if (signMode === "negative") {
    if (number > 0) {
      throw new Error(
        `Положительное значение ${number}: ` +
        "требуется проверка типа операции"
      );
    }

    return Math.abs(number);
  }

  if (signMode === "positive") {
    if (number < 0) {
      throw new Error(
        `Отрицательное значение ${number}: ` +
        "проверьте тип операции"
      );
    }

    return number;
  }

  throw new Error(
    "Не указан режим знака расхода"
  );
}

function weekday(isoDate) {
  const date = new Date(
    `${isoDate}T00:00:00Z`
  );

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== isoDate
  ) {
    throw new Error(
      `Некорректная дата: ${isoDate}`
    );
  }

  return DAYS[
    (date.getUTCDay() + 6) % 7
  ];
}

function emptyWeek() {
  return Object.fromEntries(
    DAYS.map(day => [day, null])
  );
}

function round4(number) {
  return Math.round(
    (number + Number.EPSILON) * 10000
  ) / 10000;
}

function extractRows(detection) {
  const result = [];

  for (
    let rowIndex = detection.dataStartRow;
    rowIndex < detection.rows.length;
    rowIndex++
  ) {
    const row = detection.rows[rowIndex];

    const code = String(
      row[detection.codeCol] ?? ""
    ).trim();

    if (
      !code ||
      /^(итого|всего|total)$/i.test(code)
    ) {
      continue;
    }

    const name = detection.nameCol >= 0
      ? String(
          row[detection.nameCol] ?? ""
        ).trim()
      : "";

    result.push({
      code,
      name,
      excelRow: rowIndex + 1,
      row
    });
  }

  return result;
}

function calculateWeekly(detection, row) {
  const week = emptyWeek();

  for (const day of DAYS) {
    const column = detection.dayColumns[day];

    if (column === undefined) {
      throw new Error(
        `Не найдена колонка ${day}`
      );
    }

    week[day] = parseQuantity(
      row[column]
    );

    if (
      week[day] !== null &&
      week[day] < 0
    ) {
      throw new Error(
        `Отрицательный норматив ${day}`
      );
    }
  }

  return {
    week,
    method: "direct_weekly",
    observations: 7
  };
}

function calculateDaily(
  detection,
  row,
  options
) {
  const signMode =
    options.signMode || "negative";

  const totals = new Map();

  for (const item of detection.dateColumns) {
    const raw = parseQuantity(
      row[item.column]
    );

    if (raw === null) continue;

    const value = toConsumption(
      raw,
      signMode
    );

    totals.set(
      item.date,
      (totals.get(item.date) || 0) + value
    );
  }

  const byDay = new Map(
    DAYS.map(day => [day, []])
  );

  for (const [date, amount] of totals) {
    byDay.get(
      weekday(date)
    ).push(amount);
  }

  const week = emptyWeek();
  const dayCounts = {};

  for (const day of DAYS) {
    const numbers = byDay.get(day);

    dayCounts[day] = numbers.length;

    if (numbers.length) {
      const sum = numbers.reduce(
        (a, b) => a + b,
        0
      );

      week[day] = round4(
        sum / numbers.length
      );
    }
  }

  return {
    week,
    method: "average_by_weekday",
    observations: totals.size,
    dayCounts
  };
}

function calculatePeriod(
  detection,
  row,
  options
) {
  const signMode =
    options.signMode || "negative";

  const days = Number(
    options.periodDays
  );

  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 366
  ) {
    throw new Error(
      "Для периодического отчёта необходимо " +
      "подтвердить количество дней (1–366)"
    );
  }

  const raw = parseQuantity(
    row[detection.quantityCol]
  );

  if (raw === null) {
    return {
      week: emptyWeek(),
      method: "period_average",
      observations: 0
    };
  }

  const total = toConsumption(
    raw,
    signMode
  );

  const average = round4(
    total / days
  );

  return {
    week: Object.fromEntries(
      DAYS.map(day => [day, average])
    ),
    method: "uniform_daily_average",
    observations: days,
    totalConsumption: total
  };
}

// iiko weekday report:
// One full Monday–Sunday week.
// Missing weekdays = zero.
// Products absent from the file remain unchanged.

function calculateWeekdayRows(
  detection,
  options
) {
  const period = detection.period;

  if (!period?.start || !period?.end) {
    throw new Error(
      "Для отчёта по дням недели " +
      "не найден период (7 дней)"
    );
  }

  const start = Date.parse(
    `${period.start}T00:00:00Z`
  );

  const end = Date.parse(
    `${period.end}T00:00:00Z`
  );

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    Math.round(
      (end - start) / 86400000
    ) !== 6 ||
    new Date(start).getUTCDay() !== 1 ||
    new Date(end).getUTCDay() !== 0
  ) {
    throw new Error(
      "Для пропущенных дней ноль допустим " +
      "только за полную неделю (7 дней)"
    );
  }

  const byCode = new Map();
  const errors = [];

  let currentCode = null;
  let currentName = "";

  const signMode =
    options.signMode || "negative";

  const dayNames = {
    "понедельник": "monday",
    "вторник": "tuesday",
    "среда": "wednesday",
    "четверг": "thursday",
    "пятница": "friday",
    "суббота": "saturday",
    "воскресенье": "sunday",

    "monday": "monday",
    "tuesday": "tuesday",
    "wednesday": "wednesday",
    "thursday": "thursday",
    "friday": "friday",
    "saturday": "saturday",
    "sunday": "sunday"
  };

  for (
    let i = detection.dataStartRow;
    i < detection.rows.length;
    i++
  ) {
    const row = detection.rows[i] || [];

    const code = String(
      row[detection.codeCol] ?? ""
    ).trim();

    const name = String(
      row[detection.nameCol] ?? ""
    ).trim();

    const dayText = String(
      row[detection.dayCol] ?? ""
    )
      .toLocaleLowerCase("ru")
      .replace(/ё/g, "е")
      .replace(
        /^\s*[1-7]\s*[.)-]\s*/,
        ""
      )
      .trim();

    const day = dayNames[dayText];

    if (
      code &&
      !/^(итого|всего|total)$/i.test(code)
    ) {
      currentCode = code;
      currentName = name;

      if (!byCode.has(code)) {
        byCode.set(code, {
          code,
          excelName: name,
          excelRow: i + 1,
          week: Object.fromEntries(
            DAYS.map(d => [d, 0])
          ),
          daysSeen: new Set(),
          method: "weekday_rows_direct"
        });
      }
    }

    // Ignore totals and rows without a weekday.
    if (!day || !currentCode) {
      continue;
    }

    const item = byCode.get(currentCode);

    try {
      if (item.daysSeen.has(day)) {
        throw new Error(
          `Повтор дня ${day} для кода ${currentCode}`
        );
      }

      const quantity = parseQuantity(
        row[detection.quantityCol]
      );

      if (quantity === null) {
        throw new Error(
          `Не заполнено количество для ${day}`
        );
      }

      item.week[day] = round4(
        toConsumption(quantity, signMode)
      );

      item.daysSeen.add(day);

    } catch (error) {
      errors.push({
        code: currentCode,
        excelRow: i + 1,
        message: error.message
      });
    }
  }

  const results = [...byCode.values()]
    .filter(item => item.daysSeen.size > 0)
    .map(({ daysSeen, ...item }) => ({
      ...item,
      observations: daysSeen.size,
      missingDays: DAYS.filter(
        day => !daysSeen.has(day)
      )
    }));

  return {
    type: detection.type,
    calculated: results,
    errors,
    count: results.length
  };
}

export function calculateUsage(
  detection,
  options = {}
) {
  if (
    !detection?.type ||
    !Array.isArray(detection.rows)
  ) {
    throw new Error(
      "Некорректный результат детектора"
    );
  }

  if (detection.type === "weekday_rows") {
    return calculateWeekdayRows(
      detection,
      options
    );
  }

  const extracted = extractRows(detection);
  const results = [];
  const errors = [];

  for (const item of extracted) {
    try {
      let calculated;

      if (detection.type === "weekly") {
        calculated = calculateWeekly(
          detection,
          item.row
        );

      } else if (
        detection.type === "daily_matrix"
      ) {
        calculated = calculateDaily(
          detection,
          item.row,
          options
        );

      } else if (
        detection.type === "period_total"
      ) {
        calculated = calculatePeriod(
          detection,
          item.row,
          options
        );

      } else {
        throw new Error(
          `Неподдерживаемый тип: ${detection.type}`
        );
      }

      results.push({
        code: item.code,
        excelName: item.name,
        excelRow: item.excelRow,
        ...calculated
      });

    } catch (error) {
      errors.push({
        code: item.code,
        excelRow: item.excelRow,
        message: error.message
      });
    }
  }

  return {
    type: detection.type,
    calculated: results,
    errors,
    count: results.length
  };
}

export { DAYS };
