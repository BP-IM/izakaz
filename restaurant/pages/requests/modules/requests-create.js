
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Requests
   Create Request / Shared Modal / Duplicate Redirect
   ========================================================== */

import {
  $,
  fillOptions
} from "./requests-utils.js";

import {
  prepareNewProduct
} from "./requests-products.js";

import {
  loadProductCatalog,
  renderProductOptions,
  displayProduct,
  prepareProductChange
} from "./requests-product-changes.js";

import {
  prepareOtherRequest
} from "./requests-other.js";

import {
  validateAttachments,
  attachInitialFiles
} from "./requests-attachments.js";

export function mountRequestsCreate(
  ctx,
  { onCreated, alive }
) {
  let busy = false;
  let disposed = false;
  let catalogLoaded = false;
  let modalInstance = null;
  let requestAlreadyCreated = false;

  const ac = new AbortController();
  const ui = window.RestaurantUI;

  if (!ui?.openModal || !ui?.toast || !ui?.confirm) {
    throw new Error(
      "RestaurantUI не загружен"
    );
  }

  ctx.categories = [];
  ctx.products = [];
  ctx.packaging = new Map();
  ctx.productVersion = 0;

  const active = () =>
    !disposed && alive();

  const oldModal = $(ctx, "#rrModal");
  const form = $(ctx, "#rrCreateForm");
  const feedback = $(ctx, "#rrFormFeedback");
  const submit = $(ctx, "#rrSubmit");

  if (!oldModal || !form || !feedback || !submit) {
    throw new Error(
      "Не найдены элементы формы заявки"
    );
  }

  const originalFormParent = form.parentElement;

  // ========================================================
  // DOM / MODAL
  // ========================================================

  function restoreForm() {
    if (
      originalFormParent &&
      form.parentElement !== originalFormParent
    ) {
      originalFormParent.appendChild(form);
    }

    form.classList.remove(
      "rr-create-shared-form"
    );

    modalInstance = null;
  }

  function setFeedback(message = "") {
    if (!active()) return;
    feedback.textContent = message;
  }

  function close() {
    if (busy) return false;

    if (modalInstance) {
      return modalInstance.close();
    }

    return false;
  }

  function toggle() {
    const category = $(
      ctx,
      "#rrFormCategory"
    ).value;

    $(ctx, "#rrNewProductFields").hidden =
      category !== "product_add";

    $(ctx, "#rrChangeProductFields").hidden =
      category !== "product_change";
  }

  // ========================================================
  // CATALOG
  // ========================================================

  async function loadCatalog() {
    if (catalogLoaded) return;

    const { data, error } = await ctx.db
      .from("product_categories")
      .select("id,name,is_active")
      .eq("is_active", true)
      .order("name");

    if (error) throw error;
    if (!active()) return;

    ctx.categories = data || [];

    fillOptions(
      $(ctx, "#rrProductCategory"),
      ctx.categories,
      "Без категории"
    );

    fillOptions(
      $(ctx, "#rrChangeCategory"),
      ctx.categories,
      "Не изменять"
    );

    await loadProductCatalog(ctx);

    if (active()) {
      catalogLoaded = true;
    }
  }

  // ========================================================
  // OPEN
  // resetForm=false preserves current inputs and files
  // during the duplicate-code redirect.
  // ========================================================

  async function open(resetForm = true) {
    if (!active() || modalInstance) return;

    if (resetForm) {
      requestAlreadyCreated = false;

      form.reset();

      $(ctx, "#rrFileList").replaceChildren();

      setFeedback("");
    }

    ui.showLoading?.(submit, false);

    submit.disabled = requestAlreadyCreated;

    toggle();

    form.classList.add(
      "rr-create-shared-form"
    );

    modalInstance = ui.openModal({
      title: "Новая заявка",
      subtitle: "Обращение к администратору IZAKAZ",
      content: form,
      wide: true,
      canClose: () => !busy,
      onClose: restoreForm
    });

    try {
      await loadCatalog();
    } catch (error) {
      console.error("Request catalog:", error);

      if (active() && modalInstance) {
        setFeedback(
          "Ошибка загрузки каталога: " +
          error.message
        );

        ui.toast(
          "Ошибка загрузки каталога: " +
          error.message,
          "error",
          6000
        );
      }
    }
  }

  // ========================================================
  // DUPLICATE IIKO CODE
  // ========================================================

  async function handleDuplicate(error) {
    if (!active()) return;

    const code = error.productCode ||
      $(ctx, "#rrProductCode").value.trim();

    const name = error.productName || "";

    // Store user-entered content before switching modal.
    const title = $(ctx, "#rrFormTitle").value;
    const description =
      $(ctx, "#rrFormDescription").value;

    // Close current shared modal.
    // The form is restored into the page's hidden template,
    // so its values and file input remain intact.
    close();

    const confirmed = await ui.confirm({
      title: "Товар уже существует",
      message:
        "В каталоге уже есть товар с кодом iiko " +
        code +
        (name ? " (" + name + ")." : ".") +
        " Создать дубликат нельзя. " +
        "Перейти в категорию «Прочее»?",
      confirmText: "Перейти в «Прочее»",
      cancelText: "Отмена",
      danger: false
    });

    if (!active()) return;

    if (confirmed) {
      $(ctx, "#rrFormCategory").value = "other";

      $(ctx, "#rrFormTitle").value =
        "Вопрос по товару " + code;

      const details =
        "В каталоге уже существует товар:\n" +
        "Код iiko: " + code + "\n" +
        "Наименование: " + (name || "—") +
        "\n\n" +
        "Причина обращения:\n";

      $(ctx, "#rrFormDescription").value =
        details +
        (description
          ? description
          : "Уточните, что необходимо сделать с товаром.");

      toggle();

      await open(false);

      ui.toast(
        "Категория изменена на «Прочее». " +
        "Проверьте описание и отправьте заявку.",
        "info",
        5000
      );
    } else {
      // Reopen the original product_add form
      // without losing the entered values.
      $(ctx, "#rrFormCategory").value =
        "product_add";

      $(ctx, "#rrFormTitle").value = title;
      $(ctx, "#rrFormDescription").value =
        description;

      toggle();

      await open(false);
    }
  }

  // ========================================================
  // SAVE
  // ========================================================

  async function save(event) {
    event.preventDefault();

    if (
      !active() ||
      busy ||
      requestAlreadyCreated
    ) {
      return;
    }

    let requestId = null;
    let duplicate = null;

    busy = true;

    ui.showLoading?.(
      submit,
      true,
      "Создание..."
    );

    submit.disabled = true;

    setFeedback("");

    try {
      const {
        data: userInfo,
        error: userError
      } = await ctx.db.auth.getUser();

      if (userError) throw userError;

      ctx.userId = userInfo?.user?.id;

      if (!ctx.userId) {
        throw new Error(
          "Сессия пользователя не найдена"
        );
      }

      const title = $(
        ctx,
        "#rrFormTitle"
      ).value.trim();

      const description = $(
        ctx,
        "#rrFormDescription"
      ).value.trim();

      if (
        title.length < 3 ||
        title.length > 180
      ) {
        throw new Error(
          "Название: от 3 до 180 символов"
        );
      }

      const files = validateAttachments(
        $(ctx, "#rrFiles")
      );

      const category = $(
        ctx,
        "#rrFormCategory"
      ).value;

      let payload;

      if (category === "product_add") {
        payload = await prepareNewProduct(ctx);
      } else if (category === "product_change") {
        payload = await prepareProductChange(ctx);
      } else if (category === "other") {
        payload = await prepareOtherRequest(ctx);
      } else {
        throw new Error(
          "Недопустимая категория"
        );
      }

      // No insertion happens until validation passes.
      setFeedback("Сохранение заявки...");

      const {
        data,
        error
      } = await ctx.db
        .from("requests")
        .insert({
          restaurant_id: ctx.restaurantId,
          created_by: ctx.userId,
          category,
          title,
          description,
          payload,
          status: "new"
        })
        .select("id")
        .single();

      if (error) throw error;

      requestId = data.id;

      // Prevent duplicate submissions once a request exists.
      requestAlreadyCreated = true;

      if (files.length > 0) {
        await attachInitialFiles(
          ctx,
          requestId,
          files,
          setFeedback
        );
      }

      if (!active()) return;

      onCreated();

      busy = false;
      close();

      ui.toast(
        "Заявка создана успешно.",
        "success"
      );

    } catch (error) {
      console.error(
        "Create request:",
        error
      );

      if (!active()) return;

      if (
        error?.code === "IZAKAZ_DUPLICATE_IIKO"
      ) {
        duplicate = error;
      } else {
        const message = requestId
          ? (
              "Заявка создана (ID: " +
              requestId +
              "), но возникла ошибка с вложениями: " +
              error.message +
              ". Не создавайте заявку повторно."
            )
          : (
              "Не удалось создать заявку: " +
              error.message
            );

        setFeedback(message);

        ui.toast(
          message,
          "error",
          7000
        );

        if (requestId) {
          onCreated();
        }
      }

    } finally {
      busy = false;

      if (active()) {
        ui.showLoading?.(
          submit,
          false
        );

        submit.disabled = requestAlreadyCreated;
      }
    }

    // After finally: the form is no longer busy,
    // so the shared modal can safely be closed.
    if (duplicate && active()) {
      await handleDuplicate(duplicate);
    }
  }

  // ========================================================
  // FILE PREVIEW
  // ========================================================

  function showSelectedFiles() {
    const target = $(
      ctx,
      "#rrFileList"
    );

    target.replaceChildren();

    for (
      const file of $(ctx, "#rrFiles").files
    ) {
      const chip = document.createElement(
        "span"
      );

      chip.textContent = file.name;
      target.append(chip);
    }
  }

  // ========================================================
  // EVENTS
  // ========================================================

  function bind(selector, eventName, handler) {
    const target = $(ctx, selector);

    if (!target) {
      throw new Error(
        "Элемент формы не найден: " + selector
      );
    }

    target.addEventListener(
      eventName,
      handler,
      { signal: ac.signal }
    );
  }

  bind("#rrCreate", "click", () => open(true));
  bind("#rrCancelCreate", "click", close);
  bind("#rrFormCategory", "change", toggle);
  bind("#rrFiles", "change", showSelectedFiles);

  bind(
    "#rrProductSearch",
    "input",
    () => renderProductOptions(ctx)
  );

  bind(
    "#rrExistingProduct",
    "change",
    () => displayProduct(ctx)
  );

  bind(
    "#rrCreateForm",
    "submit",
    save
  );

  return {
    cleanup() {
      disposed = true;
      ac.abort();

      // The page loader may abort navigation while
      // a modal is still open.
      if (modalInstance) {
        modalInstance.close();
      }

      restoreForm();
      oldModal.hidden = true;
    }
  };
}
