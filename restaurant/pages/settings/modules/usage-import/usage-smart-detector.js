
/* =========================================================
   IZAKAZ v0.3.0
   Smart Usage Import — Format & Column Detector
   Stage 8.4.4.4.1
   ========================================================= */

const DAYS = [
  "monday", "tuesday", "wednesday", "thursday",
  "friday", "saturday", "sunday"
];

const DAY_ALIASES = [
  ["пн", "понедельник", "mon", "monday"],
  ["вт", "вторник", "tue", "tuesday"],
  ["ср", "среда", "wed", "wednesday"],
  ["чт", "четверг", "thu", "thursday"],
  ["пт", "пятница", "fri", "friday"],
  ["сб", "суббота", "sat", "saturday"],
  ["вс", "воскресенье", "sun", "sunday"]
];

const CODE_ALIASES = [
  "код", "код iiko", "iiko code", "iiko_code",
  "артикул", "item code", "product code"
];

const NAME_ALIASES = [
  "наименование", "товар", "название",
  "элемент номенклатуры", "name",
  "product name", "item name"
];

function cell(value) {
  return String(value ?? "").trim();
}

function norm(value) {
  return cell(value)
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[_\s]+/g, " ")
    .trim();
}

function matches(value, aliases) {
  return aliases.includes(norm(value));
}

function dayIndex(value) {
  const text = norm(value);

  return DAY_ALIASES.findIndex(group =>
    group.includes(text)
  );
}

function parseDate(value, XLSX) {
  if (value instanceof Date &&
      !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const text = cell(value);

  const number = Number(text);

  if (/^\d{5}(?:\.0+)?$/.test(text) &&
      number >= 30000 &&
      number <= 80000) {
    const result = XLSX.SSF.parse_date_code(number);

    if (result) {
      return [
        result.y,
        String(result.m).padStart(2, "0"),
        String(result.d).padStart(2, "0")
      ].join("-");
    }
  }

  const ru = text.match(
    /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/
  );

  if (ru) {
    return [
      ru[3],
      ru[2].padStart(2, "0"),
      ru[1].padStart(2, "0")
    ].join("-");
  }

  const iso = text.match(
    /^(\d{4})-(\d{2})-(\d{2})$/
  );

  return iso ? iso[0] : null;
}

function validISO(value) {
  if (!value) return false;

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function findColumn(row, aliases) {
  return row.findIndex(v => matches(v, aliases));
}

function periodFromRows(rows) {
  for (const row of rows.slice(0, 12)) {
    for (const value of row.slice(0, 8)) {
      const text = cell(value);

      const match = text.match(
        /(?:период|за период)[^\d]*?(\d{1,2}\.\d{1,2}\.\d{4})\s*(?:по|[-–—])\s*(\d{1,2}\.\d{1,2}\.\d{4})/i
      ) || text.match(
        /с\s+(\d{1,2}\.\d{1,2}\.\d{4})\s+по\s+(\d{1,2}\.\d{1,2}\.\d{4})/i
      );

      if (match) {
        const convert = s => {
          const [d, m, y] = s.split(".");
          return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
        };

        return {
          start: convert(match[1]),
          end: convert(match[2]),
          inclusiveEndConfirmed: false
        };
      }
    }
  }

  return null;
}

function numberedWeekday(value) {
  const text = norm(value)
    .replace(/^([1-7])\s*[.)-]\s*/, "");

  return dayIndex(text);
}

// iiko report: one weekday per row.
// Product code may be present only in the first row.

function detectWeekdayRows(rows) {
  const max = Math.min(rows.length, 35);

  for (let r = 0; r < max; r++) {
    const header = rows[r];

    const codeCol = header.findIndex(value =>
      /^(артикул элемента номенклатуры|iiko_code|iiko code)$/i
        .test(norm(value))
    );

    const nameCol = findColumn(
      header,
      NAME_ALIASES
    );

    const dayCol = header.findIndex(value =>
      /^(день недели|weekday|day of week)$/i
        .test(norm(value))
    );

    const quantityCol = header.findIndex(value =>
      /^(количество|кол-во|qty|quantity)$/i
        .test(norm(value))
    );

    if (
      codeCol < 0 ||
      nameCol < 0 ||
      dayCol < 0 ||
      quantityCol < 0
    ) {
      continue;
    }

    const sample = rows.slice(r + 1, r + 35);

    const dayRows = sample.filter(row =>
      numberedWeekday(row[dayCol]) >= 0
    ).length;

    if (dayRows < 2) continue;

    return {
      type: "weekday_rows",
      headerRow: r,
      dataStartRow: r + 1,
      codeCol,
      nameCol,
      dayCol,
      quantityCol,
      confidence: "high",
      requiresFullWeek: true
    };
  }

  return null;
}

function detectWeekly(rows) {
  const max = Math.min(rows.length, 35);

  for (let r = 0; r < max; r++) {
    const row = rows[r];

    const codeCol = findColumn(
      row,
      CODE_ALIASES
    );

    const nameCol = findColumn(
      row,
      NAME_ALIASES
    );

    if (codeCol < 0) continue;

    const days = {};

    row.forEach((value, index) => {
      const day = dayIndex(value);

      if (day >= 0) {
        days[DAYS[day]] = index;
      }
    });

    if (Object.keys(days).length === 7) {
      return {
        type: "weekly",
        headerRow: r,
        dataStartRow: r + 1,
        codeCol,
        nameCol,
        dayColumns: days,
        confidence: "high"
      };
    }
  }

  return null;
}

function detectDailyMatrix(rows, XLSX) {
  const max = Math.min(rows.length - 1, 35);

  for (let r = 0; r < max; r++) {
    const dateRow = rows[r];
    const headerRow = rows[r + 1];

    const codeCol = findColumn(
      headerRow,
      CODE_ALIASES
    );

    const nameCol = findColumn(
      headerRow,
      NAME_ALIASES
    );

    if (codeCol < 0 || nameCol < 0) {
      continue;
    }

    const dates = dateRow.map(
      v => parseDate(v, XLSX)
    );

    const columns = [];

    for (let c = 0; c < headerRow.length; c++) {
      const header = norm(headerRow[c]);

      if (![
        "количество",
        "кол-во",
        "qty",
        "quantity"
      ].includes(header)) {
        continue;
      }

      let date = null;

      for (let j = c; j >= 0; j--) {
        if (dates[j]) {
          date = dates[j];
          break;
        }
      }

      if (date && validISO(date)) {
        columns.push({
          column: c,
          date
        });
      }
    }

    if (columns.length >= 2) {
      return {
        type: "daily_matrix",
        headerRow: r + 1,
        dataStartRow: r + 2,
        codeCol,
        nameCol,
        dateColumns: columns,
        confidence:
          columns.length >= 7
            ? "high"
            : "medium"
      };
    }
  }

  return null;
}

function detectPeriodTotal(rows) {
  const max = Math.min(rows.length - 1, 35);

  for (let r = 0; r < max; r++) {
    const top = rows[r];
    const bottom = rows[r + 1];

    const codeCol = findColumn(
      bottom,
      CODE_ALIASES
    );

    const nameCol = findColumn(
      bottom,
      NAME_ALIASES
    );

    if (codeCol < 0 || nameCol < 0) {
      continue;
    }

    const realizationColumns = [];

    for (let c = 0; c < top.length; c++) {
      if (norm(top[c]).includes("реализац")) {
        realizationColumns.push(c);
      }
    }

    for (const c of realizationColumns) {
      for (
        let k = c;
        k < Math.min(c + 3, bottom.length);
        k++
      ) {
        const label = norm(bottom[k]);

        if ([
          "кол-во",
          "количество",
          "qty"
        ].includes(label)) {
          return {
            type: "period_total",
            headerRow: r + 1,
            dataStartRow: r + 2,
            codeCol,
            nameCol,
            quantityCol: k,
            confidence: "high",
            requiresPeriodConfirmation: true
          };
        }
      }
    }
  }

  return null;
}

function extractPreview(rows, detection) {
  const output = [];

  for (
    let r = detection.dataStartRow;
    r < rows.length && output.length < 5;
    r++
  ) {
    const row = rows[r];

    const code = cell(
      row[detection.codeCol]
    );

    const name = detection.nameCol >= 0
      ? cell(row[detection.nameCol])
      : "";

    if (!code) continue;

    if (/^(итого|всего|total)$/i.test(code)) {
      continue;
    }

    const item = {
      code,
      name,
      excelRow: r + 1
    };

    if (detection.type === "weekday_rows") {
      item.values = {
        day: row[detection.dayCol],
        quantity: row[detection.quantityCol]
      };
    }

    if (detection.type === "weekly") {
      item.values = Object.fromEntries(
        DAYS.map(day => [
          day,
          row[detection.dayColumns[day]] ?? null
        ])
      );
    }

    if (detection.type === "daily_matrix") {
      item.values = detection.dateColumns.map(d => ({
        date: d.date,
        quantity: row[d.column] ?? null
      }));
    }

    if (detection.type === "period_total") {
      item.quantity =
        row[detection.quantityCol] ?? null;
    }

    output.push(item);
  }

  return output;
}

export function detectUsageWorkbook(
  workbook,
  XLSX
) {
  const candidates = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];

    const rows = XLSX.utils.sheet_to_json(
      sheet,
      {
        header: 1,
        defval: null,
        blankrows: false,
        raw: true
      }
    );

    if (!rows.length) continue;

    const detection =
      detectWeekdayRows(rows) ||
      detectWeekly(rows) ||
      detectDailyMatrix(rows, XLSX) ||
      detectPeriodTotal(rows);

    if (!detection) continue;

    candidates.push({
      ...detection,
      sheetName,
      period: periodFromRows(rows),
      preview: extractPreview(rows, detection),
      rowCount: rows.length,
      rows
    });
  }

  if (!candidates.length) {
    return {
      success: false,
      message:
        "Формат не распознан. " +
        "Требуется сопоставление колонок.",
      candidates: []
    };
  }

  return {
    success: true,
    candidates,
    detectedTypes: [
      ...new Set(
        candidates.map(x => x.type)
      )
    ]
  };
}
