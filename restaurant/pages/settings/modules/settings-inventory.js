
/*
 * IZAKAZ v0.3.0
 * Restaurant Settings — Inventory Lists
 *
 * Stage 3:
 * - Weekly schedule
 * - Category accordion
 * - Search
 * - Add products
 * - Remove selected products
 * - Shared RestaurantUI
 */

const DAYS = [
  "Понедельник", "Вторник", "Среда",
  "Четверг", "Пятница", "Суббота", "Воскресенье"
];

const SHORT_DAYS = [
  "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"
];

const PAGE_SIZE = 500;

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function sortProducts(a, b) {
  return a.name.localeCompare(b.name, "ru", {
    sensitivity: "base"
  });
}

async function fetchAll(db, table, columns, configure) {
  const result = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = db
      .from(table)
      .select(columns)
      .range(offset, offset + PAGE_SIZE - 1);

    if (configure) query = configure(query);

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    result.push(...rows);

    if (rows.length < PAGE_SIZE) break;
  }

  return result;
}

async function fetchByIds(db, table, columns, ids) {
  const result = [];

  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);

    const rows = await fetchAll(
      db,
      table,
      columns,
      q => q.in("id", batch).order("id")
    );

    result.push(...rows);
  }

  return result;
}

export function mountSettingsInventory(ctx) {
  const { container, db, restaurantId, signal } = ctx;
  const ui = window.RestaurantUI;

  if (
    !ui?.openModal ||
    !ui?.button ||
    !ui?.toast ||
    !ui?.confirm
  ) {
    throw new Error(
      "Inventory Settings: RestaurantUI не загружен"
    );
  }

  const $ = selector => container.querySelector(selector);

  const fields = {
    refresh: $("#rsInventoryRefresh"),
    days: $("#rsiDays"),
    title: $("#rsiDayTitle"),
    total: $("#rsiTotal"),
    search: $("#rsiSearch"),
    error: $("#rsiError"),
    categories: $("#rsiCategories")
  };

  if (Object.values(fields).some(node => !node)) {
    throw new Error(
      "Inventory Settings: отсутствуют элементы HTML"
    );
  }

  const events = new AbortController();

  const state = {
    activeDay: 1,
    products: new Map(),
    categories: new Map(),
    schedule: [],
    opened: new Set(),
    selected: new Set(),
    loading: false,
    loaded: false,
    deleting: false,
    confirmingDelete: false,
    copying: false, // ЖАҢА
    disposed: false,
    requestVersion: 0,
    modal: null
 };

  function alive() {
    return !state.disposed &&
      !signal?.aborted &&
      container.isConnected;
  }

  function toast(message, type = "info") {
    if (alive()) ui.toast(message, type);
  }

  function showError(message = "") {
    fields.error.textContent = message;
    fields.error.hidden = !message;
  }

  function getDayProducts(day) {
    return state.schedule
      .filter(row => Number(row.day_of_week) === day)
      .map(row => state.products.get(row.product_id))
      .filter(Boolean);
  }

  function getCurrentProducts() {
    const query = fields.search.value
      .trim()
      .toLocaleLowerCase("ru");

    return getDayProducts(state.activeDay).filter(p =>
      !query ||
      p.name.toLocaleLowerCase("ru").includes(query) ||
      p.code.toLocaleLowerCase("ru").includes(query)
    );
  }

  function getSortedCategories() {
    return [...state.categories.values()].sort((a, b) =>
      (a.sort_order ?? 9999) -
      (b.sort_order ?? 9999) ||
      a.name.localeCompare(b.name, "ru")
    );
  }

  // =====================================================
  // REMOVE SELECTION STATE
  // =====================================================

  function clearSelection() {
    state.selected.clear();
    updateSelectionControls();
  }

  function updateSelectionControls() {
    const count = state.selected.size;

    removeButton.disabled =
      !state.loaded ||
      state.loading ||
      state.deleting ||
      state.confirmingDelete ||
      count === 0;

    removeButton.textContent = count
      ? `Удалить выбранные (${count})`
      : "Удалить выбранные";
  }

  // =====================================================
  // RENDER SCHEDULE
  // =====================================================

  function render() {
    if (!alive()) return;

    fields.title.textContent =
      DAYS[state.activeDay - 1];

    fields.days.querySelectorAll("[data-day]")
      .forEach(button => {
        const active =
          Number(button.dataset.day) === state.activeDay;

        button.classList.toggle("active", active);
        button.setAttribute(
          "aria-pressed",
          String(active)
        );
      });

    const all = getDayProducts(state.activeDay);
    const visible = getCurrentProducts();

    fields.total.textContent =
      `${all.length} товаров · найдено ${visible.length}`;

    fields.categories.replaceChildren();

    if (!visible.length) {
      fields.categories.append(
        el(
          "div",
          "rsi-empty",
          fields.search.value.trim()
            ? "Поиск не дал результатов"
            : "На этот день товары пока не добавлены"
        )
      );

      updateSelectionControls();
      return;
    }

    const groups = new Map();

    for (const product of visible) {
      if (!groups.has(product.categoryId)) {
        groups.set(product.categoryId, []);
      }

      groups.get(product.categoryId).push(product);
    }

    for (const category of getSortedCategories()) {
      const items = groups.get(category.id);
      if (!items?.length) continue;

      const details = el("details", "rsi-category");

      details.open =
        state.opened.has(category.id) ||
        Boolean(fields.search.value.trim());

      const summary = el(
        "summary",
        "rsi-category-header"
      );

      summary.append(
        el("strong", "", category.name),
        el(
          "span",
          "rsi-category-count",
          items.length
        )
      );

      const list = el("div", "rsi-list");

      items.sort(sortProducts);

      for (const product of items) {
        const row = el("label", "rsi-product rsi-selectable");

        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.checked = state.selected.has(product.id);
        checkbox.disabled = state.deleting;

        checkbox.addEventListener(
          "change",
          () => {
            if (checkbox.checked) {
              state.selected.add(product.id);
            } else {
              state.selected.delete(product.id);
            }

            updateSelectionControls();
          },
          { signal: events.signal }
        );

        const information = el(
          "span",
          "rsi-product-information"
        );

        information.append(
          el("strong", "", product.name),
          el("small", "", `iiko: ${product.code}`)
        );

        row.append(checkbox, information);
        list.append(row);
      }

      details.append(summary, list);

      details.addEventListener(
        "toggle",
        () => {
          if (details.open) {
            state.opened.add(category.id);
          } else {
            state.opened.delete(category.id);
          }
        },
        { signal: events.signal }
      );

      fields.categories.append(details);
    }

    updateSelectionControls();
  }

  // =====================================================
  // LOAD SUPABASE DATA
  // =====================================================

  async function loadData() {
    const assignments = await fetchAll(
      db,
      "restaurant_products",
      "product_id,is_active",
      q => q
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .order("product_id")
    );

    const ids = [...new Set(
      assignments.map(row => row.product_id)
    )];

    const catalog = await fetchByIds(
      db,
      "products",
      "id,name,iiko_code,category_id,is_active",
      ids
    );

    const eligible = catalog.filter(p =>
      p.is_active === true && p.category_id
    );

    const categoryIds = [...new Set(
      eligible.map(p => p.category_id)
    )];

    const [categoryRows, scheduleRows] =
      await Promise.all([
        fetchByIds(
          db,
          "product_categories",
          "id,name,is_active,sort_order",
          categoryIds
        ),
        fetchAll(
          db,
          "inventory_schedule_items",
          "product_id,day_of_week",
          q => q
            .eq("restaurant_id", restaurantId)
            .order("day_of_week")
        )
      ]);

    const categoryMap = new Map(
      categoryRows
        .filter(c => c.is_active === true)
        .map(c => [c.id, c])
    );

    const productMap = new Map();

    for (const p of eligible) {
      if (!categoryMap.has(p.category_id)) continue;

      productMap.set(p.id, {
        id: p.id,
        name: p.name,
        code: p.iiko_code || "",
        categoryId: p.category_id
      });
    }

    return {
      products: productMap,
      categories: categoryMap,
      schedule: scheduleRows
    };
  }

  async function refresh() {
    if (!alive() || state.loading || state.deleting) return;

    const version = ++state.requestVersion;

    state.loading = true;
    fields.refresh.disabled = true;
    addButton.disabled = true;
    removeButton.disabled = true;
    fields.total.textContent = "Загрузка...";
    showError();

    try {
      const data = await loadData();

      if (!alive() ||
          version !== state.requestVersion) return;

      state.products = data.products;
      state.categories = data.categories;
      state.schedule = data.schedule;
      state.loaded = true;

      const validIds = new Set(
        getDayProducts(state.activeDay).map(p => p.id)
      );

      for (const id of state.selected) {
        if (!validIds.has(id)) {
          state.selected.delete(id);
        }
      }

      render();

    } catch (error) {
      if (!alive()) return;

      console.error("Inventory Settings:", error);

      showError(
        "Не удалось загрузить данные: " +
        (error.message || "Неизвестная ошибка")
      );

      toast("Ошибка загрузки инвентаризации", "error");

    } finally {
      if (alive() && version === state.requestVersion) {
        state.loading = false;
        fields.refresh.disabled = false;
        addButton.disabled = !state.loaded;
        updateSelectionControls();
      }
    }
  }

  // =====================================================
  // ADD PRODUCTS — SHARED MODAL
  // =====================================================

  function openAddModal() {
    if (!alive() || state.deleting) return;

    if (state.loading || !state.loaded) {
      toast("Дождитесь загрузки товаров", "warning");
      return;
    }

    if (!state.products.size) {
      toast("Нет доступных активных товаров", "warning");
      return;
    }

    const selectedProducts = new Set();
    const selectedDays = new Set([state.activeDay]);

    let searchText = "";
    let categoryFilter = "all";
    let saving = false;
    let closed = false;
    let modal = null;

    const form = el("form", "rsi-add-form");
    form.noValidate = true;

    const body = el("div", "ui-modal-body");
    const footer = el("div", "ui-modal-footer");

    const toolbar = el("div", "rsi-add-toolbar");

    const searchInput = el("input", "ui-input");
    searchInput.type = "search";
    searchInput.placeholder =
      "Поиск товара или кода iiko";
    searchInput.autocomplete = "off";

    const categorySelect = el("select", "ui-select");

    const allCategories = el(
      "option",
      "",
      "Все категории"
    );
    allCategories.value = "all";
    categorySelect.append(allCategories);

    const sortedCategories = getSortedCategories();

    for (const category of sortedCategories) {
      const option = el("option", "", category.name);
      option.value = category.id;
      categorySelect.append(option);
    }

    toolbar.append(searchInput, categorySelect);

    const controls = el("div", "rsi-add-controls");

    const selectVisibleButton = ui.button(
      "Выбрать видимые",
      "outline"
    );

    const clearButton = ui.button(
      "Снять выбор",
      "secondary"
    );

    controls.append(
      selectVisibleButton,
      clearButton
    );

    const selectionInfo = el(
      "p",
      "rsi-add-count",
      "Выбрано товаров: 0"
    );

    const productList = el(
      "div",
      "rsi-add-product-list"
    );

    const dayTitle = el(
      "strong",
      "rsi-add-day-title",
      "Добавить на дни:"
    );

    const dayContainer = el(
      "div",
      "rsi-add-days"
    );

    const dayCheckboxes = [];

    for (let i = 0; i < 7; i++) {
      const day = i + 1;
      const label = el("label", "rsi-add-day");

      const checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.checked = selectedDays.has(day);

      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          selectedDays.add(day);
        } else {
          selectedDays.delete(day);
        }

        updateFooter();
      });

      dayCheckboxes.push(checkbox);

      label.append(
        checkbox,
        el("span", "", SHORT_DAYS[i])
      );

      dayContainer.append(label);
    }

    const cancelButton = ui.button(
      "Отмена",
      "secondary"
    );

    const saveButton = ui.button(
      "Добавить",
      "primary"
    );

    saveButton.type = "submit";

    footer.append(cancelButton, saveButton);

    body.append(
      toolbar,
      controls,
      selectionInfo,
      productList,
      dayTitle,
      dayContainer
    );

    form.append(body, footer);

    function availableProducts() {
      return [...state.products.values()]
        .filter(p =>
          categoryFilter === "all" ||
          p.categoryId === categoryFilter
        )
        .filter(p =>
          !searchText ||
          p.name.toLocaleLowerCase("ru")
            .includes(searchText) ||
          p.code.toLocaleLowerCase("ru")
            .includes(searchText)
        )
        .sort(sortProducts);
    }

    function updateFooter() {
      selectionInfo.textContent =
        `Выбрано товаров: ${selectedProducts.size}`;

      selectVisibleButton.disabled = saving;
      clearButton.disabled = saving;
      searchInput.disabled = saving;
      categorySelect.disabled = saving;

      dayCheckboxes.forEach(c => {
        c.disabled = saving;
      });

      saveButton.disabled =
        saving ||
        selectedProducts.size === 0 ||
        selectedDays.size === 0;

      saveButton.textContent = saving
        ? "Сохранение..."
        : `Добавить (${selectedProducts.size})`;
    }

    function renderProducts() {
      productList.replaceChildren();

      const visible = availableProducts();

      if (!visible.length) {
        productList.append(
          el("div", "ui-empty", "Товары не найдены")
        );

        updateFooter();
        return;
      }

      const groups = new Map();

      for (const p of visible) {
        if (!groups.has(p.categoryId)) {
          groups.set(p.categoryId, []);
        }

        groups.get(p.categoryId).push(p);
      }

      for (const category of sortedCategories) {
        const group = groups.get(category.id);
        if (!group?.length) continue;

        const details = el(
          "details",
          "rsi-add-category"
        );
        details.open = true;

        const summary = el(
          "summary",
          "",
          `${category.name} (${group.length})`
        );

        details.append(summary);

        for (const product of group) {
          const label = el(
            "label",
            "rsi-add-product ui-checkbox"
          );

          const checkbox = el("input");
          checkbox.type = "checkbox";
          checkbox.checked =
            selectedProducts.has(product.id);
          checkbox.disabled = saving;

          const info = el(
            "span",
            "rsi-add-product-info"
          );

          info.append(
            el("strong", "", product.name),
            el(
              "small",
              "",
              `iiko: ${product.code}`
            )
          );

          checkbox.addEventListener("change", () => {
            if (checkbox.checked) {
              selectedProducts.add(product.id);
            } else {
              selectedProducts.delete(product.id);
            }

            updateFooter();
          });

          label.append(checkbox, info);
          details.append(label);
        }

        productList.append(details);
      }

      updateFooter();
    }

    function closeOwnModal() {
      if (!closed && modal) modal.close();
    }

    searchInput.addEventListener("input", () => {
      searchText = searchInput.value
        .trim()
        .toLocaleLowerCase("ru");

      renderProducts();
    });

    categorySelect.addEventListener("change", () => {
      categoryFilter = categorySelect.value;
      renderProducts();
    });

    selectVisibleButton.addEventListener("click", () => {
      for (const p of availableProducts()) {
        selectedProducts.add(p.id);
      }

      renderProducts();
    });

    clearButton.addEventListener("click", () => {
      selectedProducts.clear();
      renderProducts();
    });

    cancelButton.addEventListener("click", () => {
      if (!saving) closeOwnModal();
    });

    form.addEventListener("submit", async event => {
      event.preventDefault();

      if (
        saving ||
        closed ||
        !alive() ||
        !selectedProducts.size ||
        !selectedDays.size
      ) return;

      saving = true;
      updateFooter();

      try {
        const days = [...selectedDays]
          .sort((a, b) => a - b);

        const { data, error } = await db.rpc(
          "inventory_schedule_add_products",
          {
            p_product_ids: [...selectedProducts],
            p_days: days
          }
        );

        if (error) throw error;
        if (!alive()) return;

        state.activeDay = days.includes(state.activeDay)
          ? state.activeDay
          : days[0];

        saving = false;
        closeOwnModal();

        toast(
          Number(data) > 0
            ? `Добавлено записей: ${data}`
            : "Выбранные товары уже есть в списках",
          Number(data) > 0 ? "success" : "info"
        );

        await refresh();

      } catch (error) {
        console.error(
          "Inventory add products:",
          error
        );

        if (alive() && !closed) {
          toast(
            "Ошибка сохранения: " +
            (error.message || "Неизвестная ошибка"),
            "error"
          );
        }

      } finally {
        saving = false;

        if (!closed && alive()) {
          updateFooter();
        }
      }
    });

    renderProducts();

    modal = ui.openModal({
      title: "Добавить товары",
      subtitle: "Выберите товары и дни инвентаризации",
      content: form,
      wide: true,
      canClose: () => !saving,
      onClose: () => {
        closed = true;

        if (state.modal === modal) {
          state.modal = null;
        }
      }
    });

    state.modal = modal;
  }

  // =====================================================
  // REMOVE PRODUCTS
  // =====================================================

  async function removeSelectedProducts() {
    if (
      !alive() ||
      state.loading ||
      state.deleting ||
      state.confirmingDelete ||
      !state.selected.size
    ) return;

    const day = state.activeDay;
    const selectedIds = [...state.selected];
    const currentProducts = getDayProducts(day);

    const selectedCurrent = selectedIds.filter(id =>
      currentProducts.some(p => p.id === id)
    );

    if (!selectedCurrent.length) {
      clearSelection();
      return;
    }

    // At least one active item must remain in
    // the currently configured weekday list.
    if (
      selectedCurrent.length >= currentProducts.length
    ) {
      toast(
        "Нельзя удалить все товары дня. " +
        "Оставьте минимум один товар.",
        "warning"
      );
      return;
    }

    state.confirmingDelete = true;
    updateSelectionControls();

    let confirmed = false;

    try {
      confirmed = await ui.confirm({
        title: "Удалить выбранные товары?",
        message:
          `День: ${DAYS[day - 1]}. ` +
          `Будет удалено товаров: ${selectedCurrent.length}. ` +
          "Действие изменит список будущих инвентаризаций.",
        confirmText: "Удалить",
        cancelText: "Отмена",
        danger: true
      });
    } finally {
      state.confirmingDelete = false;
      if (alive()) updateSelectionControls();
    }

    if (!confirmed || !alive()) return;

    state.deleting = true;
    updateSelectionControls();
    addButton.disabled = true;
    fields.refresh.disabled = true;

    try {
      const { data, error } = await db.rpc(
        "inventory_schedule_remove_products",
        {
          p_product_ids: selectedCurrent,
          p_days: [day]
        }
      );

      if (error) throw error;
      if (!alive()) return;

      clearSelection();

      toast(
        Number(data) > 0
          ? `Удалено записей: ${data}`
          : "Выбранные записи уже отсутствуют",
        Number(data) > 0 ? "success" : "info"
      );

      await refreshAfterDelete();

    } catch (error) {
      console.error(
        "Inventory remove products:",
        error
      );

      if (alive()) {
        toast(
          "Не удалось удалить товары: " +
          (error.message || "Ошибка"),
          "error"
        );

        // Refresh in case another employee changed
        // the schedule concurrently.
        await refreshAfterDelete();
      }

    } finally {
      state.deleting = false;

      if (alive()) {
        addButton.disabled = !state.loaded;
        fields.refresh.disabled = false;
        updateSelectionControls();
      }
    }
  }

  async function refreshAfterDelete() {
    if (!alive()) return;

    // refresh() is deliberately guarded during deletion.
    // Release that guard before reloading server data.
    state.deleting = false;

    try {
      await refresh();
    } finally {
      state.deleting = true;
    }
  }

  // =====================================================
  // HEADER ACTIONS
  // =====================================================


// =====================================================
// COPY WEEKLY SCHEDULE — SHARED RESTAURANT UI
// =====================================================

function openCopyModal() {
  if (
    !alive() ||
    !state.loaded ||
    state.loading ||
    state.deleting ||
    state.confirmingDelete ||
    state.copying
  ) return;

  const sourceDay = state.activeDay;
  const sourceItems = getDayProducts(sourceDay);

  if (!sourceItems.length) {
    toast(
      "В выбранном дне нет товаров для копирования",
      "warning"
    );
    return;
  }

  const selectedDays = new Set();
  let mode = "add";
  let closed = false;
  let busy = false;
  let modal = null;

  const form = el("form", "rsi-copy-form");
  form.noValidate = true;

  const body = el("div", "ui-modal-body");
  const footer = el("div", "ui-modal-footer");

  // Source day information
  const sourceBox = el("div", "rsi-copy-source");

  sourceBox.append(
    el("span", "", "Источник"),
    el("strong", "", DAYS[sourceDay - 1]),
    el(
      "small",
      "",
      `Товаров в списке: ${sourceItems.length}`
    )
  );

  // Target days
  const daysTitle = el(
    "strong",
    "rsi-copy-label",
    "Куда скопировать?"
  );

  const daysGrid = el("div", "rsi-add-days");
  const dayCheckboxes = [];

  for (let i = 0; i < 7; i++) {
    const day = i + 1;

    if (day === sourceDay) continue;

    const label = el("label", "rsi-add-day");
    const checkbox = el("input");

    checkbox.type = "checkbox";
    checkbox.value = String(day);

    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selectedDays.add(day);
      } else {
        selectedDays.delete(day);
      }
      updateButtons();
    });

    dayCheckboxes.push(checkbox);

    label.append(
      checkbox,
      el("span", "", SHORT_DAYS[i])
    );

    daysGrid.append(label);
  }

  // Select all target days
  const selectControls = el(
    "div",
    "rsi-copy-select-controls"
  );

  const selectAllButton = ui.button(
    "Выбрать все дни",
    "outline"
  );

  const clearDaysButton = ui.button(
    "Снять выбор",
    "secondary"
  );

  selectControls.append(
    selectAllButton,
    clearDaysButton
  );

  // Copy mode
  const modeTitle = el(
    "strong",
    "rsi-copy-label",
    "Режим копирования"
  );

  const modeGroup = el("div", "rsi-copy-modes");

  function createModeCard(value, title, description) {
    const label = el("label", "rsi-copy-mode");

    const radio = el("input");
    radio.type = "radio";
    radio.name = "rsi-copy-mode";
    radio.value = value;
    radio.checked = value === mode;

    const info = el("span", "rsi-copy-mode-info");

    info.append(
      el("strong", "", title),
      el("small", "", description)
    );

    radio.addEventListener("change", () => {
      if (radio.checked) {
        mode = value;
        updateButtons();
      }
    });

    label.append(radio, info);

    return label;
  }

  modeGroup.append(
    createModeCard(
      "add",
      "Добавить к существующим",
      "Сохранить текущие товары и добавить недостающие"
    ),
    createModeCard(
      "replace",
      "Заменить список",
      "Удалить прежний список и установить копию"
    )
  );

  const warning = el(
    "div",
    "rsi-copy-warning",
    "В режиме замены прежние списки выбранных дней " +
    "будут заменены. Изменение не затрагивает " +
    "уже начатые инвентаризации."
  );

  warning.hidden = true;

  const info = el(
    "div",
    "rsi-copy-info",
    "Выберите один или несколько дней назначения."
  );

  // Footer buttons — shared UI
  const cancelButton = ui.button(
    "Отмена",
    "secondary"
  );

  const saveButton = ui.button(
    "Копировать",
    "primary"
  );

  saveButton.type = "submit";

  footer.append(cancelButton, saveButton);

  body.append(
    sourceBox,
    daysTitle,
    daysGrid,
    selectControls,
    modeTitle,
    modeGroup,
    warning,
    info
  );

  form.append(body, footer);

  function updateButtons() {
    const count = selectedDays.size;

    saveButton.disabled = busy || count === 0;
    cancelButton.disabled = busy;
    selectAllButton.disabled = busy;
    clearDaysButton.disabled = busy;

    dayCheckboxes.forEach(node => {
      node.disabled = busy;
    });

    modeGroup.querySelectorAll("input").forEach(node => {
      node.disabled = busy;
    });

    warning.hidden = mode !== "replace";

    saveButton.textContent = busy
      ? "Копирование..."
      : `Копировать (${count})`;

    info.textContent = count
      ? `Выбрано дней: ${count}. ` +
        `Источник: ${DAYS[sourceDay - 1]}.`
      : "Выберите один или несколько дней назначения.";
  }

  function closeOwnModal() {
    if (!closed && modal) {
      modal.close();
    }
  }

  selectAllButton.addEventListener("click", () => {
    for (const checkbox of dayCheckboxes) {
      checkbox.checked = true;
      selectedDays.add(Number(checkbox.value));
    }
    updateButtons();
  });

  clearDaysButton.addEventListener("click", () => {
    selectedDays.clear();

    for (const checkbox of dayCheckboxes) {
      checkbox.checked = false;
    }

    updateButtons();
  });

  cancelButton.addEventListener("click", () => {
    if (!busy) closeOwnModal();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();

    if (
      busy ||
      closed ||
      !alive() ||
      state.copying ||
      !selectedDays.size
    ) return;

    const targets = [...selectedDays]
      .sort((a, b) => a - b);

    const selectedMode = mode;

    // Replace requires an explicit second confirmation.
    if (selectedMode === "replace") {
      closeOwnModal();

      const confirmed = await ui.confirm({
        title: "Заменить списки инвентаризации?",
        message:
          `Источник: ${DAYS[sourceDay - 1]}. ` +
          `Будут заменены списки ${targets.length} дней. ` +
          "Товары, отсутствующие в источнике, " +
          "будут удалены из выбранных расписаний.",
        confirmText: "Заменить",
        cancelText: "Отмена",
        danger: true
      });

      if (!confirmed || !alive()) return;
    }

    if (!alive() || state.copying) return;

    busy = true;
    state.copying = true;
    updateButtons();

    copyButton.disabled = true;
    addButton.disabled = true;
    removeButton.disabled = true;
    fields.refresh.disabled = true;

    let success = false;

    try {
      const { data, error } = await db.rpc(
        "inventory_schedule_copy",
        {
          p_source_day: sourceDay,
          p_target_days: targets,
          p_mode: selectedMode
        }
      );

      if (error) throw error;
      if (!alive()) return;

      success = true;

      if (selectedMode === "add") {
        busy = false;
        closeOwnModal();
      }

      toast(
        selectedMode === "replace"
          ? `Списки заменены. Дней: ${targets.length}`
          : `Список скопирован. Дней: ${targets.length}`,
        "success"
      );

      console.info(
        "Inventory schedule copy result:",
        data
      );

    } catch (error) {
      console.error(
        "Inventory schedule copy:",
        error
      );

      if (alive()) {
        toast(
          "Ошибка копирования: " +
          (error.message || "Неизвестная ошибка"),
          "error"
        );
      }

    } finally {
      busy = false;
      state.copying = false;

      if (alive()) {
        copyButton.disabled = false;
        addButton.disabled = false;
        fields.refresh.disabled = false;
        updateSelectionControls();

        if (!closed) updateButtons();

        // Reload after any server attempt: another employee
        // may have changed the schedule concurrently.
        await refresh();
      }
    }
  });

  updateButtons();

  modal = ui.openModal({
    title: "Копировать список",
    subtitle: "Перенос товаров между днями недели",
    content: form,
    wide: false,
    canClose: () => !busy,
    onClose: () => {
      closed = true;

      if (state.modal === modal) {
        state.modal = null;
      }
    }
  });

  state.modal = modal;
}



  const addButton = ui.button(
    "Добавить товары",
    "primary",
    openAddModal
  );

  addButton.id = "rsiAddProducts";

  const removeButton = ui.button(
    "Удалить выбранные",
    "danger",
    removeSelectedProducts
  );


const copyButton = ui.button(
  "Копировать список",
  "outline",
  openCopyModal
);

copyButton.id = "rsiCopySchedule";

  removeButton.id = "rsiRemoveProducts";
  removeButton.disabled = true;

  const heading = container.querySelector(
    ".rs-section-title"
  );

  const originalRefreshParent = fields.refresh.parentNode;
  const originalRefreshNext = fields.refresh.nextSibling;

  let actions = null;
  let createdActions = false;

  if (heading) {
    actions = heading.querySelector(
      ".rsi-header-actions"
    );

    if (!actions) {
      actions = el("div", "rsi-header-actions");
      heading.append(actions);
      createdActions = true;
    }

    
    actions.append(
    addButton,
    removeButton,
    copyButton,
    fields.refresh
    );
  } else {
    fields.days.before(addButton, removeButton, copyButton);
  }

  // =====================================================
  // PAGE EVENTS
  // =====================================================

  fields.refresh.addEventListener(
    "click",
    refresh,
    { signal: events.signal }
  );

  fields.days.addEventListener(
    "click",
    event => {
      const button = event.target.closest("[data-day]");
      if (!button || state.deleting) return;

      const day = Number(button.dataset.day);
      if (day < 1 || day > 7) return;

      state.activeDay = day;
      state.opened.clear();
      clearSelection();
      render();
    },
    { signal: events.signal }
  );

  fields.search.addEventListener(
    "input",
    render,
    { signal: events.signal }
  );

  // =====================================================
  // LIFECYCLE
  // =====================================================

  const ready = refresh();

  function cleanup() {
    if (state.disposed) return;

    state.disposed = true;
    state.requestVersion++;
    events.abort();

    if (
      state.modal?.element?.isConnected &&
      state.modal.element ===
        document.querySelector(
          ".ui-modal-overlay > .ui-modal"
        )
    ) {
      ui.closeModal(true);
    }

    state.modal = null;

    addButton.remove();
    removeButton.remove();
    copyButton.remove();


    if (originalRefreshParent?.isConnected) {
      originalRefreshParent.insertBefore(
        fields.refresh,
        originalRefreshNext?.parentNode ===
          originalRefreshParent
          ? originalRefreshNext
          : null
      );
    }

    if (createdActions) actions?.remove();

    state.products.clear();
    state.categories.clear();
    state.opened.clear();
    state.selected.clear();
    state.schedule = [];
  }

  signal?.addEventListener(
    "abort",
    cleanup,
    { once: true }
  );

  return {
    ready,
    refresh,
    cleanup,
    hasUnsavedChanges() {
      return false;
    }
  };
}
