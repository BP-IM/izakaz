
/* ==========================================================
   IZAKAZ v0.3.0
   8.4.4.4.3 — Smart Excel / CSV Import & Export
   ========================================================== */

import { detectUsageWorkbook } from
  "./usage-import/usage-smart-detector.js";

import { createProductMatcher } from
  "./usage-import/product-matcher.js";

import { calculateUsage, DAYS } from
  "./usage-import/usage-calculator.js";

const HEADERS = ["iiko_code", "name", ...DAYS];

const XLSX_URL =
  "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";

let xlsxPromise = null;

function loadXLSX() {
  if (window.XLSX) {
    return Promise.resolve(window.XLSX);
  }

  if (!xlsxPromise) {
    xlsxPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");

      script.src = XLSX_URL;
      script.async = true;

      script.onload = () =>
        window.XLSX
          ? resolve(window.XLSX)
          : reject(
              new Error("Библиотека XLSX недоступна")
            );

      script.onerror = () =>
        reject(
          new Error("Не удалось загрузить XLSX")
        );

      document.head.appendChild(script);
    }).catch(error => {
      xlsxPromise = null;
      throw error;
    });
  }

  return xlsxPromise;
}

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

function sameValue(a, b) {
  const emptyA =
    a === null ||
    a === undefined ||
    a === "";

  const emptyB =
    b === null ||
    b === undefined ||
    b === "";

  if (emptyA && emptyB) {
    return true;
  }

  if (emptyA || emptyB) {
    return false;
  }

  return Number(a) === Number(b);
}

function safeCsv(value) {
  let text = String(value ?? "");

  if (/^\s*[=+\-@\t\r]/.test(text)) {
    text = "'" + text;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;

  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 3000);
}

function exportRows(products) {
  return [
    HEADERS,

    ...products.map(product => [
      product.code,
      product.name,

      ...DAYS.map(day => {
        const value = product.week[day];

        return (
          value === null ||
          value === "" ||
          value === undefined
        )
          ? ""
          : Number(
              String(value).replace(",", ".")
            );
      })
    ])
  ];
}

// Match only by iiko_code.
// The catalog is taken from the logged-in restaurant.

function createReport(
  candidate,
  calculated,
  catalog
) {
  const matcher = createProductMatcher(catalog);

  const matched = [];
  const skipped = [];
  const errors = [];

  const seen = new Set();
  const inFile = new Set();

  let unchangedCount = 0;

  for (const item of calculated.calculated) {
    const match = matcher.match(
      item.code,
      item.excelName
    );

    if (
      match.status === "not_found" ||
      match.status === "missing_code"
    ) {
      // Excel-only products are intentionally ignored.
      skipped.push({
        code: item.code,
        name: item.excelName,
        reason: match.status
      });

      continue;
    }

    if (match.status !== "matched") {
      errors.push({
        code: item.code,
        message:
          `Неоднозначный код: ${match.status}`
      });

      continue;
    }

    inFile.add(match.productId);

    if (seen.has(match.productId)) {
      errors.push({
        code: item.code,
        message:
          "Повторный код товара в файле"
      });

      continue;
    }

    seen.add(match.productId);

    const product = match.product;
    const week = {};
    const changes = [];

    let hasAnyValue = false;
    let invalid = false;

    for (const day of DAYS) {
      const value = item.week[day];

      if (
        value !== null &&
        value !== undefined
      ) {
        hasAnyValue = true;
      }

      if (
        value !== null &&
        value !== undefined &&
        (
          !Number.isFinite(Number(value)) ||
          Number(value) < 0 ||
          Number(value) >= 10000000000
        )
      ) {
        invalid = true;
      }

      // weekday_rows: missing weekdays are already 0.
      // Other formats: null keeps the current value.

      const next =
        value === null ||
        value === undefined
          ? product.week[day] ?? null
          : value;

      week[day] = next;

      if (!sameValue(product.week[day], next)) {
        changes.push(day);
      }
    }

    if (invalid) {
      errors.push({
        code: item.code,
        message: "Недопустимое количество"
      });

      continue;
    }

    if (!hasAnyValue) {
      skipped.push({
        code: item.code,
        name: item.excelName,
        reason: "no_data"
      });

      continue;
    }

    if (!changes.length) {
      unchangedCount++;
      continue;
    }

    matched.push({
      productId: match.productId,
      code: item.code,
      name: product.name,
      excelName: item.excelName,
      nameDifferent: match.nameDifferent,
      week,
      changes,
      included: true
    });
  }

  // Ignore calculation errors for products
  // that are absent from the restaurant catalog.
  // Assigned products' errors remain blocking.

  for (const issue of calculated.errors) {
    const match = matcher.match(issue.code);

    if (
      match.status === "matched" ||
      match.status === "ambiguous"
    ) {
      errors.push(issue);
    }
  }

  // Products assigned to the restaurant
  // but absent from the Excel file.

  const missingProducts = catalog
    .filter(product => !inFile.has(product.id))
    .map(product => ({
      id: product.id,
      code: product.code,
      name: product.name
    }));

  return {
    type: candidate.type,
    sheetName: candidate.sheetName,

    matched,
    skipped,
    errors,
    missingProducts,

    calculatedCount: calculated.count,
    unchangedCount,
    duplicateCatalogCodes: matcher.duplicateCodes
  };
}

export function installUsageFileTools({
  container,
  signal,
  getSnapshot,
  applyImportedRows,
  toast
}) {
  const $ = id =>
    container.querySelector("#" + id);

  const ui = {
    importBtn: $("rsUsageImport"),
    exportXlsx: $("rsUsageExportXlsx"),
    exportCsv: $("rsUsageExportCsv"),

    file: $("rsUsageFile"),

    preview: $("rsUsageImportPreview"),
    summary: $("rsUsageImportSummary"),
    issues: $("rsUsageImportIssues"),

    cancel: $("rsUsageImportCancel"),
    apply: $("rsUsageImportApply")
  };

  if (Object.values(ui).some(value => !value)) {
    throw new Error(
      "Smart Import: элементы UI не найдены"
    );
  }

  let disposed = false;
  let busy = false;
  let report = null;
  let importVersion = 0;

  function notify(
    message,
    type = "success"
  ) {
    if (!disposed) {
      toast(message, type);
    }
  }

  function setBusy(value) {
    busy = value;

    for (const button of [
      ui.importBtn,
      ui.exportXlsx,
      ui.exportCsv
    ]) {
      button.disabled = value;
    }

    ui.apply.disabled =
      value ||
      !report ||
      report.errors.length > 0 ||
      !report.matched.some(row => row.included);
  }

  function clearPreview() {
    importVersion++;

    report = null;

    ui.preview.hidden = true;
    ui.summary.textContent = "";
    ui.issues.replaceChildren();

    ui.file.value = "";
    ui.apply.disabled = true;
  }

  // ========================================================
  // EXPORT
  // ========================================================

  async function exportFile(type) {
    if (busy || disposed) return;

    setBusy(true);

    try {
      const products = getSnapshot();
      const rows = exportRows(products);

      const date = new Date()
        .toISOString()
        .slice(0, 10);

      const filename =
        `izakaz-realization-${date}`;

      if (type === "csv") {
        const csv = rows
          .map(row =>
            row.map(safeCsv).join(";")
          )
          .join("\r\n");

        download(
          new Blob(
            ["\uFEFF", csv],
            {
              type: "text/csv;charset=utf-8"
            }
          ),
          filename + ".csv"
        );

      } else {
        const XLSX = await loadXLSX();

        if (disposed) return;

        const sheet =
          XLSX.utils.aoa_to_sheet(rows);

        sheet["!cols"] = [
          { wch: 22 },
          { wch: 52 },
          ...DAYS.map(() => ({
            wch: 13
          }))
        ];

        // Preserve leading zeroes in iiko codes.

        for (
          let r = 2;
          r <= rows.length;
          r++
        ) {
          const address = `A${r}`;

          if (sheet[address]) {
            sheet[address].t = "s";

            sheet[address].v = String(
              rows[r - 1][0] ?? ""
            );
          }
        }

        const workbook =
          XLSX.utils.book_new();

        XLSX.utils.book_append_sheet(
          workbook,
          sheet,
          "Realization"
        );

        XLSX.writeFile(
          workbook,
          filename + ".xlsx"
        );
      }

      notify(
        `Экспортировано: ${products.length} товаров`
      );

    } catch (error) {
      console.error(
        "Smart Export:",
        error
      );

      notify(
        error.message,
        "error"
      );

    } finally {
      if (!disposed) {
        setBusy(false);
      }
    }
  }

  // ========================================================
  // PREVIEW
  // ========================================================

  function addText(
    message,
    className = ""
  ) {
    const p = el(
      "p",
      className,
      message
    );

    ui.issues.appendChild(p);
  }

  function renderPreview() {
    if (!report || disposed) return;

    const selectedCount =
      report.matched.filter(
        row => row.included
      ).length;

    ui.preview.hidden = false;
    ui.issues.replaceChildren();

    ui.summary.textContent =
      `Формат: ${report.type} · ` +
      `Лист: ${report.sheetName} · ` +
      `Найдено изменений: ${report.matched.length} · ` +
      `Выбрано: ${selectedCount} · ` +
      `Нет в Excel: ${report.missingProducts.length} · ` +
      `Игнорировано из Excel: ${report.skipped.length} · ` +
      `Ошибок: ${report.errors.length}`;

    if (report.type === "period_total") {
      addText(
        "Внимание: по периодическому отчёту " +
        "одинаковый средний расход предлагается " +
        "для всех 7 дней."
      );
    }

    if (report.errors.length) {
      addText(
        "Обнаружены ошибки. Применение заблокировано.",
        "rs-usage-import-warning"
      );

      for (
        const issue of report.errors.slice(0, 12)
      ) {
        addText(
          `${issue.code || "—"}: ${issue.message}`
        );
      }
    }

    // Products absent from Excel.
    // These remain available for manual editing.

    if (report.missingProducts.length) {
      addText(
        `Позиции IZAKAZ, отсутствующие в Excel: ` +
        `${report.missingProducts.length}. ` +
        "Они не изменяются — заполните их вручную " +
        "в таблице реализации."
      );

      const missingList = el(
        "div",
        "rs-smart-import-list"
      );

      for (
        const product of report.missingProducts
      ) {
        const line = el(
          "div",
          "rs-smart-import-item"
        );

        const info = el(
          "div",
          "rs-smart-import-info"
        );

        info.append(
          el(
            "strong",
            "",
            product.name
          ),

          el(
            "span",
            "",
            product.code || "Без iiko_code"
          )
        );

        line.append(info);
        missingList.append(line);
      }

      ui.issues.appendChild(missingList);
    }

    // Excel-only products do not block import.

    if (report.skipped.length) {
      addText(
        `Игнорировано из Excel (нет в ассортименте): ` +
        `${report.skipped.length}`
      );
    }

    if (report.matched.length) {
      const list = el(
        "div",
        "rs-smart-import-list"
      );

      const heading = el(
        "div",
        "rs-smart-import-heading"
      );

      heading.append(
        el(
          "strong",
          "",
          "Изменяемые товары"
        ),

        el(
          "span",
          "",
          "Выберите нужные"
        )
      );

      list.append(heading);

      for (const item of report.matched) {
        const line = el(
          "label",
          "rs-smart-import-item"
        );

        const checkbox =
          el("input");

        checkbox.type = "checkbox";
        checkbox.checked = item.included;

        checkbox.addEventListener(
          "change",
          () => {
            item.included =
              checkbox.checked;

            const count =
              report.matched.filter(
                row => row.included
              ).length;

            ui.apply.disabled =
              busy ||
              !!report.errors.length ||
              count === 0;

            ui.summary.textContent =
              `Найдено изменений: ${report.matched.length} · ` +
              `Выбрано: ${count} · ` +
              `Нет в Excel: ${report.missingProducts.length} · ` +
              `Игнорировано из Excel: ${report.skipped.length} · ` +
              `Ошибок: ${report.errors.length}`;
          },
          { signal }
        );

        const info = el(
          "div",
          "rs-smart-import-info"
        );

        info.append(
          el(
            "strong",
            "",
            item.name
          ),

          el(
            "span",
            "",
            `${item.code} · ` +
            `Изменено дней: ${item.changes.length}`
          )
        );

        line.append(
          checkbox,
          info
        );

        list.append(line);
      }

      ui.issues.appendChild(list);
    }

    ui.apply.disabled =
      busy ||
      !!report.errors.length ||
      !report.matched.some(
        row => row.included
      );
  }

  // ========================================================
  // SHARED PERIOD MODAL
  // ========================================================

  function askPeriodDays(periodText) {
    return new Promise(resolve => {
      const shared =
        window.RestaurantUI;

      let settled = false;

      function finish(value) {
        if (settled) return;

        settled = true;
        resolve(value);
      }

      const content =
        document.createElement("div");

      const body =
        document.createElement("div");

      body.className =
        "ui-modal-body";

      const description =
        document.createElement("p");

      description.className =
        "ui-modal-message";

      description.textContent =
        `Период отчёта: ${periodText}`;

      const field =
        document.createElement("div");

      field.className =
        "usage-period-field";

      const label =
        document.createElement("label");

      const input =
        document.createElement("input");

      input.id = "usagePeriodDays";

      label.htmlFor = input.id;

      label.textContent =
        "Количество дней реализации";

      input.className = "ui-input";
      input.type = "number";
      input.min = "1";
      input.max = "366";
      input.step = "1";

      input.placeholder =
        "Введите количество дней";

      input.required = true;

      field.append(
        label,
        input
      );

      const hint =
        document.createElement("p");

      hint.className =
        "ui-modal-message";

      hint.textContent =
        "Укажите фактическое количество дней, " +
        "учитывая включение конечной даты в отчёт.";

      const error =
        document.createElement("p");

      error.className =
        "usage-period-error";

      error.setAttribute(
        "role",
        "alert"
      );

      error.hidden = true;

      body.append(
        description,
        field,
        hint,
        error
      );

      const footer =
        document.createElement("div");

      footer.className =
        "ui-modal-footer";

      const cancel = shared.button(
        "Отмена",
        "secondary"
      );

      const confirm = shared.button(
        "Продолжить",
        "primary"
      );

      footer.append(
        cancel,
        confirm
      );

      content.append(
        body,
        footer
      );

      const modal = shared.openModal({
        title: "Период реализации",
        subtitle:
          "Подтверждение количества дней",
        content,

        onClose: () => finish(null)
      });

      cancel.addEventListener(
        "click",
        () => {
          modal.close();
        }
      );

      confirm.addEventListener(
        "click",
        () => {
          const raw =
            input.value.trim();

          const days = Number(raw);

          if (
            !raw ||
            !Number.isInteger(days) ||
            days < 1 ||
            days > 366
          ) {
            error.textContent =
              "Введите целое число от 1 до 366.";

            error.hidden = false;
            input.focus();

            return;
          }

          finish(days);
          modal.close();
        }
      );

      input.addEventListener(
        "input",
        () => {
          error.hidden = true;
        }
      );

      input.addEventListener(
        "keydown",
        event => {
          if (event.key === "Enter") {
            event.preventDefault();
            confirm.click();
          }
        }
      );
    });
  }

  // ========================================================
  // IMPORT FILE
  // ========================================================

  async function importFile(file) {
    if (!file || busy || disposed) {
      return;
    }

    clearPreview();

    const currentVersion =
      importVersion;

    setBusy(true);

    try {
      if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
        throw new Error(
          "Поддерживаются XLSX, XLS и CSV"
        );
      }

      if (
        file.size >
        5 * 1024 * 1024
      ) {
        throw new Error(
          "Файл превышает 5 МБ"
        );
      }

      const XLSX = await loadXLSX();

      if (
        disposed ||
        currentVersion !== importVersion
      ) {
        return;
      }

      const workbook = XLSX.read(
        await file.arrayBuffer(),
        {
          type: "array",
          cellDates: false
        }
      );

      const detection =
        detectUsageWorkbook(
          workbook,
          XLSX
        );

      if (!detection.success) {
        throw new Error(
          detection.message ||
          "Не удалось определить формат отчёта"
        );
      }

      const candidate =
        detection.candidates[0];

      const options = {
        signMode:
          candidate.type === "weekly"
            ? "positive"
            : "negative"
      };

      if (
        candidate.type === "period_total"
      ) {
        const periodText =
          candidate.period
            ? `${candidate.period.start} — ${candidate.period.end}`
            : "период не определён";

        const days =
          await askPeriodDays(
            periodText
          );

        if (days === null) {
          clearPreview();
          return;
        }

        options.periodDays = days;
      }

      const calculated =
        calculateUsage(
          candidate,
          options
        );

      if (!calculated.count) {
        throw new Error(
          "В файле не найдено данных реализации"
        );
      }

      report = createReport(
        candidate,
        calculated,
        getSnapshot()
      );

      if (
        disposed ||
        currentVersion !== importVersion
      ) {
        return;
      }

      renderPreview();

      notify(
        `Файл обработан: ${report.matched.length} изменений, ` +
        `${report.missingProducts.length} позиций нет в Excel.`
      );

    } catch (error) {
      console.error(
        "Smart Import:",
        error
      );

      clearPreview();

      notify(
        error.message,
        "error"
      );

    } finally {
      if (!disposed) {
        setBusy(false);
      }
    }
  }

  // ========================================================
  // APPLY TO TABLE
  // ========================================================

  async function applyPreview() {
    if (
      !report ||
      busy ||
      disposed ||
      report.errors.length
    ) {
      return;
    }

    const currentReport = report;

    const selected =
      currentReport.matched.filter(
        item => item.included
      );

    if (!selected.length) {
      return;
    }

    const confirmed =
      await window.RestaurantUI.confirm({
        title: "Подтверждение импорта",

        message:
          `Применить реализацию для ${selected.length} товаров? ` +
          "Изменения появятся в таблице. " +
          "Для записи в Supabase необходимо отдельно " +
          "нажать «Сохранить изменения».",

        confirmText: "Применить",
        cancelText: "Отмена"
      });

    if (
      !confirmed ||
      disposed ||
      busy ||
      report !== currentReport ||
      currentReport.errors.length
    ) {
      return;
    }

    const selectedIds = new Set(
      selected.map(
        item => item.productId
      )
    );

    const validSelection =
      currentReport.matched.filter(
        item =>
          item.included &&
          selectedIds.has(
            item.productId
          )
      );

    if (!validSelection.length) {
      return;
    }

    applyImportedRows(
      validSelection.map(
        item => ({
          productId: item.productId,
          week: item.week
        })
      )
    );

    clearPreview();

    notify(
      `Применено к таблице: ${validSelection.length}. ` +
      "Теперь сохраните изменения."
    );
  }

  // ========================================================
  // EVENTS
  // ========================================================

  ui.importBtn.addEventListener(
    "click",
    () => {
      if (!busy) {
        ui.file.click();
      }
    },
    { signal }
  );

  ui.file.addEventListener(
    "change",
    () => {
      importFile(
        ui.file.files?.[0]
      );
    },
    { signal }
  );

  ui.exportXlsx.addEventListener(
    "click",
    () => {
      exportFile("xlsx");
    },
    { signal }
  );

  ui.exportCsv.addEventListener(
    "click",
    () => {
      exportFile("csv");
    },
    { signal }
  );

  ui.cancel.addEventListener(
    "click",
    clearPreview,
    { signal }
  );

  ui.apply.addEventListener(
    "click",
    applyPreview,
    { signal }
  );

  return {
    cleanup() {
      disposed = true;
      importVersion++;

      report = null;
    }
  };
}
