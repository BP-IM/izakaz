
/* =====================================================
   IZAKAZ v0.3.0
   DELIVERY SCHEDULES — 7.5.2

   Admin:
   - Select restaurant
   - Select supplier: ABL / Cola
   - View weekly schedules
   - Create schedule
   - Edit schedule
   - Delete schedule
   ===================================================== */

(function () {
  "use strict";

  let current = null;

  const DAYS = [
    { value: 1, label: "Понедельник" },
    { value: 2, label: "Вторник" },
    { value: 3, label: "Среда" },
    { value: 4, label: "Четверг" },
    { value: 5, label: "Пятница" },
    { value: 6, label: "Суббота" },
    { value: 7, label: "Воскресенье" }
  ];

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector("#" + id);

    const state = {
      active: true,
      busy: false,
      restaurants: [],
      schedules: [],
      restaurantId: "",
      supplier: "abl",
      version: 0,
      events: new AbortController()
    };

    current = state;

    const restaurantSelect = $("dsRestaurant");
    const supplierSelect = $("dsSupplier");
    const tableBody = $("dsTableBody");
    const addButton = $("dsAdd");
    const refreshButton = $("dsRefresh");
    const description = $("dsDescription");
    const errorBox = $("dsError");
    const emptyBox = $("dsEmpty");

    const alive = () =>
      state.active && !signal?.aborted;

    function element(tag, className = "", text = null) {
      const node = document.createElement(tag);

      if (className) node.className = className;
      if (text !== null) node.textContent = String(text);

      return node;
    }

    function cell(text, className = "") {
      return element("td", className, text);
    }

    function button(label, variant = "outline") {
      const node = ui.button(label, variant);
      node.type = "button";
      node.classList.add("btn-sm");
      return node;
    }

    function showError(message = "") {
      errorBox.textContent = message;
      errorBox.hidden = !message;
    }

    function getError(error) {
      if (error?.code === "23505") {
        return "Этот день поставки уже добавлен.";
      }

      if (error?.code === "23514") {
        return "Некорректный день недели или поставщик.";
      }

      if (error?.code === "23503") {
        return "Выбранный ресторан не найден.";
      }

      if (error?.code === "42501") {
        return "Недостаточно прав для этой операции.";
      }

      return error?.message || "Неизвестная ошибка.";
    }

    function dayName(value) {
      return DAYS.find(day =>
        day.value === Number(value)
      )?.label || "Неизвестный день";
    }

    function selectedRestaurant() {
      return state.restaurants.find(
        restaurant => restaurant.id === state.restaurantId
      ) || null;
    }

    function renderRestaurants() {
      restaurantSelect.replaceChildren();

      if (state.restaurants.length === 0) {
        restaurantSelect.appendChild(
          new Option("Рестораны не найдены", "")
        );
        restaurantSelect.disabled = true;
        return;
      }

      restaurantSelect.disabled = state.busy;

      for (const restaurant of state.restaurants) {
        const label =
          `${restaurant.code} — ${restaurant.name}` +
          (restaurant.is_active
            ? ""
            : " (неактивен)");

        restaurantSelect.appendChild(
          new Option(label, restaurant.id)
        );
      }

      restaurantSelect.value = state.restaurantId;
    }

    function render() {
      if (!alive()) return;

      const restaurant = selectedRestaurant();

      addButton.disabled =
        state.busy || !restaurant;

      refreshButton.disabled = state.busy;

      supplierSelect.disabled = state.busy;
      restaurantSelect.disabled =
        state.busy || state.restaurants.length === 0;

      description.textContent = restaurant
        ? `${restaurant.name} / ${state.supplier.toUpperCase()}`
        : "Выберите ресторан";

      tableBody.replaceChildren();

      const rows = [...state.schedules].sort(
        (a, b) =>
          a.delivery_day - b.delivery_day
      );

      emptyBox.hidden = rows.length > 0;

      for (const schedule of rows) {
        const tr = element("tr");

        tr.appendChild(
          cell(
            dayName(schedule.delivery_day),
            "ds-day"
          )
        );

        tr.appendChild(
          cell(dayName(schedule.order_day))
        );

        const actionCell = element("td");
        const actions = element("div", "ds-actions");

        const edit = button("Изменить");
        const remove = button("Удалить");

        remove.classList.add("ds-danger");

        edit.disabled = state.busy;
        remove.disabled = state.busy;

        edit.addEventListener(
          "click",
          () => openScheduleModal(schedule)
        );

        remove.addEventListener(
          "click",
          () => deleteSchedule(schedule)
        );

        actions.append(edit, remove);
        actionCell.appendChild(actions);
        tr.appendChild(actionCell);

        tableBody.appendChild(tr);
      }
    }

    // ==========================================
    // LOAD RESTAURANTS
    // ==========================================

    async function loadRestaurants() {
      if (!alive()) return;

      showError("");

      const { data, error } = await db
        .from("restaurants")
        .select("id,code,name,is_active")
        .order("code")
        .abortSignal(signal);

      if (error) throw error;
      if (!alive()) return;

      state.restaurants = data || [];

      const previousExists = state.restaurants.some(
        restaurant =>
          restaurant.id === state.restaurantId
      );

      if (!previousExists) {
        state.restaurantId =
          state.restaurants[0]?.id || "";
      }

      renderRestaurants();
    }

    // ==========================================
    // LOAD SELECTED SCHEDULES
    // ==========================================

    async function loadSchedules() {
      if (!alive()) return;

      const version = ++state.version;
      const restaurantId = state.restaurantId;
      const supplier = state.supplier;

      showError("");
      refreshButton.disabled = true;

      try {
        if (!restaurantId) {
          state.schedules = [];
          render();
          return;
        }

        const { data, error } = await db
          .from("delivery_schedules")
          .select(
            "id,restaurant_id,supplier," +
            "delivery_day,order_day,created_at,updated_at"
          )
          .eq("restaurant_id", restaurantId)
          .eq("supplier", supplier)
          .order("delivery_day")
          .abortSignal(signal);

        if (error) throw error;

        if (
          !alive() ||
          version !== state.version
        ) {
          return;
        }

        state.schedules = data || [];
        render();

      } catch (error) {
        if (!alive() || version !== state.version) {
          return;
        }

        console.error(
          "Load delivery schedules:",
          error
        );

        showError(
          "Ошибка загрузки графика: " + getError(error)
        );

        state.schedules = [];
        render();

        throw error;

      } finally {
        if (
          alive() &&
          version === state.version
        ) {
          refreshButton.disabled = state.busy;
        }
      }
    }

    // ==========================================
    // ADD / EDIT MODAL
    // ==========================================

    function openScheduleModal(schedule = null) {
      if (
        !alive() ||
        state.busy ||
        !state.restaurantId
      ) {
        return;
      }

      const editing = Boolean(schedule);
      const form = element("form");
      const body = element("div", "ui-modal-body");

      const createSelect = (
        labelText,
        selectedValue
      ) => {
        const wrapper = element("label", "ui-field");
        const select = element("select", "ui-select");

        for (const day of DAYS) {
          select.appendChild(
            new Option(day.label, String(day.value))
          );
        }

        select.value = String(selectedValue);

        wrapper.append(
          element("span", "", labelText),
          select
        );

        body.appendChild(wrapper);

        return select;
      };

      const deliveryDay = createSelect(
        "День поставки",
        schedule?.delivery_day ?? 1
      );

      const orderDay = createSelect(
        "День заказа",
        schedule?.order_day ?? 1
      );

      const modalError = element("div", "ui-error");
      modalError.hidden = true;
      body.appendChild(modalError);

      const footer = element("div", "ui-modal-footer");
      const cancel = button("Отмена", "secondary");
      const save = ui.button(
        editing ? "Сохранить" : "Добавить",
        "primary"
      );

      save.type = "submit";

      footer.append(cancel, save);
      form.append(body, footer);

      const restaurantId = state.restaurantId;
      const supplier = state.supplier;
      const restaurantName =
        selectedRestaurant()?.name || "";

      ui.openModal({
        title: editing
          ? "Изменить график"
          : "Добавить поставку",
        subtitle:
          `${restaurantName} / ${supplier.toUpperCase()}`,
        content: form,
        canClose: () => !state.busy
      });

      cancel.addEventListener("click", () => {
        if (!state.busy) ui.closeModal();
      });

      form.addEventListener("submit", async event => {
        event.preventDefault();

        if (!alive() || state.busy) return;

        modalError.hidden = true;
        modalError.textContent = "";

        const newDeliveryDay =
          Number(deliveryDay.value);

        const newOrderDay =
          Number(orderDay.value);

        if (
          !Number.isInteger(newDeliveryDay) ||
          !Number.isInteger(newOrderDay) ||
          newDeliveryDay < 1 ||
          newDeliveryDay > 7 ||
          newOrderDay < 1 ||
          newOrderDay > 7
        ) {
          modalError.textContent =
            "Выберите корректные дни недели.";
          modalError.hidden = false;
          return;
        }

        const duplicate = state.schedules.some(
          row =>
            row.delivery_day === newDeliveryDay &&
            row.id !== schedule?.id
        );

        if (duplicate) {
          modalError.textContent =
            "Для этого дня поставка уже настроена.";
          modalError.hidden = false;
          return;
        }

        if (
          editing &&
          schedule.delivery_day === newDeliveryDay &&
          schedule.order_day === newOrderDay
        ) {
          ui.closeModal();
          ui.toast("Нет изменений.");
          return;
        }

        state.busy = true;
        save.disabled = true;
        cancel.disabled = true;
        save.textContent = "Сохранение...";

        try {
          if (editing) {
            const { data, error } = await db
              .from("delivery_schedules")
              .update({
                delivery_day: newDeliveryDay,
                order_day: newOrderDay
              })
              .eq("id", schedule.id)
              .eq("restaurant_id", restaurantId)
              .eq("supplier", supplier)
              .select("id")
              .single();

            if (error) throw error;
            if (!data) {
              throw new Error("Запись не найдена.");
            }

          } else {
            const { error } = await db
              .from("delivery_schedules")
              .insert({
                restaurant_id: restaurantId,
                supplier,
                delivery_day: newDeliveryDay,
                order_day: newOrderDay
              });

            if (error) throw error;
          }

          if (!alive()) return;

          state.busy = false;
          ui.closeModal();

          ui.toast(
            editing
              ? "График обновлён."
              : "День поставки добавлен."
          );

          await loadSchedules();

        } catch (error) {
          if (!alive()) return;

          console.error(
            "Save delivery schedule:",
            error
          );

          modalError.textContent = getError(error);
          modalError.hidden = false;

        } finally {
          state.busy = false;
          save.disabled = false;
          cancel.disabled = false;
          save.textContent = editing
            ? "Сохранить"
            : "Добавить";

          if (alive()) render();
        }
      });
    }

    // ==========================================
    // DELETE SCHEDULE
    // ==========================================

    async function deleteSchedule(schedule) {
      if (!alive() || state.busy) return;

      const restaurantId = state.restaurantId;
      const supplier = state.supplier;
      const restaurantName =
        selectedRestaurant()?.name || "";

      const accepted = await ui.confirm({
        title: "Удалить день поставки?",
        message:
          `${restaurantName} / ${supplier.toUpperCase()}. ` +
          `Поставка: ${dayName(schedule.delivery_day)}. ` +
          `Заказ: ${dayName(schedule.order_day)}. ` +
          "Удалить эту запись из графика?",
        confirmText: "Удалить",
        cancelText: "Отмена",
        danger: true
      });

      if (!accepted || !alive() || state.busy) return;

      state.busy = true;
      render();
      showError("");

      let deleted = false;

      try {
        const { data, error } = await db
          .from("delivery_schedules")
          .delete()
          .eq("id", schedule.id)
          .eq("restaurant_id", restaurantId)
          .eq("supplier", supplier)
          .select("id")
          .single();

        if (error) throw error;
        if (!data) throw new Error("Запись не найдена.");

        deleted = true;

        if (!alive()) return;

        state.busy = false;
        ui.toast("День поставки удалён.");

        await loadSchedules();

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Delete delivery schedule:",
          error
        );

        showError(
          deleted
            ? "Запись удалена, но список не обновился: " +
              getError(error)
            : "Ошибка удаления: " + getError(error)
        );

      } finally {
        state.busy = false;
        if (alive()) render();
      }
    }

    // ==========================================
    // INITIALIZATION
    // ==========================================

    const events = {
      signal: state.events.signal
    };

    restaurantSelect.addEventListener(
      "change",
      () => {
        state.restaurantId = restaurantSelect.value;
        state.schedules = [];
        render();
        loadSchedules().catch(console.error);
      },
      events
    );

    supplierSelect.addEventListener(
      "change",
      () => {
        state.supplier = supplierSelect.value;
        state.schedules = [];
        render();
        loadSchedules().catch(console.error);
      },
      events
    );

    addButton.addEventListener(
      "click",
      () => openScheduleModal(),
      events
    );

    refreshButton.addEventListener(
      "click",
      async () => {
        if (state.busy) return;

        try {
          await loadRestaurants();
          await loadSchedules();
        } catch (error) {
          if (alive()) {
            showError(
              "Ошибка обновления: " + getError(error)
            );
          }
        }
      },
      events
    );

    try {
      await loadRestaurants();
      await loadSchedules();
    } catch (error) {
      if (alive()) {
        console.error(
          "Delivery schedules initialization:",
          error
        );

        showError(
          "Не удалось загрузить график: " +
          getError(error)
        );
      }
    }

    if (alive()) render();
  }

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.version++;
    current.events.abort();

    window.AdminUI.closeModal();
    current = null;
  }

  window.AdminPageLoader.register(
    "schedules",
    {
      init,
      cleanup
    }
  );
})();
