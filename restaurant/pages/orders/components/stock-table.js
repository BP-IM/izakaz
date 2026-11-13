
/*
 * IZAKAZ v0.3.0
 * Orders — Stock Table Component
 *
 * Cola: one product list
 * ABL: products grouped by category
 *
 * No Supabase writes.
 */

(function () {
  "use strict";

  const Quantity = window.IZAKAZOrdersQuantity;

  if (!Quantity) {
    throw new Error(
      "StockTable: quantity-utils.js not loaded"
    );
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function getValues(ctx, productId) {
    if (!(ctx.values instanceof Map)) {
      ctx.values = new Map();
    }

    if (!ctx.values.has(productId)) {
      ctx.values.set(
        productId,
        Quantity.emptyValues()
      );
    }

    return ctx.values.get(productId);
  }

  function getGroups(ctx) {
    const groups = new Map();

    for (const product of ctx.currentProducts || []) {
      const key = product.categoryId || "none";

      if (!groups.has(key)) {
        groups.set(key, {
          key,
          name: product.categoryName ||
            "Без категории",
          sort: Number(
            product.categorySort ?? 9999
          ),
          products: []
        });
      }

      groups.get(key).products.push(product);
    }

    return [...groups.values()].sort(
      (a, b) =>
        a.sort - b.sort ||
        a.name.localeCompare(b.name, "ru")
    );
  }

  function getVisibleProducts(ctx) {
    if (ctx.supplier !== "ABL") {
      return ctx.currentProducts || [];
    }

    const category = ctx.category;

    return (ctx.currentProducts || []).filter(
      product =>
        (product.categoryId || "none") ===
        category
    );
  }

  function getProgress(ctx) {
    return Quantity.getProgress(
      ctx.currentProducts || [],
      ctx.values
    );
  }

  function renderProgress(ctx, callbacks) {
    const progress = getProgress(ctx);

    const label = ctx.container.querySelector(
      "#roCountProgress"
    );

    if (label) {
      label.textContent =
        `Заполнено: ${progress.completed}/${progress.total}`;
    }

    const categoryBar = ctx.container.querySelector(
      "#roCategories"
    );

    if (categoryBar) {
      const groups = getGroups(ctx);

      categoryBar.querySelectorAll(
        "[data-category]"
      ).forEach(button => {
        const group = groups.find(
          item =>
            item.key === button.dataset.category
        );

        if (!group) return;

        const count = group.products.filter(
          product => {
            const values = getValues(
              ctx,
              product.id
            );

            return (
              Quantity.isCounted(values) &&
              Quantity.validateStock(
                product,
                values
              ).valid
            );
          }
        ).length;

        const counter = button.querySelector(
          ".ro-category-count"
        );

        if (counter) {
          counter.textContent =
            `${count}/${group.products.length}`;
        }
      });
    }

    callbacks.onProgressChange?.(progress);

    return progress;
  }

  function renderCategories(ctx, callbacks) {
    const bar = ctx.container.querySelector(
      "#roCategories"
    );

    if (!bar) {
      throw new Error(
        "StockTable: roCategories not found"
      );
    }

    bar.replaceChildren();
    bar.hidden = ctx.supplier !== "ABL";

    if (ctx.supplier !== "ABL") {
      return;
    }

    const groups = getGroups(ctx);

    if (
      !groups.some(
        group => group.key === ctx.category
      )
    ) {
      ctx.category = groups[0]?.key || null;
    }

    for (const group of groups) {
      const button = el(
        "button",
        "ro-category" +
          (ctx.category === group.key
            ? " is-active"
            : "")
      );

      button.type = "button";
      button.dataset.category = group.key;

      const name = el(
        "span",
        "",
        group.name
      );

      const counter = el(
        "span",
        "ro-category-count",
        `0/${group.products.length}`
      );

      button.append(name, counter);

      button.addEventListener(
        "click",
        () => {
          if (ctx.category === group.key) {
            return;
          }

          ctx.category = group.key;

          renderCategories(ctx, callbacks);
          renderProducts(ctx, callbacks);
          renderProgress(ctx, callbacks);
        },
        ctx.signal
          ? { signal: ctx.signal }
          : undefined
      );

      bar.append(button);
    }
  }

  function createInput(
    ctx,
    product,
    values,
    field,
    result,
    callbacks
  ) {
    const wrapper = el("label");

    const label =
      field === "cases"
        ? "Кейс"
        : field === "sleeves"
          ? "Сливс"
          : product.unit;

    wrapper.append(
      el("span", "", label)
    );

    const input = el(
      "input",
      "ui-input"
    );

    input.type = "text";
    input.autocomplete = "off";
    input.placeholder = "—";
    input.value = values[field] ?? "";

    const integerRequired =
      field === "cases" ||
      field === "sleeves" ||
      String(product.unit).toLowerCase() === "pcs";

    input.inputMode =
      integerRequired
        ? "numeric"
        : "decimal";

    const available =
      field === "cases"
        ? Number(product.unitsPerCase) > 0
        : field === "sleeves"
          ? Number(product.unitsPerSleeve) > 0
          : true;

    input.disabled = !available;

    input.setAttribute(
      "aria-label",
      `${product.name}: ${label}`
    );

    input.addEventListener(
      "input",
      () => {
        const next = input.value.trim();

        const validation = Quantity.validateField(
          field,
          next,
          product.unit
        );

        const nextValues = {
          ...getValues(ctx, product.id),
          [field]: next
        };

        const stockValidation =
          validation.valid
            ? Quantity.validateStock(
                product,
                nextValues
              )
            : validation;

        const valid =
          validation.valid &&
          stockValidation.valid;

        input.classList.toggle(
          "is-invalid",
          !valid
        );

        input.setAttribute(
          "aria-invalid",
          String(!valid)
        );

        input.title = valid
          ? ""
          : stockValidation.message;

        if (!valid) {
          result.textContent = "Ошибка";
          result.classList.add("is-invalid");

          callbacks.onValidityChange?.({
            productId: product.id,
            field,
            valid: false,
            message: stockValidation.message
          });

            updateRowStatus(
            input.closest(".ro-product"),
            product,
            nextValues
            );

          return;
        }

        result.classList.remove("is-invalid");

        ctx.values.set(
          product.id,
          nextValues
        );

        updateRowStatus(
        input.closest(".ro-product"),
        product,
        nextValues
        );

        const total = Quantity.calculateTotal(
          product,
          nextValues
        );

        result.textContent =
          total === null
            ? "—"
            : (
              Quantity.formatQuantity(total) +
              " " +
              product.unit
            );

        callbacks.onValidityChange?.({
          productId: product.id,
          field,
          valid: true,
          message: ""
        });

        callbacks.onChange?.({
          product,
          values: { ...nextValues },
          total
        });

        renderProgress(ctx, callbacks);
      },
      ctx.signal
        ? { signal: ctx.signal }
        : undefined
    );

    wrapper.append(input);

    return wrapper;
  }

  function updateRowStatus(row, product, values) {
    const inputs = row.querySelectorAll("input");

    const hasError = Array.from(inputs).some(
        input => input.getAttribute("aria-invalid") === "true"
    );

    const isComplete =
        Quantity.isCounted(values) &&
        Quantity.validateStock(product, values).valid;

    row.classList.toggle("ro-product--error", hasError);

    row.classList.toggle(
        "ro-product--counted",
        isComplete && !hasError
    );
  }

  function createProductRow(
    ctx,
    product,
    callbacks
  ) {
    const row = el(
        "div",
        ctx.supplier === "Cola"
            ? "ro-product ro-product--cola"
            : "ro-product"
    );

    row.dataset.productId = product.id;

    const name = el("div");

    name.append(
      el(
        "div",
        "ro-product-name",
        product.name
      )
    );

    name.append(
      el(
        "div",
        "ro-product-info",
        [
          product.code || "—",
          product.unit,
          "Кейс: " +
            (product.unitsPerCase ?? "—"),
          "Сливс: " +
            (product.unitsPerSleeve ?? "—")
        ].join(" · ")
      )
    );

    row.append(name);

    const values = getValues(
      ctx,
      product.id
    );

    const total = Quantity.calculateTotal(
      product,
      values
    );

    const result = el(
      "div",
      "ro-total",
      total === null
        ? "—"
        : (
          Quantity.formatQuantity(total) +
          " " +
          product.unit
        )
    );

    result.title = "Общий остаток";

    for (const field of Quantity.FIELDS) {
      row.append(
        createInput(
          ctx,
          product,
          values,
          field,
          result,
          callbacks
        )
      );
    }

    row.append(result);

    updateRowStatus(row, product, values);

    return row;
  }

  function renderProducts(ctx, callbacks) {
    const table = ctx.container.querySelector(
      "#roTable"
    );

    if (!table) {
      throw new Error(
        "StockTable: roTable not found"
      );
    }

    table.replaceChildren();

    const products = getVisibleProducts(ctx);

    if (!products.length) {
      table.append(
        el(
          "p",
          "ro-placeholder",
          "Нет активных товаров"
        )
      );

      return;
    }

    const fragment = document.createDocumentFragment();

    for (const product of products) {
      fragment.append(
        createProductRow(
          ctx,
          product,
          callbacks
        )
      );
    }

    table.append(fragment);
  }

  function render(ctx, callbacks = {}) {
    if (!ctx.container) {
      throw new Error(
        "StockTable: container missing"
      );
    }

    if (!(ctx.values instanceof Map)) {
      ctx.values = new Map();
    }

    renderCategories(ctx, callbacks);
    renderProducts(ctx, callbacks);

    return renderProgress(ctx, callbacks);
  }

  function reset(ctx, callbacks = {}) {
    ctx.values = new Map();
    ctx.category = null;

    return render(ctx, callbacks);
  }

  window.IZAKAZOrdersStockTable = Object.freeze({
    render,
    reset,
    getProgress
  });
})();
