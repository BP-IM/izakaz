
/* ==========================================================
   IZAKAZ v0.3.0 — INVENTORY PRINT / PDF

   A4 landscape
   Cases / Sleeves / Units / Total
   Multiple entries per product
   ========================================================== */

"use strict";

const STATUSES = {
  in_progress: "В работе",
  completed: "Завершено",
  skipped: "Пропущено"
};

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatNumber(value) {
  if (value === null || value === undefined) {
    return "—";
  }

  return new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: 3
  }).format(Number(value));
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(`${value}T00:00:00Z`);

  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(date);
}

function numeric(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function aggregateItem(item, entries) {
  const relevant = entries.filter(
    entry => entry.session_item_id === item.id
  );

  if (!relevant.length) {
    return {
      counted: false,
      cases: null,
      sleeves: null,
      units: null,
      total: null,
      invalidPackaging: false
    };
  }

  let cases = 0;
  let sleeves = 0;
  let units = 0;

  let hasCases = false;
  let hasSleeves = false;
  let hasUnits = false;

  for (const entry of relevant) {
    if (numeric(entry.cases) !== null) {
      hasCases = true;
      cases += numeric(entry.cases);
    }

    if (numeric(entry.sleeves) !== null) {
      hasSleeves = true;
      sleeves += numeric(entry.sleeves);
    }

    if (numeric(entry.units) !== null) {
      hasUnits = true;
      units += numeric(entry.units);
    }
  }

  const perCase = numeric(item.units_per_case);
  const perSleeve = numeric(item.units_per_sleeve);

  const invalidPackaging =
    (cases > 0 && !(perCase > 0)) ||
    (sleeves > 0 && !(perSleeve > 0));

  const total = invalidPackaging
    ? null
    : cases * (perCase || 0) +
      sleeves * (perSleeve || 0) +
      units;

  return {
    counted: true,
    cases: hasCases ? cases : null,
    sleeves: hasSleeves ? sleeves : null,
    units: hasUnits ? units : null,
    total,
    invalidPackaging
  };
}

function buildPrintHTML({
  restaurantName,
  session,
  items,
  entries
}) {
  const groups = new Map();

  for (const item of items) {
    const category =
      item.category_name_snapshot ||
      "Без категории";

    if (!groups.has(category)) {
      groups.set(category, []);
    }

    groups.get(category).push(item);
  }

  let counted = 0;
  let missing = 0;
  let invalid = 0;
  let tableRows = "";

  for (const [category, products] of groups) {
    tableRows += `
      <tr class="category-row">
        <td colspan="6">
          ${escapeHTML(category)}
        </td>
      </tr>
    `;

    for (const item of products) {
      const result = aggregateItem(
        item,
        entries
      );

      if (result.counted) counted++;
      else missing++;

      if (result.invalidPackaging) invalid++;

      const totalText = !result.counted
        ? "—"
        : result.invalidPackaging
          ? "Нет коэффициента"
          : `${formatNumber(result.total)} ${escapeHTML(
              item.unit_snapshot || "ед."
            )}`;

      tableRows += `
        <tr>
          <td class="product-cell">
            <strong>
              ${escapeHTML(item.product_name_snapshot)}
            </strong>
            <small>
              ${escapeHTML(item.iiko_code_snapshot || "")}
            </small>
          </td>

          <td class="number-cell">
            ${formatNumber(result.cases)}
          </td>

          <td class="number-cell">
            ${formatNumber(result.sleeves)}
          </td>

          <td class="number-cell">
            ${formatNumber(result.units)}
          </td>

          <td class="number-cell total-cell">
            ${totalText}
          </td>

          <td class="status-cell">
            ${result.counted
              ? "Заполнено"
              : "Не заполнено"}
          </td>
        </tr>
      `;
    }
  }

  const status =
    STATUSES[session.status] ||
    session.status;

  const generatedAt = new Date()
    .toLocaleString("ru-RU", {
      timeZone: "Asia/Almaty"
    });

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">

  <title>
    Инвентаризация ${escapeHTML(session.count_date)}
  </title>

  <style>
    @page {
      size: A4 landscape;
      margin: 12mm;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      font-family: Arial, Helvetica, sans-serif;
      color: #17212f;
      font-size: 10px;
    }

    .header {
      padding-bottom: 14px;
      margin-bottom: 17px;
      border-bottom: 2px solid #17212f;
    }

    h1 {
      font-size: 21px;
      margin: 0 0 8px;
    }

    .restaurant {
      font-size: 13px;
      font-weight: bold;
    }

    .subtitle {
      margin-top: 6px;
      color: #5d6674;
      font-size: 10px;
    }

    .stats {
      display: flex;
      gap: 10px;
      margin-bottom: 17px;
    }

    .stat {
      flex: 1;
      border: 1px solid #d9dfe7;
      padding: 11px;
      border-radius: 6px;
    }

    .stat-label {
      font-size: 9px;
      color: #697386;
    }

    .stat-value {
      margin-top: 5px;
      font-size: 15px;
      font-weight: bold;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    th {
      background: #eef1f5;
      text-align: left;
      padding: 9px 7px;
      border: 1px solid #d9dfe7;
      font-size: 10px;
    }

    td {
      padding: 8px 7px;
      border: 1px solid #d9dfe7;
      vertical-align: middle;
      overflow-wrap: anywhere;
    }

    th:nth-child(1) { width: 39%; }
    th:nth-child(2) { width: 9%; }
    th:nth-child(3) { width: 9%; }
    th:nth-child(4) { width: 9%; }
    th:nth-child(5) { width: 22%; }
    th:nth-child(6) { width: 12%; }

    .number-cell {
      text-align: center;
      font-variant-numeric: tabular-nums;
    }

    .total-cell {
      font-weight: bold;
    }

    .status-cell {
      text-align: center;
      font-size: 9px;
    }

    .product-cell small {
      display: block;
      margin-top: 4px;
      color: #7a8491;
      font-size: 9px;
    }

    .category-row td {
      background: #e4e9ef;
      font-weight: bold;
      padding: 8px;
      font-size: 11px;
    }

    .category-row {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    thead {
      display: table-header-group;
    }

    .footer {
      margin-top: 20px;
      display: flex;
      justify-content: space-between;
      color: #697386;
      font-size: 9px;
    }

    .notice {
      margin-top: 12px;
      font-size: 10px;
      color: #6b7280;
    }

    .signatures {
      display: flex;
      justify-content: space-between;
      gap: 35px;
      margin-top: 30px;
      page-break-inside: avoid;
    }

    .signature {
      width: 45%;
      border-top: 1px solid #333;
      padding-top: 7px;
      color: #555;
    }

    @media print {
      body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }


/* ==========================================
   IZAKAZ INVENTORY — COMPACT A4 PORTRAIT
   ========================================== */

@page {
  size: A4 portrait;
  margin: 9mm;
}

body {
  font-family: Arial, Helvetica, sans-serif;
  font-size: 9px;
  line-height: 1.25;
}

.header {
  padding-bottom: 7px;
  margin-bottom: 9px;
  border-bottom: 1.5px solid #17212f;
}

h1 {
  font-size: 16px;
  margin: 0 0 4px;
}

.restaurant {
  font-size: 11px;
}

.subtitle {
  margin-top: 3px;
  font-size: 9px;
}

/* Compact summary */

.stats {
  gap: 6px;
  margin-bottom: 9px;
}

.stat {
  padding: 7px 8px;
  border-radius: 4px;
}

.stat-label {
  font-size: 8px;
}

.stat-value {
  margin-top: 3px;
  font-size: 12px;
}

/* Compact inventory table */

table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 8.5px;
}

th {
  padding: 6px 4px;
  font-size: 8px;
  line-height: 1.2;
}

td {
  padding: 5px 4px;
  line-height: 1.2;
}

/* 6 columns */

th:nth-child(1) {
  width: 35%;
}

th:nth-child(2) {
  width: 9%;
}

th:nth-child(3) {
  width: 9%;
}

th:nth-child(4) {
  width: 9%;
}

th:nth-child(5) {
  width: 23%;
}

th:nth-child(6) {
  width: 15%;
}

.product-cell strong {
  font-size: 8.5px;
  font-weight: 600;
}

.product-cell small {
  font-size: 7.5px;
  margin-top: 2px;
}

.category-row td {
  padding: 5px 6px;
  font-size: 9px;
}

.status-cell {
  font-size: 8px;
}

.number-cell,
.total-cell {
  font-variant-numeric: tabular-nums;
}

/* Footer and signatures */

.notice {
  margin-top: 8px;
  font-size: 8px;
}

.signatures {
  gap: 20px;
  margin-top: 18px;
}

.signature {
  padding-top: 5px;
  font-size: 8px;
}

.footer {
  margin-top: 10px;
  font-size: 8px;
}

/* Printing */

thead {
  display: table-header-group;
}

tr,
.category-row,
.signatures {
  break-inside: avoid;
  page-break-inside: avoid;
}

@media print {
  body {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}

  </style>
</head>

<body>
  <header class="header">
    <h1>Инвентаризация</h1>

    <div class="restaurant">
      ${escapeHTML(restaurantName || "Ресторан")}
    </div>

    <div class="subtitle">
      Дата: ${escapeHTML(formatDate(session.count_date))}
      &nbsp; | &nbsp;
      Статус: ${escapeHTML(status)}
    </div>
  </header>

  <section class="stats">
    <div class="stat">
      <div class="stat-label">Всего товаров</div>
      <div class="stat-value">${items.length}</div>
    </div>

    <div class="stat">
      <div class="stat-label">Подсчитано</div>
      <div class="stat-value">${counted}</div>
    </div>

    <div class="stat">
      <div class="stat-label">Не заполнено</div>
      <div class="stat-value">${missing}</div>
    </div>

    <div class="stat">
      <div class="stat-label">Статус</div>
      <div class="stat-value">${escapeHTML(status)}</div>
    </div>
  </section>

  <table>
    <thead>
      <tr>
        <th>Товар / IIKO</th>
        <th>Кейс</th>
        <th>Сливс</th>
        <th>Штук</th>
        <th>Общее кол-во</th>
        <th>Подсчёт</th>
      </tr>
    </thead>

    <tbody>
      ${tableRows}
    </tbody>
  </table>

  ${invalid > 0 ? `
    <p class="notice">
      Внимание: у ${invalid} позиций отсутствуют
      необходимые коэффициенты упаковки.
      Итоговое количество для них не рассчитано.
    </p>
  ` : ""}

  <div class="signatures">
    <div class="signature">Подсчёт выполнил</div>
    <div class="signature">Проверил</div>
  </div>

  <footer class="footer">
    <span>IZAKAZ — Restaurant Inventory</span>
    <span>Сформировано: ${escapeHTML(generatedAt)}</span>
  </footer>
</body>
</html>`;
}

export async function printInventory({
  service,
  sessionId,
  restaurantName
}) {
  if (!service || !sessionId) {
    throw new Error(
      "InventoryPrint: missing service or sessionId"
    );
  }

  // Open immediately from button click to reduce
  // popup blocking after asynchronous operations.
  const printWindow = window.open(
    "",
    "_blank"
  );

  if (!printWindow) {
    throw new Error(
      "Браузер заблокировал окно печати. " +
      "Разрешите всплывающие окна для сайта."
    );
  }

  try {
    printWindow.document.title =
      "Подготовка инвентаризации";

    printWindow.document.body.textContent =
      "Подготовка документа...";

    const [session, items, entries] =
      await Promise.all([
        service.getSession(sessionId),
        service.getItems(sessionId),
        service.getEntries(sessionId)
      ]);

    const html = buildPrintHTML({
      restaurantName,
      session,
      items,
      entries
    });

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();

    if (printWindow.closed) return;

    printWindow.focus();

    // Let the browser finish layout before printing.
    await new Promise(resolve => {
      if (printWindow.document.readyState === "complete") {
        resolve();
      } else {
        printWindow.addEventListener(
          "load",
          resolve,
          { once: true }
        );
      }
    });

    if (!printWindow.closed) {
      printWindow.print();
    }

  } catch (error) {
    if (!printWindow.closed) {
      printWindow.document.body.textContent =
        "Ошибка подготовки документа: " +
        error.message;
    }

    throw error;
  }
}
