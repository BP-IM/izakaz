
/* ==========================================================
   IZAKAZ v0.3.0
   Base Weekly Usage + Persistent Product Coefficients
   ========================================================== */

import { installUsageFileTools } from "./usage-import.js";

const DAYS = [
  "monday", "tuesday", "wednesday", "thursday",
  "friday", "saturday", "sunday"
];

const PAGE_SIZE = 20;
const FETCH_SIZE = 500;
const RPC_LIMIT = 200;

const COEFFICIENT_DEFAULT = "1.0000";

function chunks(items, size) {
  const result = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

async function readAll(db, table, columns, configure) {
  const result = [];

  for (let offset = 0; ; offset += FETCH_SIZE) {
    let query = db.from(table)
      .select(columns)
      .range(offset, offset + FETCH_SIZE - 1);

    if (configure) query = configure(query);

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    result.push(...rows);

    if (rows.length < FETCH_SIZE) break;
  }

  return result;
}

async function readByIds(db, table, columns, ids) {
  if (!ids.length) return [];

  const result = [];
  for (const part of chunks(ids, 150)) {
    result.push(...await readAll(
      db, table, columns,
      q => q.in("id", part).order("id")
    ));
  }
  return result;
}

function node(tag, className = "", text = null) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== null) element.textContent = String(text);
  return element;
}

function normalized(value) {
  const text = String(value ?? "")
    .trim()
    .replace(",", ".");

  return text || null;
}

function isValidNumber(value) {
  const text = normalized(value);
  if (text === null) return true;
  return /^\d{1,10}(?:\.\d{1,4})?$/.test(text);
}

function isValidCoefficient(value) {
  const text = normalized(value);

  if (!text || !/^\d{1,2}(?:\.\d{1,4})?$/.test(text)) {
    return false;
  }

  const number = Number(text);
  return Number.isFinite(number) &&
    number >= 0 &&
    number <= 10;
}

function sameValue(a, b) {
  const x = normalized(a);
  const y = normalized(b);

  if (x === null || y === null) return x === y;
  return Number(x) === Number(y);
}

function round4(value) {
  return Math.round(
    (value + Number.EPSILON) * 10000
  ) / 10000;
}

function formatNumber(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  return String(round4(Number(value)));
}

function emptyWeek() {
  return Object.fromEntries(
    DAYS.map(day => [day, null])
  );
}

function calculateWeek(week, coefficient) {
  const factor = Number(coefficient);

  return Object.fromEntries(DAYS.map(day => {
    const base = normalized(week[day]);

    return [
      day,
      base === null || !Number.isFinite(factor)
        ? null
        : round4(Number(base) * factor)
    ];
  }));
}

export function mountSettingsUsage(ctx) {
  const { container, db, restaurantId } = ctx;
  const ui = window.RestaurantUI;
  const $ = selector => container.querySelector(selector);

  const el = {
    refresh: $("#rsUsageRefresh"),
    search: $("#rsUsageSearch"),
    category: $("#rsUsageCategory"),
    status: $("#rsUsageStatus"),
    total: $("#rsUsageTotal"),
    filled: $("#rsUsageFilled"),
    missing: $("#rsUsageMissing"),
    count: $("#rsUsageCount"),
    dirty: $("#rsUsageDirty"),
    save: $("#rsUsageSave"),
    error: $("#rsUsageError"),
    body: $("#rsUsageBody"),
    prev: $("#rsUsagePrev"),
    next: $("#rsUsageNext"),
    page: $("#rsUsagePage")
  };

  if (Object.values(el).some(x => !x)) {
    throw new Error(
      "Не найдены элементы интерфейса реализации"
    );
  }

  const controller = new AbortController();

  let products = [];
  let categories = [];
  let filtered = [];
  let page = 1;

  let loading = false;
  let saving = false;
  let disposed = false;
  let version = 0;

  // Base usage stored in product_weekly_usage.
  let original = new Map();
  let drafts = new Map();

  // Coefficients stored separately.
  let originalCoefficients = new Map();
  let coefficientDrafts = new Map();

  // Values typed in coefficient fields but not yet applied.
  let coefficientInputs = new Map();

  function alive() {
    return !disposed &&
      !ctx.signal?.aborted &&
      container.isConnected;
  }

  function showError(message = "") {
    el.error.textContent = message;
    el.error.hidden = !message;
  }

  function originalWeek(id) {
    return original.get(id) || emptyWeek();
  }

  function currentWeek(id) {
    return drafts.get(id) ||
      originalWeek(id);
  }

  function originalCoefficient(id) {
    return originalCoefficients.get(id) ||
      COEFFICIENT_DEFAULT;
  }

  function currentCoefficient(id) {
    return coefficientDrafts.get(id) ??
      originalCoefficient(id);
  }

  function changedDays(id) {
    const before = originalWeek(id);
    const after = currentWeek(id);

    return DAYS.filter(day =>
      !sameValue(before[day], after[day])
    );
  }

  function baseChanged(id) {
    return changedDays(id).length > 0;
  }

  function coefficientChanged(id) {
    return !sameValue(
      currentCoefficient(id),
      originalCoefficient(id)
    );
  }

  function dirtyBaseIds() {
    return [...drafts.keys()].filter(baseChanged);
  }

  function dirtyCoefficientIds() {
    return [...coefficientDrafts.keys()]
      .filter(coefficientChanged);
  }

  function allDirtyIds() {
    return [...new Set([
      ...dirtyBaseIds(),
      ...dirtyCoefficientIds()
    ])];
  }

  function completeWeek(id) {
    return DAYS.every(day => {
      const value = normalized(currentWeek(id)[day]);
      return value !== null && isValidNumber(value);
    });
  }

  function setBaseWeek(id, week) {
    const next = {};

    for (const day of DAYS) {
      const value = week[day];
      next[day] = value === null ||
        value === undefined || value === ""
        ? null
        : String(value);
    }

    const before = originalWeek(id);

    if (DAYS.every(day =>
      sameValue(next[day], before[day])
    )) {
      drafts.delete(id);
    } else {
      drafts.set(id, next);
    }
  }

  function setCoefficient(id, value) {
    if (!isValidCoefficient(value)) return false;

    const normalizedFactor =
      String(round4(Number(normalized(value))));

    if (sameValue(
      normalizedFactor,
      originalCoefficient(id)
    )) {
      coefficientDrafts.delete(id);
    } else {
      coefficientDrafts.set(id, normalizedFactor);
    }

    coefficientInputs.delete(id);
    return true;
  }

  // Export/import works ONLY with base realization.
  // Coefficients must never be applied twice.

  function getExportSnapshot() {
    return products.map(product => ({
      id: product.id,
      code: product.code,
      name: product.name,
      week: { ...currentWeek(product.id) }
    }));
  }

  function applyImportedRows(rows) {
    const knownIds = new Set(products.map(p => p.id));

    for (const row of rows) {
      if (!knownIds.has(row.productId)) continue;
      setBaseWeek(row.productId, row.week);
    }

    updateStats();
    applyFilters(false);
  }

  function updateStats() {
    const filled = products.filter(p =>
      completeWeek(p.id)
    ).length;

    el.total.textContent = products.length;
    el.filled.textContent = filled;
    el.missing.textContent = products.length - filled;
  }

  function updateActions() {
    const count = allDirtyIds().length;

    el.dirty.textContent = `Изменений: ${count}`;
    el.dirty.dataset.count = String(count);

    el.save.disabled =
      loading || saving || count === 0;

    el.save.textContent = saving
      ? "Сохранение..."
      : `Сохранить изменения${count ? ` (${count})` : ""}`;

    el.refresh.disabled = loading || saving;
    el.search.disabled = loading || saving;
    el.category.disabled = loading || saving;
    el.status.disabled = loading || saving;
  }

  function updateCategories() {
    const selected = el.category.value;

    el.category.replaceChildren(
      new Option("Все категории", "all")
    );

    const used = new Set(
      products.map(p => p.categoryId)
    );

    const sorted = categories
      .filter(c => used.has(c.id))
      .sort((a, b) =>
        (a.sort_order ?? 9999) -
        (b.sort_order ?? 9999) ||
        a.name.localeCompare(b.name, "ru")
      );

    for (const category of sorted) {
      el.category.add(
        new Option(category.name, category.id)
      );
    }

    if ([...el.category.options]
      .some(o => o.value === selected)) {
      el.category.value = selected;
    }
  }

  function makeCoefficientCell(product, tr) {
    const td = node("td", "rs-usage-coeff-cell");
    const wrap = node("div", "rs-usage-coeff-wrap");

    const input = node(
      "input",
      "ui-input rs-usage-coeff-input"
    );

    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.value = coefficientInputs.get(product.id) ??
      formatNumber(currentCoefficient(product.id));
    input.disabled = loading || saving;

    input.setAttribute(
      "aria-label",
      `Коэффициент ${product.name}`
    );

    const button = ui.button("Применить", "outline");
    button.classList.add("btn-sm", "rs-usage-coeff-apply");
    button.disabled = loading || saving;

    input.addEventListener("input", () => {
      coefficientInputs.set(product.id, input.value);

      input.classList.toggle(
        "is-invalid",
        !isValidCoefficient(input.value)
      );

      button.disabled = !isValidCoefficient(input.value) ||
        loading || saving;
    }, { signal: controller.signal });

    const apply = () => {
      if (!setCoefficient(product.id, input.value)) {
        input.classList.add("is-invalid");
        ui.toast(
          "Коэффициент должен быть от 0 до 10",
          "error"
        );
        return;
      }

      renderTable();
    };

    button.addEventListener(
      "click",
      apply,
      { signal: controller.signal }
    );

    input.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        apply();
      }
    }, { signal: controller.signal });

    input.classList.toggle(
      "is-changed",
      coefficientChanged(product.id)
    );

    input.classList.toggle(
      "is-invalid",
      !isValidCoefficient(input.value)
    );

    button.disabled = button.disabled ||
      !isValidCoefficient(input.value);

    wrap.append(input, button);
    td.append(wrap);

    return td;
  }

  function renderTable() {
    if (!alive()) return;

    const pages = Math.max(
      1,
      Math.ceil(filtered.length / PAGE_SIZE)
    );

    page = Math.min(Math.max(page, 1), pages);

    const offset = (page - 1) * PAGE_SIZE;
    const visible = filtered.slice(
      offset,
      offset + PAGE_SIZE
    );

    el.body.replaceChildren();

    if (!visible.length) {
      const tr = node("tr");
      const td = node(
        "td",
        "rs-usage-empty",
        products.length
          ? "По выбранным фильтрам товаров нет"
          : "В ассортименте нет товаров"
      );

      td.colSpan = 9;
      tr.append(td);
      el.body.append(tr);
    }

    const fragment = document.createDocumentFragment();

    for (const product of visible) {
      const tr = node("tr");

      if (baseChanged(product.id) ||
          coefficientChanged(product.id)) {
        tr.classList.add("rs-usage-row-changed");
      }

      const nameCell = node("td");

      const label = node(
        "div",
        "rs-usage-product"
      );

      label.append(
        node("strong", "", product.name),
        node(
          "span",
          "",
          `${product.code || "Без кода"} · ` +
          `${product.categoryName} · ${product.unit}`
        )
      );

      nameCell.append(label);
      tr.append(nameCell);

      tr.append(makeCoefficientCell(product, tr));

      const baseWeek = currentWeek(product.id);
      const factor = Number(currentCoefficient(product.id));

      const calculated = calculateWeek(
        baseWeek, factor
      );

      const originalCalculated = calculateWeek(
        originalWeek(product.id),
        originalCoefficient(product.id)
      );

      for (const day of DAYS) {
        const td = node("td");

        const input = node(
          "input",
          "rs-usage-input"
        );

        input.type = "text";
        input.inputMode = "decimal";
        input.autocomplete = "off";

        input.value = formatNumber(calculated[day]);
        input.placeholder = "—";
        input.disabled = loading || saving;

        // At factor 0, it is impossible to infer
        // the base value from displayed zero.
        if (factor === 0) {
          input.readOnly = true;
          input.title =
            "При коэффициенте 0 измените базу через " +
            "Excel или временно установите коэффициент 1";
        } else {
          input.title =
            `База: ${baseWeek[day] ?? "—"} · ` +
            `Коэффициент: ${factor}`;
        }

        input.setAttribute(
          "aria-label",
          `${product.name}, ${day}, итоговая реализация`
        );

        input.classList.toggle(
          "is-changed",
          !sameValue(
            calculated[day],
            originalCalculated[day]
          )
        );

        input.addEventListener("input", () => {
          const typed = normalized(input.value);

          if (typed !== null && !isValidNumber(typed)) {
            input.classList.add("is-invalid");
            return;
          }

          if (factor <= 0) return;

          const nextBase = typed === null
            ? null
            : String(round4(Number(typed) / factor));

          const newWeek = {
            ...currentWeek(product.id),
            [day]: nextBase
          };

          setBaseWeek(product.id, newWeek);

          const actual = calculateWeek(
            currentWeek(product.id),
            factor
          )[day];

          input.classList.toggle(
            "is-changed",
            !sameValue(
              actual,
              originalCalculated[day]
            )
          );

          input.classList.remove("is-invalid");

          tr.classList.toggle(
            "rs-usage-row-changed",
            baseChanged(product.id) ||
            coefficientChanged(product.id)
          );

          updateStats();
          updateActions();
        }, { signal: controller.signal });

        // Re-display rounded calculated value
        // after the manual edit finishes.
        input.addEventListener("blur", () => {
          if (factor === 0) return;

          const current = calculateWeek(
            currentWeek(product.id), factor
          );

          input.value = formatNumber(current[day]);
        }, { signal: controller.signal });

        td.append(input);
        tr.append(td);
      }

      fragment.append(tr);
    }

    el.body.append(fragment);

    el.count.textContent =
      `Найдено товаров: ${filtered.length}`;

    el.page.textContent =
      `Страница ${page} из ${pages}`;

    el.prev.disabled =
      loading || saving || page <= 1;

    el.next.disabled =
      loading || saving || page >= pages;

    updateActions();
  }

  function applyFilters(resetPage = true) {
    const search = el.search.value
      .trim()
      .toLocaleLowerCase("ru");

    const category = el.category.value;
    const status = el.status.value;

    filtered = products.filter(product => {
      const searchOK = !search ||
        product.name.toLocaleLowerCase("ru").includes(search) ||
        product.code.toLocaleLowerCase("ru").includes(search);

      const categoryOK =
        category === "all" ||
        product.categoryId === category;

      const statusOK =
        status === "all" ||
        (status === "filled" && completeWeek(product.id)) ||
        (status === "missing" && !completeWeek(product.id));

      return searchOK && categoryOK && statusOK;
    });

    if (resetPage) page = 1;
    renderTable();
  }

  async function fetchData() {
    const assignments = await readAll(
      db,
      "restaurant_products",
      "product_id,is_active",
      q => q.eq("restaurant_id", restaurantId)
        .order("product_id")
    );

    const ids = [...new Set(
      assignments.map(x => x.product_id)
        .filter(Boolean)
    )];

    const [catalog, usage, coefficients] =
      await Promise.all([
        readByIds(
          db, "products",
          "id,iiko_code,name,unit,category_id,is_active",
          ids
        ),

        readAll(
          db, "product_weekly_usage",
          "product_id," + DAYS.join(","),
          q => q.eq("restaurant_id", restaurantId)
            .order("product_id")
        ),

        readAll(
          db, "product_usage_coefficients",
          "product_id,coefficient",
          q => q.eq("restaurant_id", restaurantId)
            .order("product_id")
        )
      ]);

    const categoryIds = [...new Set(
      catalog.map(p => p.category_id)
        .filter(Boolean)
    )];

    const categoryRows = await readByIds(
      db,
      "product_categories",
      "id,name,sort_order",
      categoryIds
    );

    const assignmentMap = new Map(
      assignments.map(x => [x.product_id, x])
    );

    const categoryMap = new Map(
      categoryRows.map(x => [x.id, x])
    );

    const rows = catalog
      .filter(product => {
        const assignment = assignmentMap.get(product.id);

        return assignment?.is_active === true &&
          product.is_active === true;
      })
      .map(product => ({
        id: product.id,
        name: product.name || "Без названия",
        code: product.iiko_code || "",
        unit: product.unit || "—",
        categoryId: product.category_id,
        categoryName:
          categoryMap.get(product.category_id)?.name ||
          "Без категории"
      }))
      .sort((a, b) =>
        a.name.localeCompare(b.name, "ru", {
          sensitivity: "base"
        })
      );

    const usageMap = new Map();

    for (const row of usage) {
      const week = {};

      for (const day of DAYS) {
        week[day] = row[day] == null
          ? null
          : String(row[day]);
      }

      usageMap.set(row.product_id, week);
    }

    const coefficientMap = new Map();

    for (const row of coefficients) {
      coefficientMap.set(
        row.product_id,
        String(row.coefficient)
      );
    }

    return {
      products: rows,
      categories: categoryRows,
      usage: usageMap,
      coefficients: coefficientMap
    };
  }

  async function refresh() {
    if (!alive() || loading || saving) return;

    if (allDirtyIds().length ||
        coefficientInputs.size) {
      const ok = await ui.confirm({
        title: "Несохранённые изменения",
        message:
          "Обновить данные и отменить все " +
          "несохранённые изменения?",
        confirmText: "Обновить",
        cancelText: "Отмена",
        danger: true
      });

      if (!ok || !alive() || loading || saving) return;
    }

    loading = true;
    const currentVersion = ++version;

    showError("");
    el.refresh.textContent = "Загрузка...";
    updateActions();

    try {
      const result = await fetchData();

      if (!alive() || currentVersion !== version) return;

      products = result.products;
      categories = result.categories;
      original = result.usage;
      originalCoefficients = result.coefficients;

      drafts.clear();
      coefficientDrafts.clear();
      coefficientInputs.clear();

      updateCategories();
      updateStats();
      applyFilters();

    } catch (error) {
      if (!alive()) return;

      console.error("Usage loading:", error);

      showError(
        "Ошибка загрузки реализации: " + error.message
      );

      ui.toast(
        "Ошибка загрузки реализации",
        "error"
      );

    } finally {
      if (alive() && currentVersion === version) {
        loading = false;
        el.refresh.textContent = "Обновить";
        renderTable();
      }
    }
  }

  async function save() {
    if (!alive() || loading || saving) return;

    // Prevent saving while coefficient has been typed
    // but the Apply button has not been pressed.
    if (coefficientInputs.size) {
      showError(
        "Сначала нажмите «Применить» у изменённых коэффициентов."
      );
      return;
    }

    const baseIds = dirtyBaseIds();
    const coefficientIds = dirtyCoefficientIds();

    if (!baseIds.length && !coefficientIds.length) {
      return;
    }

    for (const id of baseIds) {
      const week = currentWeek(id);
      const product = products.find(p => p.id === id);

      for (const day of DAYS) {
        if (!isValidNumber(week[day])) {
          showError(
            `Некорректное значение: ${product?.name || id}, ` +
            `${day}. Не более 4 знаков после запятой.`
          );
          return;
        }
      }
    }

    for (const id of coefficientIds) {
      if (!isValidCoefficient(currentCoefficient(id))) {
        showError("Некорректный коэффициент");
        return;
      }
    }

    const usageRows = baseIds.map(id => {
      const week = currentWeek(id);
      const row = { product_id: id };

      for (const day of DAYS) {
        const value = normalized(week[day]);
        row[day] = value === null ? null : Number(value);
      }

      return row;
    });

    const coefficientRows = coefficientIds.map(id => ({
      product_id: id,
      coefficient: Number(currentCoefficient(id))
    }));

    saving = true;
    showError("");
    renderTable();

    try {
      // The two RPCs are independent.
      // Confirmed batches are marked saved immediately.

      for (const batch of chunks(usageRows, RPC_LIMIT)) {
        const { data, error } = await db.rpc(
          "save_product_weekly_usage",
          { p_rows: batch }
        );

        if (error) throw error;

        if (!data?.success ||
            data.saved !== batch.length) {
          throw new Error(
            "Сервер не подтвердил базовую реализацию"
          );
        }

        for (const row of batch) {
          const week = {};

          for (const day of DAYS) {
            week[day] = row[day] === null
              ? null
              : String(row[day]);
          }

          original.set(row.product_id, week);
          drafts.delete(row.product_id);
        }
      }

      for (const batch of chunks(coefficientRows, RPC_LIMIT)) {
        const { data, error } = await db.rpc(
          "save_product_usage_coefficients",
          { p_rows: batch }
        );

        if (error) throw error;

        if (!data?.success ||
            data.saved !== batch.length) {
          throw new Error(
            "Сервер не подтвердил коэффициенты"
          );
        }

        for (const row of batch) {
          originalCoefficients.set(
            row.product_id,
            String(row.coefficient)
          );

          coefficientDrafts.delete(row.product_id);
        }
      }

      if (!alive()) return;

      ui.toast(
        "Реализация и коэффициенты сохранены",
        "success"
      );

      updateStats();

    } catch (error) {
      if (!alive()) return;

      console.error("Usage saving:", error);

      showError(
        "Ошибка сохранения: " + error.message +
        ". Уже подтверждённые изменения сохранены."
      );

      ui.toast(
        "Не удалось сохранить все изменения",
        "error"
      );

    } finally {
      if (alive()) {
        saving = false;
        applyFilters(false);
      }
    }
  }

  el.search.addEventListener(
    "input",
    () => applyFilters(),
    { signal: controller.signal }
  );

  el.category.addEventListener(
    "change",
    () => applyFilters(),
    { signal: controller.signal }
  );

  el.status.addEventListener(
    "change",
    () => applyFilters(),
    { signal: controller.signal }
  );

  el.refresh.addEventListener(
    "click",
    refresh,
    { signal: controller.signal }
  );

  el.save.addEventListener(
    "click",
    save,
    { signal: controller.signal }
  );

  el.prev.addEventListener("click", () => {
    if (loading || saving || page <= 1) return;
    page--;
    renderTable();
  }, { signal: controller.signal });

  el.next.addEventListener("click", () => {
    if (loading || saving) return;

    const pages = Math.ceil(
      filtered.length / PAGE_SIZE
    );

    if (page >= pages) return;
    page++;
    renderTable();
  }, { signal: controller.signal });

  const fileTools = installUsageFileTools({
    container,
    signal: controller.signal,
    getSnapshot: getExportSnapshot,
    applyImportedRows,
    toast: (message, type) => {
      ui.toast(message, type);
    }
  });

  const ready = refresh();

  return {
    ready,
    refresh,

    hasUnsavedChanges() {
      return allDirtyIds().length > 0 ||
        coefficientInputs.size > 0;
    },

    cleanup() {
      disposed = true;
      version++;
      controller.abort();
      fileTools.cleanup();

      drafts.clear();
      coefficientDrafts.clear();
      coefficientInputs.clear();
    }
  };
}
