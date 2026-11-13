
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Settings / Products
   8.4.2 + 8.4.3 — Assortment and bulk activation
   ========================================================== */

const PAGE_SIZE = 20;
const FETCH_SIZE = 500;
const BATCH_SIZE = 150;

function chunkArray(items, size) {
  const result = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

async function fetchAll(db, table, columns, configure) {
  const result = [];

  for (let offset = 0; ; offset += FETCH_SIZE) {
    let query = db.from(table)
      .select(columns)
      .range(offset, offset + FETCH_SIZE - 1);

    if (configure) query = configure(query);

    const { data, error } = await query;
    if (error) throw error;

    result.push(...(data || []));
    if ((data || []).length < FETCH_SIZE) break;
  }

  return result;
}

async function fetchByIds(db, table, columns, ids) {
  const result = [];
  const column = table === "product_packaging"
    ? "product_id"
    : "id";

  for (const group of chunkArray(ids, BATCH_SIZE)) {
    result.push(...await fetchAll(
      db, table, columns,
      q => q.in(column, group).order(column)
    ));
  }

  return result;
}

function element(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function formatNumber(value) {
  if (value === null || value === undefined) return "—";
  const number = Number(value);
  return Number.isFinite(number)
    ? new Intl.NumberFormat("ru-RU", {
        maximumFractionDigits: 4
      }).format(number)
    : "—";
}

export function mountSettingsProducts(ctx) {
  const { container, db, restaurantId } = ctx;
  const $ = selector => container.querySelector(selector);

  const ui = window.RestaurantUI;
  const fields = {
    refresh: $("#rsProductsRefresh"),
    search: $("#rsProductsSearch"),
    category: $("#rsProductsCategory"),
    status: $("#rsProductsStatus"),
    total: $("#rsProductsTotal"),
    active: $("#rsProductsActive"),
    inactive: $("#rsProductsInactive"),
    count: $("#rsProductsCount"),
    error: $("#rsProductsError"),
    list: $("#rsProductsList"),
    prev: $("#rsProductsPrev"),
    next: $("#rsProductsNext"),
    page: $("#rsProductsPage"),

    selectAll: $("#rsSelectAll"),
    selectedCount: $("#rsSelectedCount"),
    clear: $("#rsClearSelection"),
    activate: $("#rsBulkActivate"),
    deactivate: $("#rsBulkDeactivate")
  };

  if (Object.values(fields).some(value => !value)) {
    throw new Error(
      "Не найдены элементы интерфейса товаров"
    );
  }

  const controller = new AbortController();
  const selected = new Set();

  let products = [];
  let categories = [];
  let filtered = [];
  let currentPage = 1;
  let loading = false;
  let saving = false;
  let disposed = false;
  let requestVersion = 0;

  function alive() {
    return !disposed &&
      !ctx.signal.aborted &&
      container.isConnected;
  }

  function setError(message = "") {
    fields.error.textContent = message;
    fields.error.hidden = !message;
  }

  function visibleProducts() {
    const offset = (currentPage - 1) * PAGE_SIZE;
    return filtered.slice(offset, offset + PAGE_SIZE);
  }

  function renderStats() {
    const active = products.filter(p => p.active).length;
    fields.total.textContent = products.length;
    fields.active.textContent = active;
    fields.inactive.textContent = products.length - active;
  }

  function renderCategories() {
    const previous = fields.category.value;
    fields.category.replaceChildren(
      new Option("Все категории", "all")
    );

    const ids = new Set(
      products.map(p => p.categoryId)
    );

    const sorted = [...categories]
      .filter(c => ids.has(c.id))
      .sort((a, b) =>
        (a.sort_order ?? 9999) -
        (b.sort_order ?? 9999) ||
        a.name.localeCompare(b.name, "ru")
      );

    for (const category of sorted) {
      fields.category.add(
        new Option(category.name, category.id)
      );
    }

    if ([...fields.category.options]
      .some(option => option.value === previous)) {
      fields.category.value = previous;
    }
  }

  function makeDetail(label, value) {
    const line = element("div", "rs-product-detail");

    line.append(
      element("span", "", label),
      element("strong", "", value)
    );

    return line;
  }

  function openDetails(product) {
    const content = element(
      "div", "rs-product-modal-content"
    );

    content.append(
      makeDetail("Код iiko", product.code || "—"),
      makeDetail("Наименование", product.name),
      makeDetail("Категория", product.categoryName),
      makeDetail("Единица измерения", product.unit),
      makeDetail(
        "В кейсе",
        formatNumber(product.unitsPerCase)
      ),
      makeDetail(
        "В сливсе",
        formatNumber(product.unitsPerSleeve)
      ),
      makeDetail(
        "Статус в каталоге",
        product.globalActive ? "Активен" : "Неактивен"
      ),
      makeDetail(
        "Статус в ресторане",
        product.restaurantActive ? "Активен" : "Неактивен"
      )
    );

    content.append(
      element(
        "p",
        "rs-product-modal-note",
        "Активация действует только для вашего " +
        "ресторана. Изменение наименования, кода " +
        "и параметров товара выполняется через «Заявки»."
      )
    );

    ui.openModal({
      title: "Информация о товаре",
      subtitle: product.code,
      content
    });
  }

  function makeCard(product) {
    const card = element("article", "rs-product-card");

    if (selected.has(product.productId)) {
      card.classList.add("is-selected");
    }

    if (saving) {
      card.classList.add("is-busy");
    }

    const select = element(
      "label", "rs-product-checkbox"
    );

    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.checked = selected.has(product.productId);
    checkbox.disabled = saving;
    checkbox.setAttribute(
      "aria-label",
      "Выбрать " + product.name
    );

    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selected.add(product.productId);
      } else {
        selected.delete(product.productId);
      }

      card.classList.toggle(
        "is-selected",
        checkbox.checked
      );

      renderSelection();
    }, { signal: controller.signal });

    select.append(checkbox);

    const header = element(
      "div", "rs-product-card-header"
    );

    const titleWrap = element("div", "rs-product-title");
    titleWrap.append(
      element("h3", "", product.name),
      element(
        "span",
        "rs-product-code",
        product.code || "Код не указан"
      )
    );

    const status = element(
      "span",
      "rs-product-status " +
        (product.active ? "is-active" : "is-inactive"),
      product.active ? "Активен" : "Неактивен"
    );

    header.append(titleWrap, status);

    const details = element(
      "div", "rs-product-details"
    );

    details.append(
      makeDetail("Категория", product.categoryName),
      makeDetail("Ед. измерения", product.unit),
      makeDetail(
        "В кейсе",
        formatNumber(product.unitsPerCase)
      ),
      makeDetail(
        "В сливсе",
        formatNumber(product.unitsPerSleeve)
      )
    );

    const footer = element(
      "div", "rs-product-card-footer"
    );

    const more = element(
      "button", "rs-product-more", "Подробнее"
    );

    more.type = "button";
    more.disabled = saving;
    more.addEventListener(
      "click",
      () => openDetails(product),
      { signal: controller.signal }
    );

    footer.append(more);
    card.append(select, header, details, footer);

    return card;
  }

  function renderSelection() {
    const count = selected.size;

    fields.selectedCount.textContent =
      `Выбрано: ${count}`;

    fields.clear.disabled =
      saving || loading || count === 0;

    fields.activate.disabled =
      saving || loading || count === 0;

    fields.deactivate.disabled =
      saving || loading || count === 0;

    const visible = visibleProducts();

    const checkedCount = visible.filter(p =>
      selected.has(p.productId)
    ).length;

    fields.selectAll.checked =
      visible.length > 0 &&
      checkedCount === visible.length;

    fields.selectAll.indeterminate =
      checkedCount > 0 &&
      checkedCount < visible.length;

    fields.selectAll.disabled =
      saving || loading || !visible.length;
  }

  function render() {
    if (!alive()) return;

    const pages = Math.max(
      1, Math.ceil(filtered.length / PAGE_SIZE)
    );

    currentPage = Math.min(
      Math.max(1, currentPage),
      pages
    );

    const visible = visibleProducts();

    fields.list.replaceChildren();

    if (!visible.length) {
      fields.list.append(
        element(
          "div",
          "rs-products-empty",
          products.length
            ? "По выбранным фильтрам товары не найдены"
            : "В ассортименте ресторана нет товаров"
        )
      );
    } else {
      const fragment = document.createDocumentFragment();

      for (const product of visible) {
        fragment.append(makeCard(product));
      }

      fields.list.append(fragment);
    }

    fields.count.textContent =
      `Найдено товаров: ${filtered.length}`;

    fields.page.textContent =
      `Страница ${currentPage} из ${pages}`;

    fields.prev.disabled =
      loading || saving || currentPage <= 1;

    fields.next.disabled =
      loading || saving || currentPage >= pages;

    renderSelection();
  }

  function applyFilters(resetPage = true) {
    const query = fields.search.value
      .trim()
      .toLocaleLowerCase("ru");

    const category = fields.category.value;
    const status = fields.status.value;

    filtered = products.filter(product => {
      const matchesSearch =
        !query ||
        product.name.toLocaleLowerCase("ru")
          .includes(query) ||
        product.code.toLocaleLowerCase("ru")
          .includes(query);

      const matchesCategory =
        category === "all" ||
        product.categoryId === category;

      const matchesStatus =
        status === "all" ||
        (status === "active" && product.active) ||
        (status === "inactive" && !product.active);

      return matchesSearch &&
        matchesCategory &&
        matchesStatus;
    });

    if (resetPage) {
      currentPage = 1;
      selected.clear();
    }

    render();
  }

  async function fetchProducts() {
    const assignments = await fetchAll(
      db,
      "restaurant_products",
      "id,restaurant_id,product_id,is_active",
      q => q.eq("restaurant_id", restaurantId)
        .order("id")
    );

    const ids = [...new Set(
      assignments.map(row => row.product_id).filter(Boolean)
    )];

    const catalog = await fetchByIds(
      db,
      "products",
      "id,iiko_code,name,unit,category_id,is_active",
      ids
    );

    const categoryIds = [...new Set(
      catalog.map(p => p.category_id).filter(Boolean)
    )];

    const [categoryRows, packagingRows] =
      await Promise.all([
        fetchByIds(
          db,
          "product_categories",
          "id,name,is_active,sort_order",
          categoryIds
        ),
        fetchByIds(
          db,
          "product_packaging",
          "product_id,units_per_case,units_per_sleeve",
          ids
        )
      ]);

    const productMap = new Map(
      catalog.map(p => [p.id, p])
    );

    const categoryMap = new Map(
      categoryRows.map(c => [c.id, c])
    );

    const packagingMap = new Map(
      packagingRows.map(p => [p.product_id, p])
    );

    const rows = assignments.map(assignment => {
      const p = productMap.get(assignment.product_id);

      if (!p) return null;

      const category = categoryMap.get(p.category_id);
      const packaging = packagingMap.get(p.id);

      return {
        productId: p.id,
        assignmentId: assignment.id,
        code: p.iiko_code || "",
        name: p.name || "Без названия",
        unit: p.unit || "—",
        categoryId: p.category_id,
        categoryName: category?.name || "Без категории",
        unitsPerCase: packaging?.units_per_case,
        unitsPerSleeve: packaging?.units_per_sleeve,
        globalActive: p.is_active === true,
        restaurantActive: assignment.is_active === true,
        active:
          p.is_active === true &&
          assignment.is_active === true
      };
    }).filter(Boolean);

    rows.sort((a, b) =>
      a.name.localeCompare(b.name, "ru", {
        sensitivity: "base"
      })
    );

    return { rows, categories: categoryRows };
  }

  async function refresh() {
    if (!alive() || loading || saving) return;

    const version = ++requestVersion;
    loading = true;

    fields.refresh.disabled = true;
    fields.refresh.textContent = "Загрузка...";
    setError("");
    renderSelection();

    try {
      const result = await fetchProducts();

      if (!alive() || version !== requestVersion) return;

      products = result.rows;
      categories = result.categories;

      renderStats();
      renderCategories();
      applyFilters();

    } catch (error) {
      if (!alive() || version !== requestVersion) return;

      console.error("Settings products:", error);

      setError(
        "Не удалось загрузить товары: " + error.message
      );

      ui.toast("Ошибка загрузки товаров", "error");

    } finally {
      if (alive() && version === requestVersion) {
        loading = false;
        fields.refresh.disabled = false;
        fields.refresh.textContent = "Обновить";
        render();
      }
    }
  }

  async function changeActivation(isActive) {
    if (!alive() || saving || loading || !selected.size) {
      return;
    }

    const ids = [...selected];

    const targetProducts = products.filter(p =>
      selected.has(p.productId)
    );

    if (
      isActive &&
      targetProducts.some(p => !p.globalActive)
    ) {
      ui.toast(
        "Среди выбранных есть товары, " +
        "отключённые администратором",
        "warning"
      );
      return;
    }

    const action = isActive
      ? "активировать"
      : "деактивировать";

    const confirmed = await ui.confirm({
      title: isActive
        ? "Активация товаров"
        : "Деактивация товаров",
      message:
        `Вы действительно хотите ${action} ` +
        `${ids.length} товар(ов) для вашего ресторана?`,
      confirmText: isActive
        ? "Активировать"
        : "Деактивировать",
      cancelText: "Отмена",
      danger: !isActive
    });

    if (!confirmed || !alive()) return;

    saving = true;
    fields.refresh.disabled = true;
    fields.search.disabled = true;
    fields.category.disabled = true;
    fields.status.disabled = true;
    render();

    try {
      const { data, error } = await db.rpc(
        "restaurant_set_products_active",
        {
          p_product_ids: ids,
          p_is_active: isActive
        }
      );

      if (error) throw error;

      if (!data?.success) {
        throw new Error(
          "Сервер не подтвердил изменение статуса"
        );
      }

      if (!alive()) return;

      ui.toast(
        `Готово. Изменено товаров: ${data.updated}`,
        "success"
      );

      // Re-read the authoritative state from Supabase.
      // Saving stays locked until the request completes.
      const result = await fetchProducts();

      if (!alive()) return;

      products = result.rows;
      categories = result.categories;
      selected.clear();

      renderStats();
      renderCategories();
      applyFilters();

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Product activation:",
        error
      );

      setError(
        "Не удалось изменить статус товаров: " +
        error.message
      );

      ui.toast(
        "Ошибка изменения статуса товаров",
        "error"
      );

    } finally {
      if (alive()) {
        saving = false;
        fields.refresh.disabled = false;
        fields.search.disabled = false;
        fields.category.disabled = false;
        fields.status.disabled = false;
        render();
      }
    }
  }

  fields.search.addEventListener(
    "input",
    () => applyFilters(),
    { signal: controller.signal }
  );

  fields.category.addEventListener(
    "change",
    () => applyFilters(),
    { signal: controller.signal }
  );

  fields.status.addEventListener(
    "change",
    () => applyFilters(),
    { signal: controller.signal }
  );

  fields.refresh.addEventListener(
    "click",
    refresh,
    { signal: controller.signal }
  );

  fields.prev.addEventListener("click", () => {
    if (loading || saving || currentPage <= 1) return;
    currentPage--;
    render();
  }, { signal: controller.signal });

  fields.next.addEventListener("click", () => {
    if (loading || saving) return;

    const pages = Math.ceil(filtered.length / PAGE_SIZE);

    if (currentPage >= pages) return;
    currentPage++;
    render();
  }, { signal: controller.signal });

  fields.selectAll.addEventListener("change", () => {
    if (loading || saving) return;

    const ids = visibleProducts().map(p => p.productId);

    if (fields.selectAll.checked) {
      for (const id of ids) selected.add(id);
    } else {
      for (const id of ids) selected.delete(id);
    }

    render();
  }, { signal: controller.signal });

  fields.clear.addEventListener("click", () => {
    selected.clear();
    render();
  }, { signal: controller.signal });

  fields.activate.addEventListener(
    "click",
    () => changeActivation(true),
    { signal: controller.signal }
  );

  fields.deactivate.addEventListener(
    "click",
    () => changeActivation(false),
    { signal: controller.signal }
  );

  const ready = refresh();

  return {
    ready,
    refresh,

    cleanup() {
      disposed = true;
      requestVersion++;
      controller.abort();
      selected.clear();
    }
  };
}
