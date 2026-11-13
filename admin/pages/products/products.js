
/* ==========================================================
   IZAKAZ v0.3.0 — PRODUCTS
   Version 7.4.6

   Products, categories, packaging, restaurant assignments,
   global/local statuses, safe product deletion.
   ========================================================== */

(function () {
  "use strict";

  let current = null;

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector("#" + id);

    const state = {
      active: true,
      busy: false,
      products: [],
      categories: [],
      packaging: [],
      restaurants: [],
      assignments: [],
      selectedProductIds: new Set(),
      version: 0,
      events: new AbortController()
    };

    current = state;

    const tbody = $("productTableBody");
    const addButton = $("productAddBtn");
    const refreshButton = $("productRefreshBtn");

    const alive = () => state.active && !signal?.aborted;

    function el(tag, className = "", text = null) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== null) node.textContent = String(text);
      return node;
    }

    function td(value, className = "") {
      return el("td", className, value ?? "");
    }

    function errorText(error) {
      const messages = {
        "23505": "Такая запись уже существует.",
        "23514": "Некорректные данные.",
        "23503": "Есть связанные данные.",
        "42501": "Недостаточно прав.",
        "42P17": "Обнаружена рекурсия RLS."
      };

      return messages[error?.code] ||
        error?.message ||
        "Неизвестная ошибка";
    }

    function showPageError(text = "") {
      const box = $("productListError");
      box.textContent = text;
      box.hidden = !text;
    }

    function showFormError(box, text = "") {
      box.textContent = text;
      box.hidden = !text;
    }

    function numberText(value) {
      if (value === null || value === undefined ||
          value === "") return "—";

      return new Intl.NumberFormat("ru-RU", {
        maximumFractionDigits: 4
      }).format(Number(value));
    }

    function categoryOf(product) {
      if (!product.category_id) return "Без категории";

      return state.categories.find(
        c => c.id === product.category_id
      )?.name || "Категория не найдена";
    }

    function packagingOf(productId) {
      return state.packaging.find(
        p => p.product_id === productId
      ) || null;
    }

    function assignmentsOf(productId) {
      return state.assignments.filter(
        a => a.product_id === productId
      );
    }

    function assignmentCount(productId) {
      const rows = assignmentsOf(productId);
      return {
        total: rows.length,
        active: rows.filter(a => a.is_active).length
      };
    }

    function btn(text, variant = "outline") {
      const node = ui.button(text, variant);
      node.type = "button";
      node.classList.add("btn-sm");
      return node;
    }

    function input(parent, labelText, type, value = "") {
      const label = el("label", "ui-field");
      const control = el("input", "ui-input");

      control.type = type;
      control.value = value ?? "";
      control.required = true;

      label.append(el("span", "", labelText), control);
      parent.appendChild(label);
      return control;
    }

    function select(
      parent, labelText, options, selected = ""
    ) {
      const label = el("label", "ui-field");
      const control = el("select", "ui-select");

      for (const option of options) {
        control.appendChild(
          new Option(option.label, option.value)
        );
      }

      control.value = selected;
      label.append(el("span", "", labelText), control);
      parent.appendChild(label);
      return control;
    }

    function footer(label) {
      const row = el("div", "ui-modal-footer");
      const cancel = btn("Отмена", "secondary");
      const submit = ui.button(label, "primary");

      submit.type = "submit";
      row.append(cancel, submit);

      return { row, cancel, submit };
    }

    function busy(value, buttons = null, label = "") {
      state.busy = value;

      if (buttons) {
        buttons.submit.disabled = value;
        buttons.cancel.disabled = value;
        buttons.submit.textContent =
          value ? "Сохранение..." : label;
      }
    }

    function categoryOptions(selected = "") {
      return [
        { label: "Без категории", value: "" },
        ...state.categories
          .filter(c => c.is_active || c.id === selected)
          .map(c => ({
            label: c.name +
              (c.is_active ? "" : " (неактивна)"),
            value: c.id
          }))
      ];
    }

    function supplierOptions() {
      return [
        { label: "Не назначен", value: "" },
        { label: "Cola", value: "Cola" },
        { label: "ABL", value: "ABL" }
      ];
    }

    function supplierOf(product) {
      return product.supplier || "Не назначен";
    }

    function unitOptions() {
      return [
        { label: "Штуки (шт)", value: "pcs" },
        { label: "Килограммы (кг)", value: "kg" },
        { label: "Литры (л)", value: "l" }
      ];
    }

    function packagingFields(parent, previous = null) {
      const caseField = input(
        parent,
        "Количество в кейсе",
        "number",
        previous?.units_per_case ?? ""
      );

      const sleeveField = input(
        parent,
        "Количество в сливсе",
        "number",
        previous?.units_per_sleeve ?? ""
      );

      for (const field of [caseField, sleeveField]) {
        field.required = false;
        field.min = "0.0001";
        field.max = "99999999.9999";
        field.step = "0.0001";
      }

      caseField.placeholder = "Например: 48";
      sleeveField.placeholder = "Например: 6";

      parent.appendChild(
        el(
          "p",
          "products-muted",
          "Пустое поле означает, что значение не задано."
        )
      );

      return { caseField, sleeveField };
    }

    function statusField(parent, initial = true) {
      const label = el("label", "ui-field");
      const row = el("span");
      const check = el("input");
      const text = el("span");

      check.type = "checkbox";
      check.checked = initial;

      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.gap = "8px";

      const updateText = () => {
        text.textContent = check.checked
          ? "Общий статус: Активен"
          : "Общий статус: Неактивен";
      };

      check.addEventListener("change", updateText);
      updateText();

      row.append(check, text);
      label.appendChild(row);
      parent.appendChild(label);

      return check;
    }

    function parsePackaging(caseField, sleeveField) {
      function parse(field) {
        const text = field.value.trim();
        if (!text) return null;

        const value = Number(text);

        if (
          !Number.isFinite(value) ||
          value <= 0 ||
          value > 99999999.9999 ||
          Math.abs(
            value * 10000 - Math.round(value * 10000)
          ) > 0.00001
        ) {
          throw new Error(
            "Количество должно быть положительным " +
            "числом с точностью до 4 знаков."
          );
        }

        return value;
      }

      return {
        units_per_case: parse(caseField),
        units_per_sleeve: parse(sleeveField)
      };
    }

    function readProductForm(fields) {
      const iiko_code = fields.code.value.trim();
      const name = fields.name.value.trim();

      if (
        !iiko_code ||
        iiko_code.length > 100 ||
        !name ||
        name.length > 250
      ) {
        throw new Error(
          "Заполните код iiko и наименование."
        );
      }

      if (!["pcs", "kg", "l"].includes(fields.unit.value)) {
        throw new Error("Некорректная единица измерения.");
      }

      return {
        iiko_code,
        name,
        category_id: fields.category.value || null,
        supplier: fields.supplier.value || null,
        unit: fields.unit.value,
        is_active: fields.active.checked
      };
    }

    // ======================================================
    // STATISTICS
    // ======================================================

    function renderStats() {
      $("productStatTotal").textContent =
        state.products.length;

      $("productStatActive").textContent =
        state.products.filter(p => p.is_active).length;

      $("productStatInactive").textContent =
        state.products.filter(p => !p.is_active).length;

      $("productStatNoCategory").textContent =
        state.products.filter(p => !p.category_id).length;
    }

    function renderCategoryFilter() {
      const field = $("productCategoryFilter");
      const previous = field.value;

      field.replaceChildren(
        new Option("Все категории", "all"),
        new Option("Без категории", "none")
      );

      for (const category of state.categories) {
        field.appendChild(
          new Option(category.name, category.id)
        );
      }

      field.value = Array.from(field.options).some(
        o => o.value === previous
      ) ? previous : "all";
    }

    function filteredProducts() {
      const query = $("productSearch")
        .value.trim().toLowerCase();

      const category = $("productCategoryFilter").value;
      const status = $("productStatusFilter").value;
      const supplier = $("productSupplierFilter").value;

      return state.products.filter(p => {
        const text = `${p.iiko_code} ${p.name}`.toLowerCase();

        const categoryMatch =
          category === "all" ||
          (category === "none" && !p.category_id) ||
          p.category_id === category;

        const statusMatch =
          status === "all" ||
          (status === "active" && p.is_active) ||
          (status === "inactive" && !p.is_active);

        const supplierMatch = supplier === "all" ||
          (supplier === "none" && !p.supplier) ||
          p.supplier === supplier;

        return text.includes(query) &&
          categoryMatch && statusMatch && supplierMatch;
      });
    }

    // ======================================================
    // PRODUCTS TABLE
    // ======================================================

    function renderTable() {
      if (!alive()) return;

      tbody.replaceChildren();

      const products = filteredProducts();
      $("productEmpty").hidden = products.length !== 0;

      const visibleIds = new Set(products.map(p => p.id));
      const allVisibleSelected = products.length > 0 &&
        products.every(p => state.selectedProductIds.has(p.id));
      const selectAll = $("productSelectAll");
      selectAll.checked = allVisibleSelected;
      selectAll.indeterminate = !allVisibleSelected &&
        products.some(p => state.selectedProductIds.has(p.id));
      updateSelectionToolbar();

      const units = {
        pcs: "шт",
        kg: "кг",
        l: "л"
      };

      for (const product of products) {
        const tr = el("tr");

        const checkCell = el("td");
        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.checked = state.selectedProductIds.has(product.id);
        checkbox.setAttribute("aria-label", "Выбрать " + product.name);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) state.selectedProductIds.add(product.id);
          else state.selectedProductIds.delete(product.id);
          updateSelectionToolbar();
          const all = $("productSelectAll");
          all.checked = products.every(p => state.selectedProductIds.has(p.id));
          all.indeterminate = !all.checked && products.some(
            p => state.selectedProductIds.has(p.id)
          );
        }, {signal: state.events.signal});
        checkCell.appendChild(checkbox);

        tr.append(
          checkCell,
          td(product.iiko_code, "products-code"),
          td(product.name, "products-name"),
          td(categoryOf(product), "products-category"),
          td(supplierOf(product), "products-supplier"),
          td(units[product.unit] || product.unit)
        );

        const packing = packagingOf(product.id);
        const packingCell = el("td");

        packingCell.append(
          el(
            "div",
            "products-number",
            numberText(packing?.units_per_case)
          ),
          el(
            "div",
            "products-muted",
            "Сливс: " +
              numberText(packing?.units_per_sleeve)
          )
        );

        tr.appendChild(packingCell);

        const assigned = assignmentCount(product.id);
        const assignmentCell = el("td");

        assignmentCell.append(
          el(
            "div",
            "products-number",
            String(assigned.total)
          ),
          el(
            "div",
            "products-muted",
            `Активно: ${assigned.active}`
          )
        );

        tr.appendChild(assignmentCell);

        const statusCell = el("td");
        statusCell.appendChild(
          ui.status(
            product.is_active ? "Активен" : "Неактивен",
            product.is_active ? "active" : "inactive"
          )
        );

        tr.appendChild(statusCell);

        const actionCell = el("td");
        const actions = el("div", "products-actions");

        Object.assign(actions.style, {
          display: "flex",
          flexWrap: "wrap",
          gap: "8px"
        });

        const details = btn("Подробнее");
        const edit = btn("Изменить");
        const restaurants = btn("Рестораны");
        const remove = btn("Удалить");

        remove.style.color = "#dc2626";
        remove.style.borderColor = "#f1b6b6";

        const options = { signal: state.events.signal };

        details.addEventListener(
          "click", () => openDetails(product), options
        );

        edit.addEventListener(
          "click", () => openProductForm(product), options
        );

        restaurants.addEventListener(
          "click",
          () => openRestaurantModal(product),
          options
        );

        remove.addEventListener(
          "click", () => deleteProduct(product), options
        );

        actions.append(details, edit, restaurants, remove);
        actionCell.appendChild(actions);
        tr.appendChild(actionCell);

        tbody.appendChild(tr);
      }
    }

    // ======================================================
    // BULK SUPPLIER ASSIGNMENT
    // ======================================================

    function updateSelectionToolbar() {
      const count = state.selectedProductIds.size;
      $("productSelectedCount").textContent = `Выбрано: ${count}`;
      $("productBulkSupplierBtn").disabled = count === 0 || state.busy;
      $("productClearSelectionBtn").disabled = count === 0 || state.busy;
    }

    async function openBulkSupplierModal() {
      if (!alive() || state.busy || !state.selectedProductIds.size) return;
      const ids = [...state.selectedProductIds];
      const form = el("form");
      const body = el("div", "ui-modal-body");
      body.appendChild(el("p", "products-muted", `Выбрано товаров: ${ids.length}`));
      const supplier = select(body, "Назначить поставщика", supplierOptions(), "");
      const errorBox = el("div", "ui-error");
      errorBox.hidden = true;
      body.appendChild(errorBox);
      const controls = footer("Применить");
      form.append(body, controls.row);
      ui.openModal({
        title: "Массовое назначение поставщика",
        subtitle: "Изменения затронут общий каталог всех ресторанов",
        content: form,
        canClose: () => !state.busy
      });
      controls.cancel.addEventListener("click", () => {
        if (!state.busy) ui.closeModal();
      });
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!alive() || state.busy) return;
        showFormError(errorBox, "");
        const nextSupplier = supplier.value || null;
        if (![null, "Cola", "ABL"].includes(nextSupplier)) {
          showFormError(errorBox, "Некорректный поставщик.");
          return;
        }
        const changedIds = ids.filter(id =>
          (state.products.find(p => p.id === id)?.supplier || null) !== nextSupplier
        );
        if (!changedIds.length) {
          ui.closeModal();
          ui.toast("Нет изменений.");
          return;
        }
        busy(true, controls, "Применить");
        updateSelectionToolbar();
        let updated = 0;
        try {
          // Bounded batches prevent overly long PostgREST URLs.
          for (let index = 0; index < changedIds.length; index += 100) {
            if (!alive()) return;
            const batch = changedIds.slice(index, index + 100);
            const { data, error } = await db.from("products")
              .update({ supplier: nextSupplier })
              .in("id", batch)
              .select("id");
            if (error) throw error;
            if ((data || []).length !== batch.length) {
              throw new Error("Часть товаров не обновилась. Проверьте права доступа.");
            }
            updated += batch.length;
          }
          if (!alive()) return;
          state.selectedProductIds.clear();
          busy(false, controls, "Применить");
          ui.closeModal();
          ui.toast(`Поставщик назначен: ${updated} товаров.`);
          await loadProducts();
        } catch (error) {
          if (!alive()) return;
          showFormError(errorBox,
            `${errorText(error)} Обновлено до ошибки: ${updated}. ` +
            "Нажмите «Обновить» после закрытия окна."
          );
        } finally {
          busy(false, controls, "Применить");
          if (alive()) updateSelectionToolbar();
        }
      });
    }

    // ======================================================
    // PRODUCT DETAILS
    // ======================================================

    function openDetails(product) {
      if (!alive() || state.busy) return;

      const content = el("div");
      const body = el("div", "ui-modal-body");
      const foot = el("div", "ui-modal-footer");

      const pack = packagingOf(product.id);
      const assigned = assignmentCount(product.id);

      const fields = [
        ["Код iiko", product.iiko_code],
        ["Наименование", product.name],
        ["Категория", categoryOf(product)],
        ["Поставщик", supplierOf(product)],
        ["Единица", product.unit],
        [
          "Штук в кейсе",
          numberText(pack?.units_per_case)
        ],
        [
          "Штук в сливсе",
          numberText(pack?.units_per_sleeve)
        ],
        ["Ресторанов", assigned.total],
        ["Активных привязок", assigned.active],
        [
          "Общий статус",
          product.is_active ? "Активен" : "Неактивен"
        ]
      ];

      for (const [label, value] of fields) {
        const row = el("div", "ui-field");
        row.append(
          el("span", "", label),
          el("div", "products-name", value)
        );
        body.appendChild(row);
      }

      const close = btn("Закрыть", "secondary");
      close.addEventListener("click", () => ui.closeModal());

      foot.appendChild(close);
      content.append(body, foot);

      ui.openModal({
        title: "Информация о товаре",
        subtitle: product.iiko_code,
        content
      });
    }

    // ======================================================
    // CREATE CATEGORY
    // ======================================================

    function openCategoryModal() {
      if (!alive() || state.busy) return;

      const form = el("form");
      const body = el("div", "ui-modal-body");

      const name = input(
        body, "Название категории", "text"
      );

      name.maxLength = 100;
      name.placeholder = "Например: Freezer";

      const order = input(
        body, "Порядок отображения", "number", "0"
      );

      order.min = "0";
      order.step = "1";

      const active = statusField(body, true);

      const errorBox = el("div", "ui-error");
      errorBox.hidden = true;
      body.appendChild(errorBox);

      const controls = footer("Создать категорию");
      form.append(body, controls.row);

      ui.openModal({
        title: "Добавить категорию",
        subtitle: "Категория общего каталога",
        content: form,
        canClose: () => !state.busy
      });

      controls.cancel.addEventListener("click", () => {
        if (!state.busy) ui.closeModal();
      });

      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!alive() || state.busy) return;

        const categoryName = name.value.trim();
        const sortOrder = Number(order.value);

        showFormError(errorBox);

        if (
          categoryName.length < 1 ||
          categoryName.length > 100 ||
          !Number.isSafeInteger(sortOrder) ||
          sortOrder < 0
        ) {
          showFormError(
            errorBox, "Проверьте название и порядок."
          );
          return;
        }

        busy(true, controls, "Создать категорию");

        try {
          const { error } = await db
            .from("product_categories")
            .insert({
              name: categoryName,
              sort_order: sortOrder,
              is_active: active.checked
            });

          if (error) throw error;
          if (!alive()) return;

          busy(false);
          ui.closeModal();
          ui.toast("Категория добавлена.");

          await loadProducts();
        } catch (error) {
          if (alive()) {
            showFormError(errorBox, errorText(error));
          }
        } finally {
          busy(false, controls, "Создать категорию");
        }
      });
    }

    // ======================================================
    // CREATE / EDIT PRODUCT
    // ======================================================

    function openProductForm(product = null) {
      if (!alive() || state.busy) return;

      const editing = Boolean(product);
      const oldPacking = product
        ? packagingOf(product.id)
        : null;

      const form = el("form");
      const body = el("div", "ui-modal-body");

      const code = input(
        body,
        "Код iiko",
        "text",
        product?.iiko_code ?? ""
      );

      code.maxLength = 100;
      code.placeholder = "Например: 0204-P";

      const name = input(
        body,
        "Наименование",
        "text",
        product?.name ?? ""
      );

      name.maxLength = 250;
      name.placeholder = "Название товара";

      const category = select(
        body,
        "Категория",
        categoryOptions(product?.category_id),
        product?.category_id || ""
      );

      const supplier = select(
        body, "Поставщик", supplierOptions(), product?.supplier || ""
      );

      const unit = select(
        body,
        "Единица измерения",
        unitOptions(),
        product?.unit || "pcs"
      );

      const { caseField, sleeveField } =
        packagingFields(body, oldPacking);

      const active = statusField(
        body,
        product?.is_active ?? true
      );

      body.appendChild(
        el(
          "p",
          "products-muted",
          "Общий статус влияет на все рестораны. " +
          "Индивидуальные статусы ресторанов сохраняются."
        )
      );

      const errorBox = el("div", "ui-error");
      errorBox.hidden = true;
      body.appendChild(errorBox);

      const label = editing
        ? "Сохранить изменения"
        : "Добавить товар";

      const controls = footer(label);
      form.append(body, controls.row);

      ui.openModal({
        title: editing ? "Изменить товар" : "Добавить товар",
        subtitle: editing
          ? product.iiko_code
          : "Новый товар общего каталога",
        content: form,
        canClose: () => !state.busy
      });

      controls.cancel.addEventListener("click", () => {
        if (!state.busy) ui.closeModal();
      });

      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!alive() || state.busy) return;

        let payload;
        let packing;

        showFormError(errorBox);

        try {
          payload = readProductForm({
            code, name, category, supplier, unit, active
          });

          packing = parsePackaging(
            caseField,
            sleeveField
          );
        } catch (error) {
          showFormError(errorBox, errorText(error));
          return;
        }

        const duplicate = state.products.some(p =>
          p.id !== product?.id &&
          p.iiko_code.toLowerCase() ===
            payload.iiko_code.toLowerCase()
        );

        if (duplicate) {
          showFormError(
            errorBox,
            "Товар с таким кодом iiko уже существует."
          );
          return;
        }

        const productChanged = !editing ||
          payload.iiko_code !== product.iiko_code ||
          payload.name !== product.name ||
          payload.category_id !== product.category_id ||
          payload.supplier !== (product.supplier || null) ||
          payload.unit !== product.unit ||
          payload.is_active !== product.is_active;

        const oldCase = oldPacking?.units_per_case == null
          ? null : Number(oldPacking.units_per_case);

        const oldSleeve = oldPacking?.units_per_sleeve == null
          ? null : Number(oldPacking.units_per_sleeve);

        const packingChanged = !editing ||
          packing.units_per_case !== oldCase ||
          packing.units_per_sleeve !== oldSleeve;

        if (!productChanged && !packingChanged) {
          ui.closeModal();
          ui.toast("Нет изменений.");
          return;
        }

        busy(true, controls, label);

        let catalogSaved = false;

        try {
          let productId = product?.id;

          if (!editing) {
            const { data, error } = await db
              .from("products")
              .insert(payload)
              .select("id")
              .single();

            if (error) throw error;

            productId = data.id;
            catalogSaved = true;
          } else if (productChanged) {
            const { error } = await db
              .from("products")
              .update(payload)
              .eq("id", productId)
              .select("id")
              .single();

            if (error) throw error;
            catalogSaved = true;
          }

          if (packingChanged) {
            const hasPacking =
              packing.units_per_case !== null ||
              packing.units_per_sleeve !== null;

            if (editing || hasPacking) {
              const { error } = await db
                .from("product_packaging")
                .upsert(
                  {
                    product_id: productId,
                    ...packing
                  },
                  {
                    onConflict: "product_id"
                  }
                );

              if (error) throw error;
            }
          }

          if (!alive()) return;

          busy(false);
          ui.closeModal();

          ui.toast(
            editing
              ? "Товар успешно обновлен."
              : "Товар успешно добавлен."
          );

          await loadProducts();
        } catch (error) {
          if (!alive()) return;

          console.error("Save product:", error);

          showFormError(
            errorBox,
            (catalogSaved
              ? "Часть изменений сохранена. "
              : "") +
            errorText(error) +
            " Проверьте данные перед повтором."
          );
        } finally {
          busy(false, controls, label);
        }
      });
    }

    // ======================================================
    // RESTAURANT ASSIGNMENTS
    // ======================================================

    function openRestaurantModal(product) {
      if (!alive() || state.busy) return;

      const content = el("div");
      const body = el("div", "ui-modal-body");
      const foot = el("div", "ui-modal-footer");

      body.appendChild(
        el(
          "p",
          "products-muted",
          product.is_active
            ? "Общий статус активен. Настройки ресторанов " +
              "изменяются отдельно."
            : "Товар отключен глобально. " +
              "Локальные статусы сохраняются."
        )
      );

      const errorBox = el("div", "ui-error");
      errorBox.hidden = true;
      body.appendChild(errorBox);

      const list = el("div");
      body.appendChild(list);

      const close = btn("Закрыть", "secondary");

      close.addEventListener("click", () => {
        if (!state.busy) ui.closeModal();
      });

      foot.appendChild(close);
      content.append(body, foot);

      function findAssignment(restaurantId) {
        return state.assignments.find(a =>
          a.product_id === product.id &&
          a.restaurant_id === restaurantId
        );
      }

      function renderAssignments() {
        list.replaceChildren();

        if (!state.restaurants.length) {
          list.appendChild(
            el("p", "products-muted", "Рестораны не найдены.")
          );
          return;
        }

        for (const restaurant of state.restaurants) {
          const assignment = findAssignment(restaurant.id);

          const card = el("div");
          card.style.padding = "14px 0";
          card.style.borderBottom =
            "1px solid var(--border-color, #e5e7eb)";

          const header = el("div");
          Object.assign(header.style, {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap"
          });

          const info = el("div");

          info.appendChild(
            el(
              "div",
              "products-name",
              `${restaurant.code} — ${restaurant.name}`
            )
          );

          const status = el("div", "products-muted");

          if (!assignment) {
            status.textContent = "Не привязан";
          } else if (!product.is_active) {
            status.textContent = assignment.is_active
              ? "Локально активен · отключен глобально"
              : "Локально неактивен · отключен глобально";
          } else {
            status.textContent = assignment.is_active
              ? "Активен"
              : "Неактивен";
          }

          if (!restaurant.is_active) {
            status.textContent += " · Ресторан неактивен";
          }

          info.appendChild(status);

          const controls = el("div");
          Object.assign(controls.style, {
            display: "flex",
            alignItems: "center",
            gap: "8px",
            flexWrap: "wrap"
          });

          if (!assignment) {
            const assign = btn("Привязать", "primary");

            assign.disabled =
              state.busy || !restaurant.is_active;

            assign.addEventListener("click", async () => {
              if (!alive() || state.busy) return;

              await runOperation(
                async () => {
                  const { error } = await db
                    .from("restaurant_products")
                    .insert({
                      restaurant_id: restaurant.id,
                      product_id: product.id,
                      is_active: true
                    });

                  if (error) throw error;
                },
                "Товар привязан к ресторану."
              );
            });

            controls.appendChild(assign);
          } else {
            const label = el("label");

            Object.assign(label.style, {
              display: "flex",
              alignItems: "center",
              gap: "8px"
            });

            const toggle = el("input");
            toggle.type = "checkbox";
            toggle.checked = assignment.is_active;
            toggle.disabled = state.busy;

            label.append(
              toggle,
              el(
                "span",
                "",
                assignment.is_active
                  ? "Активен"
                  : "Неактивен"
              )
            );

            toggle.addEventListener("change", async () => {
              if (!alive() || state.busy) {
                toggle.checked = assignment.is_active;
                return;
              }

              const nextStatus = toggle.checked;

              await runOperation(
                async () => {
                  const { error } = await db
                    .from("restaurant_products")
                    .update({ is_active: nextStatus })
                    .eq("id", assignment.id)
                    .eq("is_active", assignment.is_active)
                    .select("id")
                    .single();

                  if (error) throw error;
                },
                nextStatus
                  ? "Товар активирован для ресторана."
                  : "Товар деактивирован для ресторана."
              );
            });

            const unassign = btn("Отвязать");
            unassign.style.color = "#dc2626";
            unassign.style.borderColor = "#f1b6b6";
            unassign.disabled = state.busy;

            unassign.addEventListener("click", async () => {
              if (!alive() || state.busy) return;

              ui.closeModal();

              const accepted = await ui.confirm({
                title: "Отвязать товар?",
                message:
                  `Удалить «${product.name}» из списка ` +
                  `ресторана «${restaurant.name}»? ` +
                  "Товар останется в общем каталоге.",
                confirmText: "Отвязать",
                cancelText: "Отмена",
                danger: true
              });

              if (!alive()) return;

              if (!accepted) {
                openRestaurantModal(product);
                return;
              }

              await runOperation(
                async () => {
                  const { error } = await db
                    .from("restaurant_products")
                    .delete()
                    .eq("id", assignment.id)
                    .select("id")
                    .single();

                  if (error) throw error;
                },
                "Товар отвязан от ресторана.",
                true
              );
            });

            controls.append(label, unassign);
          }

          header.append(info, controls);
          card.appendChild(header);
          list.appendChild(card);
        }
      }

      async function runOperation(
        operation,
        successText,
        reopen = false
      ) {
        if (!alive() || state.busy) return;

        state.busy = true;
        showFormError(errorBox);
        renderAssignments();

        let saved = false;

        try {
          await operation();
          saved = true;

          if (!alive()) return;

          await loadProducts();

          if (!alive()) return;

          ui.toast(successText);
        } catch (error) {
          if (!alive()) return;

          console.error("Restaurant assignment:", error);

          if (saved) {
            showPageError(
              "Изменение сохранено, но список не обновился. " +
              "Нажмите «Обновить»."
            );
          } else if (reopen) {
            ui.toast(
              "Ошибка привязки: " + errorText(error)
            );
          } else {
            showFormError(errorBox, errorText(error));
          }
        } finally {
          state.busy = false;

          if (alive()) {
            if (reopen) {
              openRestaurantModal(product);
            } else {
              renderAssignments();
            }
          }
        }
      }

      ui.openModal({
        title: "Привязка к ресторанам",
        subtitle: `${product.iiko_code} — ${product.name}`,
        content,
        canClose: () => !state.busy
      });

      renderAssignments();
    }

    // ======================================================
    // DELETE PRODUCT — 7.4.6
    // ======================================================

    async function deleteProduct(product) {
      if (!alive() || state.busy) return;

      const accepted = await ui.confirm({
        title: "Удалить товар навсегда?",
        message:
          `Товар «${product.iiko_code} — ${product.name}» ` +
          "будет полностью удалён из каталога. " +
          "Его упаковка и привязки ко всем ресторанам " +
          "также будут удалены. Восстановление невозможно. " +
          "Если к товару есть заявки на изменение, " +
          "удаление будет запрещено.",
        confirmText: "Удалить навсегда",
        cancelText: "Отмена",
        danger: true
      });

      if (!accepted || !alive() || state.busy) return;

      state.busy = true;
      refreshButton.disabled = true;
      showPageError("");

      let deleted = false;

      try {
        const { data, error } = await db.rpc(
          "delete_product",
          {
            p_product_id: product.id
          }
        );

        if (error) throw error;

        if (data?.success !== true) {
          throw new Error(
            data?.message || "Не удалось удалить товар."
          );
        }

        deleted = true;

        if (!alive()) return;

        ui.toast("Товар успешно удалён.");

        await loadProducts();
      } catch (error) {
        if (!alive()) return;

        console.error("Delete product:", error);

        showPageError(
          deleted
            ? "Товар удалён, но список не обновился. " +
              "Нажмите «Обновить». " + errorText(error)
            : "Ошибка удаления товара: " +
              errorText(error)
        );
      } finally {
        state.busy = false;

        if (alive()) {
          refreshButton.disabled = false;
        }
      }
    }

    // ======================================================
    // LOAD PRODUCTS
    // ======================================================

    // Supabase/PostgREST can cap a single response at 1000 rows.
    // Fetch in bounded pages to avoid silently missing assignments
    // when the number of restaurants and products grows.
    async function fetchAllRows(table, columns, applyOrder = q => q) {
      const pageSize = 500;
      const all = [];
      let from = 0;

      while (true) {
        if (!alive()) return all;

        const query = applyOrder(
          db.from(table).select(columns)
        ).range(from, from + pageSize - 1).abortSignal(signal);

        const { data, error } = await query;
        if (error) throw error;

        const chunk = data || [];
        all.push(...chunk);

        if (chunk.length < pageSize) break;
        from += pageSize;
      }

      return all;
    }

    async function loadProducts() {
      if (!alive()) return;

      const version = ++state.version;

      refreshButton.disabled = true;
      showPageError("");

      try {
        const [products, categories, packaging, assignments, restaurants] =
          await Promise.all([
            fetchAllRows(
              "products",
              "id,iiko_code,name,category_id,supplier,unit,is_active",
              q => q.order("name").order("id")
            ),
            fetchAllRows(
              "product_categories",
              "id,name,is_active,sort_order",
              q => q.order("sort_order").order("name").order("id")
            ),
            fetchAllRows(
              "product_packaging",
              "product_id,units_per_case,units_per_sleeve",
              q => q.order("product_id")
            ),
            fetchAllRows(
              "restaurant_products",
              "id,restaurant_id,product_id,is_active",
              q => q.order("id")
            ),
            fetchAllRows(
              "restaurants",
              "id,code,name,is_active",
              q => q.order("code").order("id")
            )
          ]);

        if (!alive() || version !== state.version) return;

        state.products = products;
        state.categories = categories;
        state.packaging = packaging;
        state.assignments = assignments;
        state.restaurants = restaurants;
        const loadedIds = new Set(products.map(p => p.id));
        state.selectedProductIds = new Set(
          [...state.selectedProductIds].filter(id => loadedIds.has(id))
        );

        renderCategoryFilter();
        renderStats();
        renderTable();
      } catch (error) {
        if (!alive()) return;

        console.error("Products loading:", error);

        showPageError(
          "Ошибка загрузки товаров: " +
            errorText(error)
        );

        throw error;
      } finally {
        if (alive() && version === state.version) {
          refreshButton.disabled = false;
        }
      }
    }

    // ======================================================
    // INITIALIZATION
    // ======================================================

    const categoryButton = btn(
      "+ Добавить категорию",
      "outline"
    );

    categoryButton.id = "productAddCategoryBtn";

    addButton.before(categoryButton);
    addButton.disabled = false;

    await loadProducts();

    if (!alive()) return;

    const options = { signal: state.events.signal };

    addButton.addEventListener(
      "click",
      () => openProductForm(),
      options
    );

    categoryButton.addEventListener(
      "click",
      openCategoryModal,
      options
    );

    $("productSearch").addEventListener(
      "input",
      renderTable,
      options
    );

    $("productCategoryFilter").addEventListener(
      "change",
      renderTable,
      options
    );

    $("productStatusFilter").addEventListener(
      "change",
      renderTable,
      options
    );

    $("productSupplierFilter").addEventListener(
      "change", renderTable, options
    );

    $("productSelectAll").addEventListener("change", event => {
      for (const product of filteredProducts()) {
        if (event.target.checked) state.selectedProductIds.add(product.id);
        else state.selectedProductIds.delete(product.id);
      }
      renderTable();
    }, options);

    $("productBulkSupplierBtn").addEventListener(
      "click", openBulkSupplierModal, options
    );

    $("productClearSelectionBtn").addEventListener("click", () => {
      state.selectedProductIds.clear();
      renderTable();
    }, options);

    refreshButton.addEventListener(
      "click",
      () => {
        if (!state.busy) {
          loadProducts().catch(console.error);
        }
      },
      options
    );
  }

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.version++;
    current.events.abort();

    window.AdminUI.closeModal();
    current = null;
  }

  window.AdminPageLoader.register("products", {
    init,
    cleanup
  });
})();
