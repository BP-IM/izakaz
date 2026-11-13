
/* ==========================================================
   IZAKAZ v0.3.0 — PRODUCT REQUESTS
   Version 7.6.5.3
   Lazy Loading
   ========================================================== */

const UNITS = [
  { value: "pcs", text: "Штуки (шт)" },
  { value: "kg", text: "Килограммы (кг)" },
  { value: "l", text: "Литры (л)" }
];

function element(tag, className = "", text = null) {
  const el = document.createElement(tag);

  if (className) el.className = className;
  if (text !== null) el.textContent = String(text);

  return el;
}

function field(parent, label, control) {
  const wrapper = element("label", "ui-field");

  wrapper.append(
    element("span", "", label),
    control
  );

  parent.append(wrapper);
  return control;
}

function input(value = "", type = "text") {
  const control = element("input", "ui-input");

  control.type = type;
  control.value = value ?? "";

  return control;
}

function select(options, selected) {
  const control = element("select", "ui-select");

  for (const option of options) {
    control.add(new Option(option.text, option.value));
  }

  control.value = selected;
  return control;
}

function optionalPositiveNumber(control, label) {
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
      "(до 4 знаков после запятой)."
    );
  }

  return number;
}

/* ==========================================================
   EDIT PRODUCT REQUEST
   ========================================================== */

export async function openProductEditor({
  request,
  db,
  ui,
  alive,
  onCancel,
  onSaved
}) {
  if (!alive()) return;

  if (
    request.category !== "product_add" ||
    !["new", "in_review"].includes(request.status) ||
    request.payload?.operation !== "create_product" ||
    request.payload?.test_only === true
  ) {
    throw new Error(
      "Эту заявку нельзя редактировать как новый товар."
    );
  }

  const {
    data: categories,
    error: categoriesError
  } = await db
    .from("product_categories")
    .select("id,name,is_active")
    .order("name");

  if (categoriesError) {
    throw categoriesError;
  }

  if (!alive()) return;

  const payload = request.payload || {};

  const shell = element("div", "rq-modal-shell");
  const body = element("div", "ui-modal-body");
  const footer = element("div", "ui-modal-footer");
  const form = element("form", "rq-modal-form");

  // Код iiko

  const code = input(payload.iiko_code);
  code.required = true;
  code.maxLength = 100;
  code.placeholder = "Например: 0204-P";

  // Наименование

  const name = input(payload.name);
  name.required = true;
  name.maxLength = 250;

  // Категория

  const category = select(
    [
      {
        value: "",
        text: "Без категории"
      },
      ...(categories || [])
        .filter(
          c => c.is_active ||
          c.id === payload.category_id
        )
        .map(c => ({
          value: c.id,
          text:
            c.name +
            (c.is_active ? "" : " (неактивна)")
        }))
    ],
    payload.category_id || ""
  );

  // Единица измерения

  const unit = select(
    UNITS,
    payload.unit || "pcs"
  );

  // Кейс / сливс

  const unitsPerCase = input(
    payload.units_per_case,
    "number"
  );

  const unitsPerSleeve = input(
    payload.units_per_sleeve,
    "number"
  );

  for (const control of [
    unitsPerCase,
    unitsPerSleeve
  ]) {
    control.required = false;
    control.min = "0.0001";
    control.max = "99999999.9999";
    control.step = "0.0001";
    control.placeholder = "Не указано";
  }

  // Уведомление

  const notice = element(
    "div",
    "rq-test-note",
    "Изменения сохраняются только в заявке. " +
    "Новый товар появится в каталоге после " +
    "отдельного одобрения."
  );

  const errorBox = element("div", "ui-error");
  errorBox.hidden = true;

  form.append(notice);

  field(form, "Код iiko", code);
  field(form, "Наименование", name);
  field(form, "Категория", category);
  field(form, "Единица измерения", unit);
  field(form, "Количество в кейсе", unitsPerCase);
  field(form, "Количество в сливсе", unitsPerSleeve);

  form.append(errorBox);
  body.append(form);

  // Кнопки

  const cancel = ui.button(
    "Отмена",
    "secondary"
  );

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

  // Модальное окно

  ui.openModal({
    title: "Изменить данные товара",
    subtitle: `Заявка #${request.id.slice(0, 8)}`,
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

  // Сохранение изменений

  form.addEventListener("submit", async event => {
    event.preventDefault();

    if (saving || !alive()) return;

    errorBox.hidden = true;
    errorBox.textContent = "";

    let edited;

    try {
      const cleanCode = code.value.trim();
      const cleanName = name.value.trim();

      if (
        !cleanCode ||
        cleanCode.length > 100 ||
        !cleanName ||
        cleanName.length > 250
      ) {
        throw new Error(
          "Проверьте код iiko и наименование."
        );
      }

      edited = {
        iiko_code: cleanCode,
        name: cleanName,
        category_id: category.value || null,
        unit: unit.value,
        units_per_case: optionalPositiveNumber(
          unitsPerCase,
          "Кейс"
        ),
        units_per_sleeve: optionalPositiveNumber(
          unitsPerSleeve,
          "Сливс"
        )
      };

    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      return;
    }

    setSaving(true);

    try {
      const { data, error } = await db.rpc(
        "update_product_request",
        {
          p_request_id: request.id,
          p_payload: edited
        }
      );

      if (error) throw error;
      if (!alive()) return;

      ui.toast(
        data?.changed === false
          ? "Изменений нет."
          : "Данные заявки обновлены."
      );

      await onSaved();

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Update product request:",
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
   APPROVE PRODUCT REQUEST
   ========================================================== */

export async function approveProductRequest({
  request,
  db,
  ui,
  alive,
  onRefresh,
  onReturn
}) {
  if (!alive()) return false;

  if (
    request.category !== "product_add" ||
    !["new", "in_review"].includes(request.status) ||
    request.payload?.test_only === true ||
    request.payload?.operation !== "create_product"
  ) {
    throw new Error(
      "Эту заявку нельзя одобрить как новый товар."
    );
  }

  // Подтверждение

  const confirmed = await ui.confirm({
    title: "Одобрить новый товар?",

    message:
      `Товар: ${request.payload?.name || "—"}\n` +
      `Код iiko: ${request.payload?.iiko_code || "—"}\n\n` +
      "Товар будет создан в общем каталоге IZAKAZ " +
      "и прикреплён только к ресторану из заявки.",

    confirmText: "Одобрить",
    cancelText: "Отмена"
  });

  if (!confirmed) {
    if (alive()) {
      await onReturn();
    }

    return false;
  }

  if (!alive()) return false;

  // Атомарное создание товара через Supabase RPC

  const { data, error } = await db.rpc(
    "approve_product_request",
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
      "Сервер не подтвердил создание товара."
    );
  }

  if (!alive()) return true;

  ui.closeModal();

  ui.toast(
    `Товар ${data.iiko_code || ""} успешно добавлен.`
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
