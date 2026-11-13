import { mountRequestsChat } from "./requests-chat.js";
/* =========================================================
   IZAKAZ v0.3.0
   Restaurant Requests — View & Edit (8.3.4)
   ========================================================= */

const CATEGORIES = {
  product_add: "Новый товар",
  product_change: "Изменение товара",
  other: "Прочее"
};

const STATUSES = {
  new: "Новая",
  in_review: "На рассмотрении",
  approved: "Одобрена",
  completed: "Выполнена",
  rejected: "Отклонена",
  cancelled: "Отменена"
};

const FIELD_NAMES = {
  iiko_code: "Код iiko",
  name: "Наименование",
  category_id: "Категория товара",
  unit: "Единица измерения",
  units_per_case: "Количество в кейсе",
  units_per_sleeve: "Количество в сливсе"
};

const EDITABLE_STATUSES = new Set([
  "new",
  "in_review"
]);

function el(tag, text = "", styles = {}) {
  const node = document.createElement(tag);

  if (text !== null && text !== undefined) {
    node.textContent = String(text);
  }

  Object.assign(node.style, styles);
  return node;
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Asia/Almaty",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function displayValue(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

function section(title) {
  const node = el("section", "", {
    marginBottom: "20px"
  });

  node.append(
    el("h3", title, {
      fontSize: "15px",
      fontWeight: "700",
      margin: "0 0 12px"
    })
  );

  return node;
}

function field(label, value) {
  const node = el("div", "", {
    display: "grid",
    gridTemplateColumns: "minmax(130px, 38%) minmax(0, 1fr)",
    gap: "12px",
    padding: "10px 0",
    borderBottom: "1px solid var(--border, #e5e7eb)"
  });

  node.append(
    el("span", label, {
      color: "var(--muted, #81858d)",
      fontSize: "13px"
    }),
    el("span", displayValue(value), {
      fontSize: "13px",
      fontWeight: "500",
      overflowWrap: "anywhere",
      whiteSpace: "pre-wrap"
    })
  );

  return node;
}

function getPayload(request) {
  let value = request.payload;

  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }

  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value
    : {};
}

function clonePayload(payload) {
  return JSON.parse(JSON.stringify(payload));
}

function button(title, primary = false) {
  const node = el("button", title);

  node.type = "button";
  node.className = primary
    ? "ui-btn ui-btn-primary"
    : "ui-btn ui-btn-secondary";

  Object.assign(node.style, {
    minHeight: "42px",
    padding: "10px 20px",
    borderRadius: "10px",
    fontSize: "14px",
    fontWeight: "600",
    cursor: "pointer",
    border: primary
      ? "1px solid #ffc400"
      : "1px solid #e5e7eb",
    background: primary
      ? "#ffc400"
      : "#f5f6f8",
    color: "#202329"
  });

  return node;
}

function editorField(label, value, options = {}) {
  const wrapper = el("div", "", {
    marginBottom: "15px"
  });

  const caption = el("label", label, {
    display: "block",
    marginBottom: "7px",
    color: "var(--muted, #81858d)",
    fontSize: "13px",
    fontWeight: "600"
  });

  let control;

  if (options.multiline) {
    control = document.createElement("textarea");
    control.rows = 4;
    control.style.resize = "vertical";
  } else if (options.choices) {
    control = document.createElement("select");

    for (const choice of options.choices) {
      const option = document.createElement("option");
      option.value = String(choice.value);
      option.textContent = String(choice.label);
      control.append(option);
    }
  } else {
    control = document.createElement("input");
    control.type = options.type || "text";
  }

  control.className = "ui-input";
  control.value = value ?? "";

  Object.assign(control.style, {
    display: "block",
    width: "100%",
    minHeight: "43px",
    boxSizing: "border-box",
    padding: "10px 12px",
    border: "1px solid #e5e7eb",
    borderRadius: "10px",
    background: "#fff",
    color: "#202329",
    fontSize: "14px"
  });

  if (options.maxLength) {
    control.maxLength = options.maxLength;
  }

  if (options.type === "number") {
    control.min = "0";
    control.step = "any";
  }

  if (options.readonly) {
    control.disabled = true;
  }

  wrapper.append(caption, control);

  return { wrapper, control };
}

function footer(...buttons) {
  const node = el("div", "", {
    display: "flex",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: "10px",
    paddingTop: "20px",
    marginTop: "24px",
    borderTop: "1px solid #e5e7eb"
  });

  node.className = "ui-modal-footer";
  node.append(...buttons);

  return node;
}

function errorText(message) {
  return el("p", message, {
    color: "#dc2626",
    fontSize: "13px",
    margin: "12px 0",
    whiteSpace: "pre-wrap"
  });
}

export function mountRequestsEditor(
  ctx,
  { alive, onUpdated }
) {
  const ui = window.RestaurantUI;

  if (!ui?.openModal) {
    throw new Error("RestaurantUI не загружен");
  }

  let modal = null;
  let request = null;
  let disposed = false;
  let saving = false;
  let version = 0;

  let categories = null;
  let chat = null;

  function cleanupChat() {
    chat?.cleanup?.();
    chat = null;
  }

  const content = el("div");
  content.className = "rr-request-details ui-modal-body";

  function active() {
    return !disposed && alive();
  }

  function close() {
    if (saving) return;

    modal?.close?.();
  }

  function viewPayload(request, target) {
    const payload = getPayload(request);

    if (request.category === "product_add") {
      const box = section("Параметры нового товара");

      const source = payload.product &&
        typeof payload.product === "object"
        ? payload.product
        : payload;

      for (const key of Object.keys(FIELD_NAMES)) {
        if (Object.prototype.hasOwnProperty.call(source, key)) {
          box.append(field(FIELD_NAMES[key], source[key]));
        }
      }

      target.append(box);
    }

    if (request.category === "product_change") {
      const box = section("Предложенные изменения");

      if (payload.iiko_code) {
        box.append(field("Код iiko", payload.iiko_code));
      }

      const changes = payload.changes || {};
      const expected = payload.expected || {};

      for (const key of Object.keys(changes)) {
        box.append(
          field(
            FIELD_NAMES[key] || key,
            displayValue(expected[key]) +
              " → " +
              displayValue(changes[key])
          )
        );
      }

      target.append(box);
    }
  }


    async function cancelRequest() {
      if (
        !active() ||
        !request ||
        saving ||
        !EDITABLE_STATUSES.has(request.status)
      ) {
        return;
      }

      // Сохраняем ID до открытия подтверждения.
      // RestaurantUI.confirm() закрывает предыдущую модаль,
      // поэтому request после него становится null.
      const requestId = request.id;

      const confirmed = await ui.confirm({
        title: "Отменить заявку?",
        message:
          "Заявка будет отменена. После отмены её нельзя будет " +
          "редактировать или отправить повторно. Продолжить?",
        confirmText: "Отменить заявку",
        cancelText: "Назад",
        danger: true
      });

      if (!active()) return;

      // Пользователь отказался — снова открываем заявку.
      if (!confirmed) {
        await open(requestId);
        return;
      }

      if (saving) return;

      saving = true;

      try {
        const { data, error } = await ctx.db.rpc(
          "restaurant_cancel_request",
          {
            p_request_id: requestId
          }
        );

        if (error) throw error;

        if (
          data &&
          typeof data === "object" &&
          (
            data.success === false ||
            data.ok === false ||
            data.error
          )
        ) {
          const reason =
            data.error ||
            data.message ||
            "Сервер отклонил отмену";

          throw new Error(
            typeof reason === "string"
              ? reason
              : JSON.stringify(reason)
          );
        }

        // Проверяем результат непосредственно в базе.
        const { data: fresh, error: reloadError } =
          await ctx.db
            .from("requests")
            .select("id,status")
            .eq("id", requestId)
            .eq("restaurant_id", ctx.restaurantId)
            .maybeSingle();

        if (reloadError) throw reloadError;

        if (!fresh) {
          throw new Error("Заявка не найдена");
        }

        if (fresh.status !== "cancelled") {
          throw new Error(
            "Статус заявки не изменился. Текущий статус: " +
            fresh.status
          );
        }

        if (!active()) return;

        ui.toast?.("Заявка отменена", "success");

        onUpdated?.();

      } catch (error) {
        console.error("Cancel request:", error);

        if (active()) {
          ui.toast?.(
            "Не удалось отменить заявку: " + error.message,
            "error",
            6000
          );
        }

      } finally {
        saving = false;

        // Возвращаем просмотр заявки независимо от результата.
        // open() заново загружает актуальный статус из Supabase.
        if (active()) {
          await open(requestId);
        }
      }
    }



  function renderView() {
    if (!active() || !request) return;
    
    cleanupChat();
    content.replaceChildren();

    const general = section("Информация о заявке");

    general.append(
      field("ID", request.id),
      field(
        "Статус",
        STATUSES[request.status] || request.status
      ),
      field(
        "Категория",
        CATEGORIES[request.category] || request.category
      ),
      field("Название", request.title),
      field("Описание", request.description),
      field("Создана", formatDate(request.created_at)),
      field("Изменена", formatDate(request.updated_at))
    );

    content.append(general);

    viewPayload(request, content);

    const closeButton = button("Закрыть");
    closeButton.addEventListener("click", close);

    const buttons = [];

    if (EDITABLE_STATUSES.has(request.status)) {
      const editButton = button("Редактировать", true);

      editButton.addEventListener(
        "click",
        () => renderEdit()
      );

      buttons.push(editButton);
    }

    
    if (EDITABLE_STATUSES.has(request.status)) {
      const cancelButton = button("Отменить заявку");

      cancelButton.style.background = "#fff1f2";
      cancelButton.style.color = "#dc2626";
      cancelButton.style.border = "1px solid #fecdd3";

      cancelButton.addEventListener(
        "click",
        cancelRequest
      );

      buttons.push(cancelButton);
    }

    buttons.push(closeButton);

    chat = mountRequestsChat(ctx, {
      requestId: request.id,
      status: request.status,
      alive: active,
      onRead: () => ctx.list?.refresh()
    });

    content.append(chat.element);

    content.append(footer(...buttons));

  }

  async function loadCategories() {
    if (categories) return categories;

    const { data, error } = await ctx.db
      .from("product_categories")
      .select("id,name")
      .eq("is_active", true)
      .order("name");

    if (error) throw error;

    categories = data || [];
    return categories;
  }

  async function renderEdit() {
    if (
      !active() ||
      !request ||
      saving ||
      !EDITABLE_STATUSES.has(request.status)
    ) {
      return;
    }

    const editingId = request.id;
    const editingVersion = version;

    content.replaceChildren();

    content.append(
      el("p", "Загрузка формы редактирования...", {
        padding: "12px 0",
        color: "#81858d"
      })
    );

    try {
      const payload = getPayload(request);
      const fields = new Map();

      const form = document.createElement("form");

      const heading = section("Редактирование заявки");

      const title = editorField(
        "Название заявки *",
        request.title,
        { maxLength: 180 }
      );

      const description = editorField(
        "Описание",
        request.description,
        { multiline: true }
      );

      heading.append(
        title.wrapper,
        description.wrapper
      );

      form.append(heading);

      const payloadCopy = clonePayload(payload);

      if (request.category === "product_add") {
        const details = section("Параметры товара");

        const source = payloadCopy.product &&
          typeof payloadCopy.product === "object"
          ? payloadCopy.product
          : payloadCopy;

        // The iiko code is fixed here. Changing it requires
        // a separate duplicate-code validation workflow.
        if (source.iiko_code) {
          details.append(
            field("Код iiko", source.iiko_code)
          );
        }

        const catalog = await loadCategories();

        if (
          !active() ||
          version !== editingVersion ||
          request?.id !== editingId
        ) {
          return;
        }

        const specs = [
          ["name", "Наименование", "text"],
          ["category_id", "Категория", "category"],
          ["unit", "Единица измерения", "unit"],
          ["units_per_case", "Количество в кейсе", "number"],
          ["units_per_sleeve", "Количество в сливсе", "number"]
        ];

        for (const [key, label, type] of specs) {
          let options = {};

          if (type === "category") {
            const choices = [
              { value: "", label: "Без категории" },
              ...catalog.map(item => ({
                value: item.id,
                label: item.name
              }))
            ];

            if (
              source[key] &&
              !choices.some(choice => choice.value === source[key])
            ) {
              choices.push({
                value: source[key],
                label: "Текущая категория"
              });
            }

            options = { choices };

          } else if (type === "unit") {
            options = {
              choices: [
                { value: "pcs", label: "Штуки" },
                { value: "kg", label: "Килограммы" },
                { value: "l", label: "Литры" }
              ]
            };

          } else {
            options = {
              type,
              maxLength: type === "text" ? 250 : undefined
            };
          }

          const input = editorField(
            label,
            source[key] ?? "",
            options
          );

          fields.set(key, input.control);
          details.append(input.wrapper);
        }

        form.append(details);
      }

      if (request.category === "product_change") {
        const details = section("Предложенные изменения");

        if (payloadCopy.iiko_code) {
          details.append(
            field("Код iiko", payloadCopy.iiko_code)
          );
        }

        const catalog = await loadCategories();

        if (
          !active() ||
          version !== editingVersion ||
          request?.id !== editingId
        ) {
          return;
        }

        const changes = payloadCopy.changes || {};
        const expected = payloadCopy.expected || {};

        for (const key of Object.keys(changes)) {
          const label = FIELD_NAMES[key] || key;

          details.append(
            field(
              label + " — сейчас",
              expected[key]
            )
          );

          let options = {};

          if (key === "category_id") {
            const choices = [
              { value: "", label: "Без категории" },
              ...catalog.map(item => ({
                value: item.id,
                label: item.name
              }))
            ];

            if (
              changes[key] &&
              !choices.some(choice => choice.value === changes[key])
            ) {
              choices.push({
                value: changes[key],
                label: "Выбранная категория"
              });
            }

            options = { choices };

          } else if (key === "unit") {
            options = {
              choices: [
                { value: "pcs", label: "Штуки" },
                { value: "kg", label: "Килограммы" },
                { value: "l", label: "Литры" }
              ]
            };

          } else if (
            key === "units_per_case" ||
            key === "units_per_sleeve"
          ) {
            options = { type: "number" };
          }

          const input = editorField(
            label + " — новое значение",
            changes[key],
            options
          );

          fields.set(key, input.control);
          details.append(input.wrapper);
        }

        if (!fields.size) {
          details.append(
            field("Изменения", "Нет параметров для редактирования")
          );
        }

        form.append(details);
      }

      const message = el("div");

      const cancelButton = button("Отмена");
      const saveButton = button("Сохранить изменения", true);

      cancelButton.addEventListener(
        "click",
        () => {
          if (!saving) renderView();
        }
      );

      form.append(
        message,
        footer(cancelButton, saveButton)
      );

      saveButton.addEventListener(
        "click",
        () => form.requestSubmit()
      );

      form.addEventListener("submit", async event => {
        event.preventDefault();

        if (
          saving ||
          !active() ||
          !request ||
          !EDITABLE_STATUSES.has(request.status)
        ) {
          return;
        }

        message.replaceChildren();

        const newTitle = title.control.value.trim();
        const newDescription = description.control.value.trim();

        if (
          newTitle.length < 3 ||
          newTitle.length > 180
        ) {
          message.append(
            errorText("Название должно содержать от 3 до 180 символов")
          );
          return;
        }

        const nextPayload = clonePayload(payload);

        function parseValue(key, control) {
          if (
            key === "units_per_case" ||
            key === "units_per_sleeve"
          ) {
            if (control.value.trim() === "") return null;

            const result = Number(control.value);

            if (!Number.isFinite(result) || result < 0) {
              throw new Error(
                FIELD_NAMES[key] + ": некорректное число"
              );
            }

            return result;
          }

          return control.value.trim();
        }

        try {
          if (request.category === "product_add") {
            const source = nextPayload.product &&
              typeof nextPayload.product === "object"
              ? nextPayload.product
              : nextPayload;

            for (const [key, control] of fields) {
              source[key] = parseValue(key, control);
            }

            if (!source.name?.trim()) {
              throw new Error("Укажите наименование товара");
            }
          }

          if (request.category === "product_change") {
            nextPayload.changes = {
              ...(nextPayload.changes || {})
            };

            for (const [key, control] of fields) {
              const nextValue = parseValue(key, control);

              if (
                nextValue === null &&
                key !== "category_id"
              ) {
                throw new Error(
                  "Заполните новое значение: " +
                  (FIELD_NAMES[key] || key)
                );
              }

              nextPayload.changes[key] =
                nextValue === "" &&
                key === "category_id"
                  ? null
                  : nextValue;
            }
          }

          saving = true;

          saveButton.disabled = true;
          cancelButton.disabled = true;

          saveButton.textContent = "Сохранение...";

          const savedId = request.id;
          
          /* Формируем payload в соответствии с требованиями RPC */
          let rpcPayload;

          if (request.category === "product_add") {
            const source =
              nextPayload.product &&
              typeof nextPayload.product === "object"
                ? nextPayload.product
                : nextPayload;

            // RPC принимает только параметры товара.
            // Поле operation сервер добавляет самостоятельно.
            rpcPayload = {
              iiko_code: source.iiko_code,
              name: source.name,
              category_id: source.category_id ?? null,
              unit: source.unit,
              units_per_case: source.units_per_case ?? null,
              units_per_sleeve: source.units_per_sleeve ?? null
            };

          } else if (request.category === "product_change") {
            // Для этой категории RPC принимает только объект changes.
            // product_id, iiko_code и expected остаются неизменными.
            rpcPayload = nextPayload.changes;

          } else {
            // Для категории other payload изменять запрещено.
            rpcPayload = request.payload;
          }

          const { data, error } = await ctx.db.rpc(
            "restaurant_update_request",
            {
              p_request_id: savedId,
              p_title: newTitle,
              p_description: newDescription,
              p_payload: rpcPayload,
              p_expected_updated_at: request.updated_at
            }
);


          if (error) throw error;

          // JSONB RPC may return a structured error
          // without a PostgreSQL exception.
          if (
            data &&
            typeof data === "object" &&
            (
              data.ok === false ||
              data.success === false ||
              data.error
            )
          ) {
            const reason = data.error || data.message ||
              "Сервер отклонил изменения";

            throw new Error(
              typeof reason === "string"
                ? reason
                : JSON.stringify(reason)
            );
          }

          if (!active() || version !== editingVersion) {
            return;
          }

          const { data: fresh, error: reloadError } =
            await ctx.db
              .from("requests")
              .select("*")
              .eq("id", savedId)
              .eq("restaurant_id", ctx.restaurantId)
              .maybeSingle();

          if (reloadError) throw reloadError;

          if (!fresh) {
            throw new Error(
              "Заявка обновлена, но не удалось получить новые данные"
            );
          }

          if (!active() || version !== editingVersion) {
            return;
          }

          request = fresh;

          ui.toast?.(
            "Изменения сохранены",
            "success"
          );

          onUpdated?.();

          saving = false;
          renderView();

        } catch (error) {
          console.error("Update request:", error);

          if (!active() || version !== editingVersion) {
            return;
          }

          message.replaceChildren(
            errorText(
              "Не удалось сохранить: " + error.message
            )
          );

          ui.toast?.(
            "Ошибка сохранения: " + error.message,
            "error"
          );

        } finally {
          saving = false;

          saveButton.disabled = false;
          cancelButton.disabled = false;
          saveButton.textContent = "Сохранить изменения";
        }
      });

      if (!active() || version !== editingVersion) {
        return;
      }

      content.replaceChildren(form);

    } catch (error) {
      if (!active() || version !== editingVersion) return;

      console.error("Request editor:", error);

      content.replaceChildren(
        errorText(
          "Не удалось открыть редактор: " + error.message
        )
      );

      const back = button("Вернуться");
      back.addEventListener("click", renderView);

      content.append(footer(back));
    }
  }

  async function open(requestId) {
    if (
      !active() ||
      modal ||
      !requestId
    ) {
      return;
    }

    const openingVersion = ++version;

    request = null;

    content.replaceChildren(
      el("p", "Загрузка заявки...", {
        padding: "12px 0",
        color: "#81858d"
      })
    );

    modal = ui.openModal({
      title: "Просмотр заявки",
      subtitle: "Информация об обращении",
      content,
      wide: true,
      canClose: () => !saving,
      onClose: () => {
        cleanupChat();
        modal = null;
        request = null;
        version++;
      }
    });

    try {
      const { data, error } = await ctx.db
        .from("requests")
        .select("*")
        .eq("id", requestId)
        .eq("restaurant_id", ctx.restaurantId)
        .maybeSingle();

      if (error) throw error;

      if (!active() || version !== openingVersion) return;

      if (!data) {
        throw new Error("Заявка не найдена");
      }

      request = data;
      renderView();

    } catch (error) {
      if (!active() || version !== openingVersion) return;

      content.replaceChildren(
        errorText(
          "Не удалось загрузить заявку: " + error.message
        )
      );

      const closeButton = button("Закрыть");
      closeButton.addEventListener("click", close);

      content.append(footer(closeButton));
    }
  }

  return {
    open,

    cleanup() {
      disposed = true;
      version++;

      if (modal) {
        modal.close?.();
        modal = null;
      }
    }
  };
}
