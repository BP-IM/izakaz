
/* =====================================================
   IZAKAZ v0.3.0 — SETTINGS MODULE
   Stage 7.8

   - Admin profile
   - Update full name
   - Change own password
   - System information
   ===================================================== */

(function () {
  "use strict";

  let current = null;

  async function init({ container, db, ui, signal }) {
    const $ = id => container.querySelector("#" + id);

    const state = {
      active: true,
      busy: false,
      userId: null,
      originalName: "",
      events: new AbortController()
    };

    current = state;

    const tabs = {
      profile: $("settingsTabProfile"),
      security: $("settingsTabSecurity"),
      about: $("settingsTabAbout")
    };

    const panels = {
      profile: $("settingsProfilePanel"),
      security: $("settingsSecurityPanel"),
      about: $("settingsAboutPanel")
    };

    const nameInput = $("settingsFullName");
    const emailInput = $("settingsEmail");
    const saveProfile = $("settingsSaveProfile");

    const newPassword = $("settingsNewPassword");
    const confirmPassword = $("settingsConfirmPassword");
    const savePassword = $("settingsSavePassword");

    function alive() {
      return state.active && !signal?.aborted;
    }

    function showError(message = "") {
      const box = $("settingsError");
      box.textContent = message;
      box.hidden = !message;
    }

    function showMessage(element, message = "", type = "success") {
      element.textContent = message;
      element.hidden = !message;

      element.classList.remove(
        "is-success",
        "is-error"
      );

      if (message) {
        element.classList.add(
          type === "error" ? "is-error" : "is-success"
        );
      }
    }

    function errorText(error) {
      if (error?.code === "42501") {
        return "Недостаточно прав для изменения профиля.";
      }

      if (error?.code === "23505") {
        return "Такая запись уже существует.";
      }

      return error?.message || "Неизвестная ошибка.";
    }

    function initials(name) {
      const parts = String(name || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);

      if (!parts.length) return "AD";

      return parts
        .slice(0, 2)
        .map(part => part.charAt(0))
        .join("")
        .toUpperCase();
    }

    function updateAccountHeader(name, email) {
      $("settingsAccountName").textContent =
        name || "Администратор";

      $("settingsAccountEmail").textContent =
        email || "Email не указан";

      $("settingsInitials").textContent =
        initials(name);
    }

    function activateTab(tabName) {
      for (const [name, button] of Object.entries(tabs)) {
        const selected = name === tabName;

        button.classList.toggle("is-active", selected);
        button.setAttribute(
          "aria-selected",
          String(selected)
        );

        panels[name].hidden = !selected;
      }
    }

    function updateSaveButton() {
      const name = nameInput.value.trim();

      saveProfile.disabled =
        state.busy ||
        !state.userId ||
        !name ||
        name.length > 150 ||
        name === state.originalName;
    }

    async function loadProfile() {
      showError("");

      const { data: authData, error: authError } =
        await db.auth.getUser();

      if (authError) throw authError;

      const user = authData?.user;

      if (!user) {
        throw new Error(
          "Сессия не найдена. Войдите в аккаунт повторно."
        );
      }

      if (!alive()) return;

      state.userId = user.id;

      const { data: membership, error: memberError } =
        await db
          .from("restaurant_members")
          .select("role,is_active")
          .eq("user_id", user.id)
          .maybeSingle();

      if (memberError) throw memberError;

      if (
        !membership ||
        membership.role !== "admin" ||
        membership.is_active !== true
      ) {
        throw new Error(
          "Аккаунт не имеет активной роли администратора."
        );
      }

      const { data: profile, error: profileError } =
        await db
          .from("profiles")
          .select("id,full_name")
          .eq("id", user.id)
          .maybeSingle();

      if (profileError) throw profileError;

      if (!profile) {
        throw new Error(
          "Профиль администратора не найден."
        );
      }

      if (!alive()) return;

      const fullName = profile.full_name || "";

      state.originalName = fullName;
      nameInput.value = fullName;
      emailInput.value = user.email || "";

      updateAccountHeader(fullName, user.email);

      updateSaveButton();
    }

    // ========================================
    // SAVE FULL NAME
    // ========================================

    async function saveName(event) {
      event.preventDefault();

      if (!alive() || state.busy || !state.userId) {
        return;
      }

      const message = $("settingsProfileMessage");
      showMessage(message);

      const fullName = nameInput.value.trim();

      if (!fullName || fullName.length > 150) {
        showMessage(
          message,
          "ФИО должно содержать от 1 до 150 символов.",
          "error"
        );
        return;
      }

      if (fullName === state.originalName) {
        showMessage(
          message,
          "Нет изменений."
        );
        return;
      }

      state.busy = true;
      updateSaveButton();

      try {
        const { data, error } = await db
          .from("profiles")
          .update({
            full_name: fullName
          })
          .eq("id", state.userId)
          .select("id,full_name")
          .single();

        if (error) throw error;

        if (!data) {
          throw new Error(
            "Не удалось сохранить профиль."
          );
        }

        if (!alive()) return;

        state.originalName = data.full_name;
        nameInput.value = data.full_name;

        updateAccountHeader(
          data.full_name,
          emailInput.value
        );

        showMessage(
          message,
          "ФИО успешно обновлено."
        );

        ui.toast("Профиль обновлён.");

      } catch (error) {
        if (!alive()) return;

        console.error("Save admin profile:", error);

        showMessage(
          message,
          errorText(error),
          "error"
        );

      } finally {
        state.busy = false;

        if (alive()) {
          updateSaveButton();
        }
      }
    }

    // ========================================
    // CHANGE OWN PASSWORD
    // ========================================

    async function changePassword(event) {
      event.preventDefault();

      if (!alive() || state.busy || !state.userId) {
        return;
      }

      const message = $("settingsPasswordMessage");
      showMessage(message);

      const password = newPassword.value;
      const confirmation = confirmPassword.value;

      if (password.length < 10) {
        showMessage(
          message,
          "Пароль должен содержать минимум 10 символов.",
          "error"
        );
        return;
      }

      if (password !== confirmation) {
        showMessage(
          message,
          "Пароли не совпадают.",
          "error"
        );
        return;
      }

      state.busy = true;
      savePassword.disabled = true;
      savePassword.textContent = "Сохранение...";

      try {
        const { error } = await db.auth.updateUser({
          password
        });

        if (error) throw error;

        if (!alive()) return;

        newPassword.value = "";
        confirmPassword.value = "";

        showMessage(
          message,
          "Пароль успешно изменён."
        );

        ui.toast("Пароль обновлён.");

      } catch (error) {
        if (!alive()) return;

        console.error(
          "Admin password update failed:",
          error?.code || error?.status || "unknown"
        );

        showMessage(
          message,
          errorText(error),
          "error"
        );

      } finally {
        // Do not retain password values after
        // either a successful or failed request.
        newPassword.value = "";
        confirmPassword.value = "";

        state.busy = false;

        if (alive()) {
          savePassword.disabled = false;
          savePassword.textContent = "Изменить пароль";
        }
      }
    }

    // ========================================
    // VERSION INFO
    // ========================================

    function loadSystemInfo() {
      // This may be replaced with the project's
      // central version variable later.
      const version =
        typeof window.IZAKAZ_VERSION === "string"
          ? window.IZAKAZ_VERSION
          : "v0.3.0";

      $("settingsVersion").textContent = version;
    }

    // ========================================
    // EVENTS
    // ========================================

    const options = {
      signal: state.events.signal
    };

    tabs.profile.addEventListener(
      "click",
      () => activateTab("profile"),
      options
    );

    tabs.security.addEventListener(
      "click",
      () => activateTab("security"),
      options
    );

    tabs.about.addEventListener(
      "click",
      () => activateTab("about"),
      options
    );

    nameInput.addEventListener(
      "input",
      () => {
        showMessage($("settingsProfileMessage"));
        updateSaveButton();
      },
      options
    );

    $("settingsProfileForm").addEventListener(
      "submit",
      saveName,
      options
    );

    $("settingsPasswordForm").addEventListener(
      "submit",
      changePassword,
      options
    );

    // ========================================
    // INITIALIZATION
    // ========================================

    activateTab("profile");
    loadSystemInfo();

    nameInput.disabled = true;

    try {
      await loadProfile();

      if (!alive()) return;

      nameInput.disabled = false;
      updateSaveButton();

    } catch (error) {
      if (!alive()) return;

      console.error("Settings initialization:", error);

      showError(
        "Ошибка загрузки настроек: " +
        errorText(error)
      );
    }
  }

  function cleanup() {
    if (!current) return;

    current.active = false;
    current.events.abort();
    current = null;
  }

  window.AdminPageLoader.register("settings", {
    init,
    cleanup
  });
})();
