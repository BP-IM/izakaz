
// ==========================================
// IZAKAZ v0.3.0 — RESTAURANTS MODULE
// Uses Shared AdminUI Components
// ==========================================

(function () {
  "use strict";

  let current = null;

  function cell(text, className = "") {
    return AdminUI.createElement(
      "td",
      className,
      text ?? ""
    );
  }

  function errorMessage(error) {
    if (error?.code === "23505") {
      return "Ресторан с таким кодом уже существует.";
    }

    if (error?.code === "42501") {
      return "Недостаточно прав. Проверьте RLS.";
    }

    return error?.message || "Неизвестная ошибка.";
  }

  async function init({
    container,
    db,
    ui,
    signal
  }) {
    const $ = id => container.querySelector(`#${id}`);

    const state = {
      active: true,
      restaurants: [],
      loading: false,
      saving: false,
      requestVersion: 0,
      events: new AbortController()
    };

    current = state;

    const tbody = $("restaurantTableBody");

    function alive() {
      return state.active && !signal?.aborted;
    }

    function setListError(message = "") {
      const el = $("restaurantListError");
      el.textContent = message;
      el.hidden = !message;
    }

    function stats() {
      const list = state.restaurants;

      $("restaurantStatTotal").textContent =
        list.length;

      $("restaurantStatActive").textContent =
        list.filter(r => r.is_active).length;

      $("restaurantStatInactive").textContent =
        list.filter(r => !r.is_active).length;
    }

    // ======================================
    // TABLE
    // ======================================

    function render() {
      if (!alive()) return;

      tbody.replaceChildren();

      const query = $("restaurantSearch")
        .value.trim().toLowerCase();

      const filter = $("restaurantStatusFilter").value;

      const filtered = state.restaurants.filter(r => {
        const code = String(r.code ?? "");
        const name = String(r.name ?? "");

        const searchMatch =
          code.toLowerCase().includes(query) ||
          name.toLowerCase().includes(query);

        const statusMatch =
          filter === "all" ||
          (filter === "active" && r.is_active) ||
          (filter === "inactive" && !r.is_active);

        return searchMatch && statusMatch;
      });

      $("restaurantEmpty").hidden =
        filtered.length > 0;

      for (const restaurant of filtered) {
        const row = document.createElement("tr");

        row.append(
          cell(restaurant.code, "restaurant-code"),
          cell(restaurant.name, "restaurant-name")
        );

        const statusCell = document.createElement("td");

        statusCell.appendChild(
          ui.status(
            restaurant.is_active
              ? "Активен"
              : "Неактивен",
            restaurant.is_active
              ? "active"
              : "inactive"
          )
        );

        row.appendChild(statusCell);

        const actionsCell = document.createElement("td");

        actionsCell.className =
          "restaurant-actions-cell";

        const actions = ui.createElement(
          "div",
          "ui-actions"
        );

        const editBtn = ui.button(
          "Изменить",
          "outline",
          () => openForm(restaurant)
        );

        editBtn.classList.add("btn-sm");

        const statusBtn = ui.button(
          restaurant.is_active
            ? "Деактивировать"
            : "Активировать",
          "outline",
          () => changeStatus(restaurant)
        );

        statusBtn.classList.add("btn-sm");

        editBtn.disabled = state.loading;
        statusBtn.disabled = state.loading;

        actions.append(editBtn, statusBtn);
        actionsCell.appendChild(actions);

        row.appendChild(actionsCell);
        tbody.appendChild(row);
      }
    }

    // ======================================
    // LOAD
    // ======================================

    async function loadRestaurants() {
      if (!alive()) return;

      const version = ++state.requestVersion;

      state.loading = true;
      $("restaurantRefreshBtn").disabled = true;

      setListError("");

      try {
        let query = db
          .from("restaurants")
          .select("id, code, name, is_active")
          .order("code", { ascending: true });

        if (signal) {
          query = query.abortSignal(signal);
        }

        const { data, error } = await query;

        if (!alive() ||
            version !== state.requestVersion) {
          return;
        }

        if (error) throw error;

        state.restaurants = data || [];

        stats();
        render();

      } catch (error) {
        if (!alive()) return;

        setListError(
          "Ошибка загрузки: " +
          errorMessage(error)
        );

        throw error;

      } finally {
        if (alive() &&
            version === state.requestVersion) {
          state.loading = false;
          $("restaurantRefreshBtn").disabled = false;
          render();
        }
      }
    }

    // ======================================
    // MODAL FORM
    // ======================================

    function openForm(restaurant = null) {
      if (!alive() || state.saving) return;

      const editing = Boolean(restaurant);

      const form = document.createElement("form");

      const body = ui.createElement(
        "div",
        "ui-modal-body"
      );

      function makeInput(
        labelText,
        value,
        maxLength,
        placeholder
      ) {
        const label = ui.createElement(
          "label",
          "ui-field"
        );

        label.appendChild(
          ui.createElement(
            "span",
            "",
            labelText
          )
        );

        const input = document.createElement("input");

        input.className = "ui-input";
        input.type = "text";
        input.value = value;
        input.maxLength = maxLength;
        input.placeholder = placeholder;
        input.required = true;
        input.autocomplete = "off";

        label.appendChild(input);
        body.appendChild(label);

        return input;
      }

      const codeInput = makeInput(
        "Код ресторана",
        restaurant?.code || "",
        20,
        "Например, 02014"
      );

      const nameInput = makeInput(
        "Название ресторана",
        restaurant?.name || "",
        150,
        "Например, Парк Сейфуллина"
      );

      const activeLabel = ui.createElement(
        "label",
        "ui-checkbox"
      );

      const activeInput = document.createElement("input");

      activeInput.type = "checkbox";
      activeInput.checked =
        restaurant ? restaurant.is_active : true;

      activeLabel.append(
        activeInput,
        ui.createElement(
          "span",
          "",
          "Активный ресторан"
        )
      );

      body.appendChild(activeLabel);

      const errorBox = ui.createElement(
        "p",
        "ui-error"
      );

      errorBox.hidden = true;
      body.appendChild(errorBox);

      function showError(message) {
        errorBox.textContent = message;
        errorBox.hidden = !message;
      }

      const footer = ui.createElement(
        "div",
        "ui-modal-footer"
      );

      const cancelBtn = ui.button(
        "Отмена",
        "secondary"
      );

      const saveBtn = document.createElement("button");

      saveBtn.type = "submit";
      saveBtn.className = "btn btn-primary";
      saveBtn.textContent = "Сохранить";

      footer.append(cancelBtn, saveBtn);
      form.append(body, footer);

      const modal = ui.openModal({
        title: editing
          ? "Изменить ресторан"
          : "Добавить ресторан",
        subtitle: "Заполните данные ресторана",
        content: form,
        canClose: () => !state.saving
      });

      cancelBtn.addEventListener("click", () => {
        if (!state.saving) modal.close();
      });

      form.addEventListener("submit", async event => {
        event.preventDefault();

        if (!alive() || state.saving) return;

        showError("");

        const code = codeInput.value.trim();
        const name = nameInput.value.trim();

        if (!/^[A-Za-z0-9_-]{2,20}$/.test(code)) {
          showError(
            "Код: 2–20 символов, латинские буквы, " +
            "цифры, _ или -."
          );
          return;
        }

        if (!name) {
          showError("Введите название ресторана.");
          return;
        }

        const duplicate = state.restaurants.some(r =>
          String(r.code).toLowerCase() ===
            code.toLowerCase() &&
          r.id !== restaurant?.id
        );

        if (duplicate) {
          showError(
            "Ресторан с таким кодом уже существует."
          );
          return;
        }

        state.saving = true;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        saveBtn.textContent = "Сохранение...";

        try {
          const payload = {
            code,
            name,
            is_active: activeInput.checked
          };

          let result;

          if (editing) {
            result = await db
              .from("restaurants")
              .update(payload)
              .eq("id", restaurant.id)
              .select("id")
              .single();
          } else {
            result = await db
              .from("restaurants")
              .insert(payload)
              .select("id")
              .single();
          }

          if (!alive()) return;

          if (result.error) throw result.error;

          state.saving = false;
          modal.close();

          ui.toast("Ресторан успешно сохранен.");

          await loadRestaurants();

        } catch (error) {
          if (!alive()) return;

          showError(errorMessage(error));
          console.error("Restaurant save:", error);

        } finally {
          state.saving = false;

          if (alive()) {
            saveBtn.disabled = false;
            cancelBtn.disabled = false;
            saveBtn.textContent = "Сохранить";
          }
        }
      });
    }

    // ======================================
    // STATUS
    // ======================================

    async function changeStatus(restaurant) {
      if (!alive() || state.loading) return;

      const nextStatus = !restaurant.is_active;

      const confirmed = await ui.confirm({
        title: nextStatus
          ? "Активировать ресторан?"
          : "Деактивировать ресторан?",

        message:
          `${restaurant.code} — ${restaurant.name}. ` +
          (nextStatus
            ? "Доступ к ресторану будет восстановлен."
            : "Доступ сотрудников к ресторану будет ограничен."),

        confirmText: nextStatus
          ? "Активировать"
          : "Деактивировать",

        danger: !nextStatus
      });

      if (!confirmed || !alive()) return;

      state.loading = true;
      $("restaurantRefreshBtn").disabled = true;
      render();

      try {
        const { data, error } = await db
          .from("restaurants")
          .update({ is_active: nextStatus })
          .eq("id", restaurant.id)
          .eq("is_active", restaurant.is_active)
          .select("id");

        if (!alive()) return;

        if (error) throw error;

        if (!data || data.length !== 1) {
          throw new Error(
            "Статус уже изменен. Обновите список."
          );
        }

        ui.toast("Статус ресторана обновлен.");

        await loadRestaurants();

      } catch (error) {
        if (!alive()) return;

        ui.toast(
          "Ошибка: " + errorMessage(error)
        );

      } finally {
        state.loading = false;

        if (alive()) {
          $("restaurantRefreshBtn").disabled = false;
          render();
        }
      }
    }

    // ======================================
    // INITIAL DATA LOAD
    // ======================================

    await loadRestaurants();

    if (!alive()) return;

    // ======================================
    // EVENTS
    // ======================================

    const eventOptions = {
      signal: state.events.signal
    };

    $("restaurantAddBtn").addEventListener(
      "click",
      () => openForm(),
      eventOptions
    );

    $("restaurantRefreshBtn").addEventListener(
      "click",
      () => loadRestaurants().catch(console.error),
      eventOptions
    );

    $("restaurantSearch").addEventListener(
      "input",
      render,
      eventOptions
    );

    $("restaurantStatusFilter").addEventListener(
      "change",
      render,
      eventOptions
    );
  }

  // ========================================
  // CLEANUP
  // ========================================

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.requestVersion++;
    current.events.abort();

    window.AdminUI.closeModal();

    current = null;
  }

  window.AdminPageLoader.register(
    "restaurants",
    {
      init,
      cleanup
    }
  );
})();
