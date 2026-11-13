
/* =====================================================
   IZAKAZ v0.3.0 — EMPLOYEES MODULE

   Functions:
   - Employees list
   - Search / Restaurant / Status filters
   - Statistics
   - Create employee
   - Edit employee
   - Change restaurant
   - Block / Reactivate
   - Change password
   - DELETE EMPLOYEE (Stage 5.8)
   ===================================================== */

(function () {
  "use strict";

  let current = null;

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector(`#${id}`);

    const state = {
      active: true,
      employees: [],
      restaurants: [],
      requestVersion: 0,
      busy: false,
      events: new AbortController()
    };

    current = state;

    const tbody = $("employeeTableBody");

    function alive() {
      return state.active && !signal?.aborted;
    }

    function errorText(error) {
      return error?.message || "Неизвестная ошибка";
    }

    function el(tag, className = "", text = null) {
      const node = document.createElement(tag);

      if (className) node.className = className;

      if (text !== null) {
        node.textContent = String(text);
      }

      return node;
    }

    function td(content) {
      const node = document.createElement("td");

      if (content instanceof Node) {
        node.appendChild(content);
      } else {
        node.textContent = String(content ?? "");
      }

      return node;
    }

    function button(label, variant = "outline") {
      const node = ui.button(label, variant);
      node.type = "button";
      node.classList.add("btn-sm");
      return node;
    }

    function pageError(message = "") {
      const box = $("employeeError");
      box.textContent = message;
      box.hidden = !message;
    }

    function formError(parent) {
      const box = el("div", "ui-error");
      box.hidden = true;
      parent.appendChild(box);
      return box;
    }

    function showError(box, message) {
      box.textContent = message;
      box.hidden = !message;
    }

    function input(
      parent,
      title,
      type,
      placeholder,
      value = ""
    ) {
      const label = el("label", "ui-field");
      const field = el("input", "ui-input");

      field.type = type;
      field.placeholder = placeholder;
      field.value = value;
      field.required = true;

      label.append(
        el("span", "", title),
        field
      );

      parent.appendChild(label);

      return field;
    }

    function restaurantSelect(parent, selected = "") {
      const label = el("label", "ui-field");
      const select = el("select", "ui-select");

      select.required = true;

      select.appendChild(
        new Option("Выберите ресторан", "")
      );

      for (const r of state.restaurants) {
        if (!r.is_active && r.id !== selected) {
          continue;
        }

        select.appendChild(
          new Option(
            `${r.code} — ${r.name}` +
              (r.is_active ? "" : " (неактивен)"),
            r.id
          )
        );
      }

      select.value = selected;

      label.append(
        el("span", "", "Ресторан"),
        select
      );

      parent.appendChild(label);
      return select;
    }

    function footer(submitLabel) {
      const row = el("div", "ui-modal-footer");

      const cancel = button("Отмена", "secondary");
      const submit = el(
        "button",
        "btn btn-primary",
        submitLabel
      );

      submit.type = "submit";

      row.append(cancel, submit);

      return { row, cancel, submit };
    }

    function setBusy(
      value,
      submit,
      cancel,
      busyLabel,
      normalLabel
    ) {
      state.busy = value;

      if (submit) {
        submit.disabled = value;
        submit.textContent = value
          ? busyLabel
          : normalLabel;
      }

      if (cancel) {
        cancel.disabled = value;
      }
    }

    async function functionError(error) {
      let message = errorText(error);

      try {
        const response = error?.context;

        if (typeof response?.json === "function") {
          const body = await response.json();
          message = body?.error || message;
        }
      } catch (_) {
        // Keep original message.
      }

      return message;
    }

    // ==========================================
    // STATISTICS
    // ==========================================

    function renderStats() {
      $("employeeStatTotal").textContent =
        state.employees.length;

      $("employeeStatActive").textContent =
        state.employees.filter(
          employee => employee.is_active
        ).length;

      $("employeeStatBlocked").textContent =
        state.employees.filter(
          employee => !employee.is_active
        ).length;
    }

    // ==========================================
    // RESTAURANT FILTER
    // ==========================================

    function renderRestaurantFilter() {
      const select = $("employeeRestaurantFilter");
      const previous = select.value;

      select.replaceChildren(
        new Option("Все рестораны", "all")
      );

      for (const r of state.restaurants) {
        select.appendChild(
          new Option(
            `${r.code} — ${r.name}`,
            r.id
          )
        );
      }

      select.value = [...select.options].some(
        option => option.value === previous
      ) ? previous : "all";
    }

    // ==========================================
    // EMPLOYEES TABLE
    // ==========================================

    function renderTable() {
      if (!alive()) return;

      tbody.replaceChildren();

      const search = $("employeeSearch")
        .value.trim().toLowerCase();

      const restaurantId =
        $("employeeRestaurantFilter").value;

      const status =
        $("employeeStatusFilter").value;

      const rows = state.employees.filter(employee => {
        const text = [
          employee.full_name,
          employee.restaurant_name,
          employee.restaurant_code
        ].join(" ").toLowerCase();

        const matchesSearch =
          text.includes(search);

        const matchesRestaurant =
          restaurantId === "all" ||
          employee.restaurant_id === restaurantId;

        const matchesStatus =
          status === "all" ||
          (
            status === "active" &&
            employee.is_active
          ) ||
          (
            status === "blocked" &&
            !employee.is_active
          );

        return (
          matchesSearch &&
          matchesRestaurant &&
          matchesStatus
        );
      });

      $("employeeEmpty").hidden =
        rows.length > 0;

      for (const employee of rows) {
        const tr = el("tr");

        // --------------------------------------
        // EMPLOYEE
        // --------------------------------------

        const person = el("div", "employee-person");

        const avatar = el(
          "span",
          "employee-avatar",
          employee.full_name.trim()
            .charAt(0).toUpperCase() || "?"
        );

        const personInfo = el("div");

        personInfo.append(
          el(
            "div",
            "employee-name",
            employee.full_name
          ),
          el(
            "div",
            "employee-meta",
            "Сотрудник ресторана"
          )
        );

        person.append(avatar, personInfo);
        tr.appendChild(td(person));

        // --------------------------------------
        // RESTAURANT
        // --------------------------------------

        const restaurant = el("div");

        restaurant.append(
          el(
            "div",
            "employee-restaurant",
            employee.restaurant_name
          ),
          el(
            "span",
            "employee-restaurant-code",
            employee.restaurant_code
          )
        );

        tr.appendChild(td(restaurant));

        // --------------------------------------
        // STATUS
        // --------------------------------------

        tr.appendChild(
          td(
            ui.status(
              employee.is_active
                ? "Активен"
                : "Заблокирован",
              employee.is_active
                ? "active"
                : "danger"
            )
          )
        );

        // --------------------------------------
        // ACTION BUTTONS
        // --------------------------------------

        const actions = el("div", "ui-actions");

        actions.style.display = "flex";
        actions.style.gap = "8px";
        actions.style.flexWrap = "wrap";

        const editBtn = button("Изменить");

        const passwordBtn = button(
          "Сменить пароль"
        );

        const statusBtn = button(
          employee.is_active
            ? "Заблокировать"
            : "Активировать",
          employee.is_active
            ? "outline"
            : "primary"
        );

        // NEW: DELETE BUTTON

        const deleteBtn = button(
          "Удалить",
          "outline"
        );

        deleteBtn.style.color = "#dc2626";
        deleteBtn.style.borderColor = "#f1b6b6";

        editBtn.addEventListener(
          "click",
          () => openEditModal(employee),
          { signal: state.events.signal }
        );

        passwordBtn.addEventListener(
          "click",
          () => openPasswordModal(employee),
          { signal: state.events.signal }
        );

        statusBtn.addEventListener(
          "click",
          () => changeStatus(employee),
          { signal: state.events.signal }
        );

        deleteBtn.addEventListener(
          "click",
          () => deleteEmployee(employee),
          { signal: state.events.signal }
        );

        actions.append(
          editBtn,
          passwordBtn,
          statusBtn,
          deleteBtn
        );

        tr.appendChild(td(actions));
        tbody.appendChild(tr);
      }
    }

    // ==========================================
    // LOAD EMPLOYEES
    // ==========================================

    async function loadEmployees() {
      if (!alive()) return;

      const version = ++state.requestVersion;

      $("employeeRefreshBtn").disabled = true;
      pageError("");

      try {
        const results = await Promise.all([
          db.from("restaurant_members")
            .select(
              "user_id, restaurant_id, role, is_active"
            )
            .eq("role", "restaurant")
            .abortSignal(signal),

          db.from("profiles")
            .select("id, full_name")
            .abortSignal(signal),

          db.from("restaurants")
            .select("id, code, name, is_active")
            .order("code")
            .abortSignal(signal)
        ]);

        if (
          !alive() ||
          version !== state.requestVersion
        ) {
          return;
        }

        for (const result of results) {
          if (result.error) {
            throw result.error;
          }
        }

        const [
          members,
          profiles,
          restaurants
        ] = results.map(result => result.data || []);

        const profileMap = new Map(
          profiles.map(p => [p.id, p])
        );

        const restaurantMap = new Map(
          restaurants.map(r => [r.id, r])
        );

        state.restaurants = restaurants;

        state.employees = members.map(member => {
          const profile = profileMap.get(
            member.user_id
          );

          const restaurant = restaurantMap.get(
            member.restaurant_id
          );

          return {
            user_id: member.user_id,
            restaurant_id: member.restaurant_id,
            is_active: member.is_active,

            full_name:
              profile?.full_name || "Без имени",

            restaurant_name:
              restaurant?.name || "Не назначен",

            restaurant_code:
              restaurant?.code || "—"
          };
        });

        state.employees.sort((a, b) =>
          a.full_name.localeCompare(
            b.full_name,
            "ru"
          )
        );

        renderRestaurantFilter();
        renderStats();
        renderTable();

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Employees loading:",
          error
        );

        pageError(
          "Ошибка загрузки: " + errorText(error)
        );

        throw error;

      } finally {
        if (
          alive() &&
          version === state.requestVersion
        ) {
          $("employeeRefreshBtn").disabled = false;
        }
      }
    }

    // ==========================================
    // CREATE EMPLOYEE
    // ==========================================

    function openCreateModal() {
      if (!alive() || state.busy) return;

      if (!state.restaurants.some(r => r.is_active)) {
        ui.toast("Нет активных ресторанов.");
        return;
      }

      const form = el("form");
      const body = el("div", "ui-modal-body");

      const name = input(
        body,
        "ФИО сотрудника",
        "text",
        "Имя и фамилия"
      );

      name.minLength = 2;
      name.maxLength = 150;

      const email = input(
        body,
        "Логин (Email)",
        "email",
        "employee@example.com"
      );

      email.maxLength = 254;
      email.autocomplete = "off";

      const password = input(
        body,
        "Пароль",
        "password",
        "Минимум 6 символов"
      );

      password.minLength = 6;
      password.maxLength = 128;
      password.autocomplete = "new-password";

      const restaurant = restaurantSelect(body);

      body.appendChild(
        el(
          "p",
          "muted",
          "Аккаунт создается сразу. " +
          "Подтверждение Email не требуется."
        )
      );

      const errorBox = formError(body);
      const controls = footer("Создать сотрудника");

      form.append(body, controls.row);

      ui.openModal({
        title: "Добавить сотрудника",
        subtitle: "Создание аккаунта IZAKAZ",
        content: form,
        canClose: () => !state.busy
      });

      controls.cancel.addEventListener(
        "click",
        () => {
          if (!state.busy) ui.closeModal();
        }
      );

      form.addEventListener(
        "submit",
        async event => {
          event.preventDefault();

          if (!alive() || state.busy) return;

          const fullName = name.value.trim();
          const login = email.value.trim()
            .toLowerCase();
          const secret = password.value;
          const restaurantId = restaurant.value;

          showError(errorBox, "");

          if (
            fullName.length < 2 ||
            !restaurantId ||
            secret.length < 6 ||
            secret.length > 128
          ) {
            showError(
              errorBox,
              "Проверьте заполненные поля."
            );
            return;
          }

          setBusy(
            true,
            controls.submit,
            controls.cancel,
            "Создание...",
            "Создать сотрудника"
          );

          try {
            const { data, error } =
              await db.functions.invoke(
                "create-employee",
                {
                  body: {
                    full_name: fullName,
                    email: login,
                    password: secret,
                    restaurant_id: restaurantId
                  }
                }
              );

            if (error) {
              throw new Error(
                await functionError(error)
              );
            }

            if (!data?.success) {
              throw new Error(
                data?.error ||
                "Не удалось создать сотрудника"
              );
            }

            if (!alive()) return;

            password.value = "";
            state.busy = false;

            ui.closeModal();

            ui.toast(
              data.audit_logged === false
                ? "Сотрудник создан, но аудит не записан."
                : "Сотрудник успешно создан."
            );

            await loadEmployees();

          } catch (error) {
            if (!alive()) return;

            console.error(
              "Create employee:",
              error
            );

            showError(errorBox, errorText(error));

          } finally {
            password.value = "";

            setBusy(
              false,
              controls.submit,
              controls.cancel,
              "Создание...",
              "Создать сотрудника"
            );
          }
        }
      );
    }

    // ==========================================
    // EDIT EMPLOYEE
    // ==========================================

    function openEditModal(employee) {
      if (!alive() || state.busy) return;

      const form = el("form");
      const body = el("div", "ui-modal-body");

      const name = input(
        body,
        "ФИО сотрудника",
        "text",
        "Имя и фамилия",
        employee.full_name
      );

      name.minLength = 2;
      name.maxLength = 150;

      const restaurant = restaurantSelect(
        body,
        employee.restaurant_id
      );

      const errorBox = formError(body);
      const controls = footer(
        "Сохранить изменения"
      );

      form.append(body, controls.row);

      ui.openModal({
        title: "Изменить сотрудника",
        subtitle: employee.full_name,
        content: form,
        canClose: () => !state.busy
      });

      controls.cancel.addEventListener(
        "click",
        () => {
          if (!state.busy) ui.closeModal();
        }
      );

      form.addEventListener(
        "submit",
        async event => {
          event.preventDefault();

          if (!alive() || state.busy) return;

          const fullName = name.value.trim();
          const restaurantId = restaurant.value;

          const nameChanged =
            fullName !== employee.full_name;

          const restaurantChanged =
            restaurantId !== employee.restaurant_id;

          showError(errorBox, "");

          if (
            fullName.length < 2 ||
            !restaurantId
          ) {
            showError(
              errorBox,
              "Проверьте заполненные поля."
            );
            return;
          }

          if (
            !nameChanged &&
            !restaurantChanged
          ) {
            ui.closeModal();
            return;
          }

          const targetRestaurant =
            state.restaurants.find(
              r => r.id === restaurantId
            );

          if (
            restaurantChanged &&
            (
              !targetRestaurant ||
              !targetRestaurant.is_active
            )
          ) {
            showError(
              errorBox,
              "Нельзя перевести сотрудника " +
              "в неактивный ресторан."
            );
            return;
          }

          setBusy(
            true,
            controls.submit,
            controls.cancel,
            "Сохранение...",
            "Сохранить изменения"
          );

          try {
            if (nameChanged) {
              const { error } = await db
                .from("profiles")
                .update({
                  full_name: fullName
                })
                .eq("id", employee.user_id)
                .select("id")
                .single();

              if (error) throw error;
            }

            if (restaurantChanged) {
              const { error } = await db
                .from("restaurant_members")
                .update({
                  restaurant_id: restaurantId
                })
                .eq("user_id", employee.user_id)
                .eq("role", "restaurant")
                .select("user_id")
                .single();

              if (error) throw error;
            }

            if (!alive()) return;

            state.busy = false;

            ui.closeModal();
            ui.toast("Изменения сохранены.");

            await loadEmployees();

          } catch (error) {
            if (!alive()) return;

            console.error(
              "Edit employee:",
              error
            );

            showError(
              errorBox,
              errorText(error) +
                ". Проверьте сохраненные данные."
            );

          } finally {
            setBusy(
              false,
              controls.submit,
              controls.cancel,
              "Сохранение...",
              "Сохранить изменения"
            );
          }
        }
      );
    }

    // ==========================================
    // CHANGE PASSWORD
    // ==========================================

    function openPasswordModal(employee) {
      if (!alive() || state.busy) return;

      const form = el("form");
      const body = el("div", "ui-modal-body");

      const newPassword = input(
        body,
        "Новый пароль",
        "password",
        "Минимум 6 символов"
      );

      newPassword.minLength = 6;
      newPassword.maxLength = 128;
      newPassword.autocomplete = "new-password";

      const confirmPassword = input(
        body,
        "Повторите пароль",
        "password",
        "Введите пароль повторно"
      );

      confirmPassword.minLength = 6;
      confirmPassword.maxLength = 128;
      confirmPassword.autocomplete = "new-password";

      const showRow = el("label", "ui-field");

      const visibility = el("span");

      visibility.style.display = "flex";
      visibility.style.alignItems = "center";
      visibility.style.gap = "8px";

      const showCheckbox = el("input");
      showCheckbox.type = "checkbox";

      visibility.append(
        showCheckbox,
        el("span", "", "Показать пароль")
      );

      showRow.appendChild(visibility);
      body.appendChild(showRow);

      showCheckbox.addEventListener(
        "change",
        () => {
          const type = showCheckbox.checked
            ? "text"
            : "password";

          newPassword.type = type;
          confirmPassword.type = type;
        }
      );

      body.appendChild(
        el(
          "p",
          "muted",
          "Пароль будет изменен без " +
          "подтверждения Email."
        )
      );

      const errorBox = formError(body);
      const controls = footer("Сохранить пароль");

      form.append(body, controls.row);

      ui.openModal({
        title: "Сменить пароль",
        subtitle: employee.full_name,
        content: form,
        canClose: () => !state.busy
      });

      controls.cancel.addEventListener(
        "click",
        () => {
          if (!state.busy) ui.closeModal();
        }
      );

      form.addEventListener(
        "submit",
        async event => {
          event.preventDefault();

          if (!alive() || state.busy) return;

          const password = newPassword.value;

          showError(errorBox, "");

          if (
            password.length < 6 ||
            password.length > 128
          ) {
            showError(
              errorBox,
              "Пароль должен содержать " +
              "от 6 до 128 символов."
            );
            return;
          }

          if (
            password !== confirmPassword.value
          ) {
            showError(
              errorBox,
              "Пароли не совпадают."
            );
            return;
          }

          setBusy(
            true,
            controls.submit,
            controls.cancel,
            "Сохранение...",
            "Сохранить пароль"
          );

          try {
            const { data, error } =
              await db.functions.invoke(
                "update-employee-password",
                {
                  body: {
                    user_id: employee.user_id,
                    password
                  }
                }
              );

            if (error) {
              throw new Error(
                await functionError(error)
              );
            }

            if (!data?.success) {
              throw new Error(
                data?.error ||
                "Не удалось изменить пароль"
              );
            }

            if (!alive()) return;

            newPassword.value = "";
            confirmPassword.value = "";

            state.busy = false;
            ui.closeModal();

            ui.toast(
              data.audit_logged === false
                ? "Пароль изменен, но аудит не записан."
                : "Пароль сотрудника изменен."
            );

          } catch (error) {
            if (!alive()) return;

            console.error(
              "Password update:",
              errorText(error)
            );

            showError(
              errorBox,
              errorText(error)
            );

          } finally {
            newPassword.value = "";
            confirmPassword.value = "";

            setBusy(
              false,
              controls.submit,
              controls.cancel,
              "Сохранение...",
              "Сохранить пароль"
            );
          }
        }
      );
    }

    // ==========================================
    // BLOCK / REACTIVATE
    // ==========================================

    async function changeStatus(employee) {
      if (!alive() || state.busy) return;

      const activating = !employee.is_active;

      const accepted = await ui.confirm({
        title: activating
          ? "Активировать сотрудника?"
          : "Заблокировать сотрудника?",

        message: activating
          ? `Восстановить доступ для "${employee.full_name}"?`
          : `Заблокировать доступ для "${employee.full_name}"?`,

        confirmText: activating
          ? "Активировать"
          : "Заблокировать",

        cancelText: "Отмена",
        danger: !activating
      });

      if (
        !accepted ||
        !alive() ||
        state.busy
      ) {
        return;
      }

      state.busy = true;

      try {
        const { error } = await db
          .from("restaurant_members")
          .update({
            is_active: activating
          })
          .eq("user_id", employee.user_id)
          .eq("role", "restaurant")
          .eq("is_active", employee.is_active)
          .select("user_id")
          .single();

        if (error) throw error;
        if (!alive()) return;

        ui.toast(
          activating
            ? "Сотрудник активирован."
            : "Сотрудник заблокирован."
        );

        await loadEmployees();

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Employee status:",
          error
        );

        pageError(
          "Ошибка изменения статуса: " +
          errorText(error)
        );

      } finally {
        state.busy = false;
      }
    }

    // ==========================================
    // DELETE EMPLOYEE — NEW
    // ==========================================

    async function deleteEmployee(employee) {
      if (!alive() || state.busy) return;

      // First confirmation uses existing Shared UI.
      const accepted = await ui.confirm({
        title: "Удалить сотрудника?",

        message:
          `Сотрудник "${employee.full_name}" ` +
          "будет полностью удален из IZAKAZ. " +
          "Аккаунт, профиль и привязка к ресторану " +
          "будут удалены без возможности восстановления. " +
          "Для повторного доступа потребуется " +
          "новая регистрация.",

        confirmText: "Удалить навсегда",
        cancelText: "Отмена",
        danger: true
      });

      if (
        !accepted ||
        !alive() ||
        state.busy
      ) {
        return;
      }

      state.busy = true;

      // Prevent repeated deletion while request runs.
      $("employeeRefreshBtn").disabled = true;
      pageError("");

      try {
        const { data, error } =
          await db.functions.invoke(
            "delete-employee",
            {
              body: {
                user_id: employee.user_id
              }
            }
          );

        if (error) {
          throw new Error(
            await functionError(error)
          );
        }

        if (!data?.success) {
          throw new Error(
            data?.error ||
            "Не удалось удалить сотрудника"
          );
        }

        if (!alive()) return;

        ui.toast(
          data.audit_logged === false
            ? "Сотрудник удален, но аудит не записан."
            : "Сотрудник успешно удален."
        );

        await loadEmployees();

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Delete employee:",
          error
        );

        pageError(
          "Ошибка удаления сотрудника: " +
          errorText(error)
        );

      } finally {
        state.busy = false;

        if (alive()) {
          $("employeeRefreshBtn").disabled = false;
        }
      }
    }

    // ==========================================
    // INITIALIZATION
    // ==========================================

    await loadEmployees();

    if (!alive()) return;

    $("employeeAddBtn").disabled = false;

    const options = {
      signal: state.events.signal
    };

    $("employeeAddBtn").addEventListener(
      "click",
      openCreateModal,
      options
    );

    $("employeeSearch").addEventListener(
      "input",
      renderTable,
      options
    );

    $("employeeRestaurantFilter").addEventListener(
      "change",
      renderTable,
      options
    );

    $("employeeStatusFilter").addEventListener(
      "change",
      renderTable,
      options
    );

    $("employeeRefreshBtn").addEventListener(
      "click",
      () => {
        if (!state.busy) {
          loadEmployees().catch(console.error);
        }
      },
      options
    );
  }

  // ==========================================
  // CLEANUP
  // ==========================================

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.requestVersion++;

    current.events.abort();

    window.AdminUI.closeModal();

    current = null;
  }

  // ==========================================
  // REGISTER MODULE
  // ==========================================

  window.AdminPageLoader.register("employees", {
    init,
    cleanup
  });
})();
