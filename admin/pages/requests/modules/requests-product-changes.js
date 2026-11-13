
/* ==========================================================
   IZAKAZ v0.3.0 — PRODUCT CHANGE REQUESTS
   Version 7.6.6.1
   Lazy Loading / Admin Panel

   Изменение существующих товаров:
   - Категория
   - Единица измерения
   - Количество в кейсе
   - Количество в сливсе

   Изменения применяются ко всем ресторанам.
   ========================================================== */

const UNITS = [
  { value: "pcs", text: "Штуки (шт)" },
  { value: "kg", text: "Килограммы (кг)" },
  { value: "l", text: "Литры (л)" }
];

const CHANGE_FIELDS = [
  {
    key: "category_id",
    label: "Категория"
  },
  {
    key: "unit",
    label: "Единица измерения"
  },
  {
    key: "units_per_case",
    label: "Количество в кейсе"
  },
  {
    key: "units_per_sleeve",
    label: "Количество в сливсе"
  }
];

function element(tag, className = "", text = null) {
  const node = document.createElement(tag);

  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);

  return node;
}

function createField(parent, label, control) {
  const wrapper = element("label", "ui-field");

  wrapper.append(
    element("span", "", label),
    control
  );

  parent.append(wrapper);

  return control;
}

function createSelect(options, value) {
  const control = element("select", "ui-select");

  for (const option of options) {
    control.add(
      new Option(option.text, option.value)
    );
  }

  control.value = value ?? "";

  return control;
}

function createNumber(value) {
  const control = element("input", "ui-input");

  control.type = "number";
  control.step = "0.0001";
  control.min = "0.0001";
  control.max = "99999999.9999";
  control.value = value ?? "";
  control.placeholder = "Не указано";

  return control;
}

function parseNumber(control, label) {
  const raw = control.value.trim();

  if (!raw) return null;

  const number = Number(raw);

  if (
    !Number.isFinite(number) ||
    number <= 0 ||
    number > 99999999.9999 ||
    Math.abs(
      number * 10000 - Math.round(number * 10000)
    ) > 0.00001
  ) {
    throw new Error(
      label +
      ": введите положительное число " +
      "с максимум 4 знаками после запятой."
    );
  }

  return number;
}

function validateRequest(request) {
  if (
    request.category !== "product_change" ||
    !["new", "in_review"].includes(request.status) ||
    request.payload?.operation !== "update_product" ||
    request.payload?.test_only === true
  ) {
    throw new Error(
      "Эту заявку нельзя обработать как изменение товара."
    );
  }

  if (
    !request.payload?.product_id ||
    !request.payload?.iiko_code ||
    !request.payload?.changes ||
    typeof request.payload.changes !== "object" ||
    Array.isArray(request.payload.changes)
  ) {
    throw new Error(
      "Некорректная структура данных заявки."
    );
  }
}

function formatValue(key, value, categories) {
  if (value === null || value === undefined) {
    return "Не указано";
  }

  if (key === "category_id") {
    return categories.find(
      category => category.id === value
    )?.name || value;
  }

  if (key === "unit") {
    return UNITS.find(
      unit => unit.value === value
    )?.text || value;
  }

  return String(value);
}

function makeComparison(
  request,
  categories,
  currentValues
) {
  const wrapper = element("div", "rq-payload");

  for (const field of CHANGE_FIELDS) {
    const key = field.key;
    const changes = request.payload.changes;

    if (!Object.prototype.hasOwnProperty.call(
      changes, key
    )) {
      continue;
    }

    const row = element("div", "rq-payload-row");
    const values = element("div");

    const oldValue = currentValues?.[key];
    const newValue = changes[key];

    values.append(
      element(
        "div",
        "",
        "Сейчас: " +
        formatValue(key, oldValue, categories)
      ),
      element(
        "strong",
        "",
        "Предлагается: " +
        formatValue(key, newValue, categories)
      )
    );

    row.append(
      element("span", "", field.label),
      values
    );

    wrapper.append(row);
  }

  return wrapper;
}

async function loadProductData(db, productId) {
  const [productResult, packagingResult, categoryResult] =
    await Promise.all([
      db.from("products")
        .select("id,iiko_code,name,category_id,unit")
        .eq("id", productId)
        .single(),

      db.from("product_packaging")
        .select("units_per_case,units_per_sleeve")
        .eq("product_id", productId)
        .maybeSingle(),

      db.from("product_categories")
        .select("id,name,is_active")
        .order("name")
    ]);

  if (productResult.error) {
    throw productResult.error;
  }

  if (packagingResult.error) {
    throw packagingResult.error;
  }

  if (categoryResult.error) {
    throw categoryResult.error;
  }

  if (!productResult.data) {
    throw new Error("Товар не найден.");
  }

  const product = productResult.data;
  const packaging = packagingResult.data || {};

  return {
    product,
    categories: categoryResult.data || [],
    current: {
      category_id: product.category_id,
      unit: product.unit,
      units_per_case: packaging.units_per_case ?? null,
      units_per_sleeve: packaging.units_per_sleeve ?? null
    }
  };
}

/* ==========================================================
   EDIT PRODUCT CHANGE REQUEST
   ========================================================== */

export async function openProductChangeEditor({
  request,
  db,
  ui,
  alive,
  onCancel,
  onSaved
}) {
  if (!alive()) return;

  validateRequest(request);

  const {
    product,
    categories,
    current
  } = await loadProductData(
    db,
    request.payload.product_id
  );

  if (!alive()) return;

  if (
    product.iiko_code !== request.payload.iiko_code
  ) {
    throw new Error(
      "Код iiko товара больше не совпадает с заявкой."
    );
  }

  const changes = request.payload.changes;

  const shell = element("div", "rq-modal-shell");
  const body = element("div", "ui-modal-body");
  const footer = element("div", "ui-modal-footer");
  const form = element("form", "rq-modal-form");

  const notice = element(
    "div",
    "rq-test-note",
    "Изменения пока сохраняются только в заявке. " +
    "После одобрения они применятся ко всем ресторанам IZAKAZ."
  );

  const productInfo = element(
    "div",
    "rq-description",
    product.name + " (" + product.iiko_code + ")"
  );

  form.append(
    notice,
    productInfo,
    element("h3", "", "Текущие и предложенные значения"),
    makeComparison(request, categories, current),
    element("h3", "", "Редактирование изменений")
  );

  const categoryOptions = [
    { value: "", text: "Без категории" },
    ...categories
      .filter(category =>
        category.is_active ||
        category.id === current.category_id ||
        category.id === changes.category_id
      )
      .map(category => ({
        value: category.id,
        text: category.name +
          (category.is_active ? "" : " (неактивна)")
      }))
  ];

  const controls = {
    category_id: createSelect(
      categoryOptions,
      changes.category_id !== undefined
        ? changes.category_id
        : current.category_id
    ),
    unit: createSelect(
      UNITS,
      changes.unit !== undefined
        ? changes.unit
        : current.unit
    ),
    units_per_case: createNumber(
      changes.units_per_case !== undefined
        ? changes.units_per_case
        : current.units_per_case
    ),
    units_per_sleeve: createNumber(
      changes.units_per_sleeve !== undefined
        ? changes.units_per_sleeve
        : current.units_per_sleeve
    )
  };

  const enabled = {};

  for (const field of CHANGE_FIELDS) {
    const key = field.key;

    const wrapper = element("div", "ui-field");
    const toggleLabel = element("label");
    const checkbox = element("input");

    checkbox.type = "checkbox";
    checkbox.checked = Object.prototype.hasOwnProperty.call(
      changes,
      key
    );

    enabled[key] = checkbox;

    toggleLabel.append(
      checkbox,
      document.createTextNode(
        " Изменить: " + field.label
      )
    );

    controls[key].disabled = !checkbox.checked;

    checkbox.addEventListener("change", () => {
      controls[key].disabled = !checkbox.checked;
    });

    wrapper.append(
      toggleLabel,
      controls[key]
    );

    form.append(wrapper);
  }

  const errorBox = element("div", "ui-error");
  errorBox.hidden = true;
  form.append(errorBox);

  body.append(form);

  const cancel = ui.button("Отмена", "secondary");
  const submit = ui.button(
    "Сохранить изменения",
    "primary"
  );

  footer.append(cancel, submit);
  shell.append(body, footer);

  let saving = false;

  const setSaving = value => {
    saving = value;

    cancel.disabled = value;
    submit.disabled = value;

    submit.textContent = value
      ? "Сохранение..."
      : "Сохранить изменения";
  };

  ui.openModal({
    title: "Изменение параметров товара",
    subtitle: "Заявка #" + request.id.slice(0, 8),
    wide: true,
    content: shell,
    canClose: () => !saving
  });

  cancel.addEventListener("click", async () => {
    if (!saving && alive()) {
      await onCancel();
    }
  });

  submit.addEventListener("click", () => {
    if (!saving) {
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();

    if (saving || !alive()) return;

    errorBox.hidden = true;
    errorBox.textContent = "";

    let edited = {};

    try {
      if (enabled.category_id.checked) {
        edited.category_id =
          controls.category_id.value || null;
      }

      if (enabled.unit.checked) {
        edited.unit = controls.unit.value;
      }

      if (enabled.units_per_case.checked) {
        edited.units_per_case = parseNumber(
          controls.units_per_case,
          "Кейс"
        );
      }

      if (enabled.units_per_sleeve.checked) {
        edited.units_per_sleeve = parseNumber(
          controls.units_per_sleeve,
          "Сливс"
        );
      }

      if (Object.keys(edited).length === 0) {
        throw new Error(
          "Выберите хотя бы одно поле для изменения."
        );
      }

    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      return;
    }

    setSaving(true);

    try {
      const { data, error } = await db.rpc(
        "update_product_change_request",
        {
          p_request_id: request.id,
          p_changes: edited
        }
      );

      if (error) throw error;

      if (!alive()) return;

      ui.toast(
        data?.changed === false
          ? "Изменений нет."
          : "Изменения заявки сохранены."
      );

      await onSaved();

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Update product change request:",
        error
      );

      errorBox.textContent =
        error?.message ||
        "Не удалось сохранить изменения.";

      errorBox.hidden = false;

    } finally {
      setSaving(false);
    }
  });
}

/* ==========================================================
   APPROVE PRODUCT CHANGE REQUEST
   ========================================================== */

export async function approveProductChangeRequest({
  request,
  db,
  ui,
  alive,
  onRefresh,
  onReturn
}) {
  if (!alive()) return false;

  validateRequest(request);

  const confirmed = await ui.confirm({
    title: "Одобрить изменение товара?",
    message:
      "Код iiko: " +
      request.payload.iiko_code +
      "\n\nПосле одобрения параметры товара " +
      "будут изменены в общем каталоге IZAKAZ " +
      "для всех ресторанов.",
    confirmText: "Одобрить",
    cancelText: "Отмена"
  });

  if (!confirmed) {
    if (alive()) await onReturn();
    return false;
  }

  if (!alive()) return false;

  const { data, error } = await db.rpc(
    "approve_product_change_request",
    {
      p_request_id: request.id
    }
  );

  if (error) throw error;

  if (
    data?.success !== true ||
    data?.status !== "completed"
  ) {
    throw new Error(
      "Сервер не подтвердил изменение товара."
    );
  }

  if (!alive()) return true;

  ui.closeModal();

  ui.toast(
    "Параметры товара успешно обновлены."
  );

  try {
    await onRefresh();
  } finally {
    if (alive()) {
      await onReturn();
    }
  }

  return true;
}
