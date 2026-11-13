
/* ==========================================================
   IZAKAZ v0.3.0
   Restaurant Settings — Profile
   Version: 8.4.6

   Features:
   - View account information
   - Edit full name
   - Change password (minimum 6 characters)
   - Sign out
   - Shared RestaurantUI
   ========================================================== */

function createElement(tag, className = "", text = null) {
  const element = document.createElement(tag);

  if (className) element.className = className;

  if (text !== null) {
    element.textContent = String(text);
  }

  return element;
}

function makeField(labelText, input) {
  const field = createElement("label", "ui-field");

  field.append(
    createElement("span", "", labelText),
    input
  );

  return field;
}

function makeReadonlyField(labelText, value) {
  const field = createElement(
    "div",
    "rs-profile-readonly-field"
  );

  const label = createElement(
    "span",
    "ui-label",
    labelText
  );

  const display = createElement(
    "div",
    "rs-profile-readonly-value",
    value || "—"
  );

  field.append(label, display);

  return field;
}

function makeSection(title, description = "") {
  const section = createElement(
    "section",
    "rs-profile-section"
  );

  const header = createElement(
    "div",
    "rs-profile-section-header"
  );

  header.append(
    createElement("h3", "", title)
  );

  if (description) {
    header.append(
      createElement("p", "", description)
    );
  }

  section.append(header);

  return section;
}

export function mountSettingsProfile(ctx) {
  const {
    container,
    access,
    db,
    signal
  } = ctx;

  if (!container || !access || !db?.auth) {
    throw new Error(
      "Profile: отсутствует контекст авторизации"
    );
  }

  const ui = window.RestaurantUI;

  if (!ui) {
    throw new Error(
      "Profile: RestaurantUI не загружен"
    );
  }

  let disposed = false;
  let savingName = false;
  let savingPassword = false;
  let signingOut = false;

  let storedName = String(
    access.fullName || ""
  ).trim();

  let currentEmail = "";
  let currentUserId = null;

  const root = createElement(
    "div",
    "rs-profile"
  );

  // ========================================================
  // PROFILE HEADER
  // ========================================================

  const header = createElement(
    "div",
    "rs-profile-header"
  );

  const avatar = createElement(
    "div",
    "rs-profile-avatar",
    (storedName || "С").charAt(0).toUpperCase()
  );

  const identity = createElement(
    "div",
    "rs-profile-identity"
  );

  const displayName = createElement(
    "h3",
    "",
    storedName || "Сотрудник"
  );

  const displayEmail = createElement(
    "p",
    "",
    "Загрузка..."
  );

  identity.append(
    displayName,
    displayEmail
  );

  const status = ui.status(
    "Активен",
    "success"
  );

  header.append(
    avatar,
    identity,
    status
  );

  // ========================================================
  // PERSONAL INFORMATION
  // ========================================================

  const personal = makeSection(
    "Личные данные",
    "Информация о вашей учётной записи"
  );

  const nameInput = createElement(
    "input",
    "ui-input"
  );

  nameInput.type = "text";
  nameInput.maxLength = 150;
  nameInput.autocomplete = "name";
  nameInput.value = storedName;
  nameInput.placeholder = "Введите ФИО";

  const nameField = makeField(
    "ФИО",
    nameInput
  );

  const emailDisplay = makeReadonlyField(
    "Email",
    "Загрузка..."
  );

  const restaurantName =
    access.restaurant?.name || "—";

  const restaurantDisplay = makeReadonlyField(
    "Ресторан",
    restaurantName
  );

  const roleDisplay = makeReadonlyField(
    "Роль",
    "Сотрудник ресторана"
  );

  const readonlyGrid = createElement(
    "div",
    "rs-profile-grid"
  );

  readonlyGrid.append(
    emailDisplay,
    restaurantDisplay,
    roleDisplay
  );

  const saveNameButton = ui.button(
    "Сохранить изменения",
    "primary"
  );

  const nameActions = createElement(
    "div",
    "rs-profile-actions"
  );

  nameActions.append(saveNameButton);

  personal.append(
    nameField,
    readonlyGrid,
    nameActions
  );

  // ========================================================
  // SECURITY
  // ========================================================

  const security = makeSection(
    "Безопасность",
    "Изменение пароля учётной записи"
  );

  const passwordInput = createElement(
    "input",
    "ui-input"
  );

  passwordInput.type = "password";
  passwordInput.minLength = 6;
  passwordInput.autocomplete = "new-password";
  passwordInput.placeholder = "Введите новый пароль";

  const passwordField = createElement(
    "div",
    "rs-profile-password-field"
  );

  const passwordLabel = createElement(
    "label",
    "ui-label",
    "Новый пароль"
  );

  const passwordRow = createElement(
    "div",
    "rs-profile-password-row"
  );

  const togglePassword = ui.button(
    "Показать",
    "outline"
  );

  togglePassword.classList.add("btn-sm");

  togglePassword.setAttribute(
    "aria-label",
    "Показать или скрыть пароль"
  );

  passwordRow.append(
    passwordInput,
    togglePassword
  );

  passwordField.append(
    passwordLabel,
    passwordRow,
    createElement(
      "p",
      "rs-profile-hint",
      "Минимум 6 символов"
    )
  );

  const savePasswordButton = ui.button(
    "Изменить пароль",
    "primary"
  );

  const passwordActions = createElement(
    "div",
    "rs-profile-actions"
  );

  passwordActions.append(savePasswordButton);

  security.append(
    passwordField,
    passwordActions
  );

  // ========================================================
  // LOGOUT
  // ========================================================

  const logout = makeSection(
    "Выход из аккаунта",
    "Завершить текущую сессию"
  );

  const logoutButton = ui.button(
    "Выйти из аккаунта",
    "danger"
  );

  const logoutActions = createElement(
    "div",
    "rs-profile-actions rs-profile-logout-actions"
  );

  logoutActions.append(logoutButton);
  logout.append(logoutActions);

  // ========================================================
  // RENDER
  // ========================================================

  root.append(
    header,
    personal,
    security,
    logout
  );

  container.replaceChildren(root);

  function alive() {
    return !disposed &&
      !signal?.aborted &&
      container.isConnected;
  }

  function updateNameActions() {
    const nextName = nameInput.value.trim();

    saveNameButton.disabled =
      savingName ||
      !nextName ||
      nextName.length > 150 ||
      nextName === storedName;
  }

  function updatePasswordActions() {
    savePasswordButton.disabled =
      savingPassword ||
      passwordInput.value.length < 6;
  }

  // ========================================================
  // LOAD AUTH USER
  // ========================================================

  async function loadProfile() {
    try {
      const { data, error } =
        await db.auth.getUser();

      if (error) throw error;

      if (!alive()) return;

      const user = data?.user;

      if (!user) {
        throw new Error(
          "Не удалось определить пользователя"
        );
      }

      currentUserId = user.id;
      currentEmail = user.email || "";

      displayEmail.textContent =
        currentEmail || "Email не указан";

      emailDisplay.querySelector(
        ".rs-profile-readonly-value"
      ).textContent = currentEmail || "—";

      const { data: profile, error: profileError } =
        await db
          .from("profiles")
          .select("full_name")
          .eq("id", currentUserId)
          .single();

      if (profileError) {
        throw profileError;
      }

      if (!alive()) return;

      storedName = String(
        profile.full_name || ""
      ).trim();

      nameInput.value = storedName;
      displayName.textContent =
        storedName || "Сотрудник";

      avatar.textContent =
        (storedName || "С")
          .charAt(0)
          .toUpperCase();

      updateNameActions();

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Profile load:",
        error
      );

      displayEmail.textContent =
        currentEmail || "Не удалось загрузить профиль";

      ui.toast(
        "Ошибка загрузки профиля",
        "error"
      );
    }
  }

  // ========================================================
  // UPDATE FULL NAME
  // ========================================================

  async function saveName() {
    if (!alive() || savingName) return;

    const nextName = nameInput.value.trim();

    if (!nextName || nextName.length > 150) {
      ui.toast(
        "Введите корректное ФИО",
        "error"
      );
      return;
    }

    if (nextName === storedName) return;

    if (!currentUserId) {
      ui.toast(
        "Профиль ещё не загружен",
        "error"
      );
      return;
    }

    savingName = true;

    ui.showLoading(
      saveNameButton,
      true,
      "Сохранение..."
    );

    try {
      const { data, error } = await db
        .from("profiles")
        .update({
          full_name: nextName
        })
        .eq("id", currentUserId)
        .select("full_name")
        .single();

      if (error) throw error;

      if (!alive()) return;

      storedName = String(
        data.full_name || nextName
      ).trim();

      nameInput.value = storedName;
      displayName.textContent = storedName;

      avatar.textContent =
        storedName.charAt(0).toUpperCase();

      // Keep currently opened Settings header updated.
      const settingsName = ctx.pageContainer
        ?.querySelector("#rsFullName");

      if (settingsName) {
        settingsName.textContent = storedName;
      }

      if (ctx.access) {
        ctx.access.fullName = storedName;
      }

      ui.toast(
        "ФИО успешно обновлено",
        "success"
      );

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Profile save name:",
        error
      );

      ui.toast(
        "Не удалось сохранить ФИО: " +
        error.message,
        "error"
      );

    } finally {
      savingName = false;

      ui.showLoading(
        saveNameButton,
        false
      );

      updateNameActions();
    }
  }

  // ========================================================
  // CHANGE PASSWORD
  // ========================================================

  async function savePassword() {
    if (!alive() || savingPassword) return;

    const password = passwordInput.value;

    if (password.length < 6) {
      ui.toast(
        "Пароль должен содержать минимум 6 символов",
        "error"
      );
      return;
    }

    savingPassword = true;

    ui.showLoading(
      savePasswordButton,
      true,
      "Обновление..."
    );

    try {
      const { error } =
        await db.auth.updateUser({
          password
        });

      if (error) throw error;

      if (!alive()) return;

      passwordInput.value = "";
      passwordInput.type = "password";
      togglePassword.textContent = "Показать";

      ui.toast(
        "Пароль успешно изменён",
        "success"
      );

    } catch (error) {
      if (!alive()) return;

      console.error(
        "Profile password:",
        error
      );

      ui.toast(
        "Ошибка изменения пароля: " +
        error.message,
        "error"
      );

    } finally {
      savingPassword = false;

      ui.showLoading(
        savePasswordButton,
        false
      );

      updatePasswordActions();
    }
  }

  // ========================================================
  // SIGN OUT
  // ========================================================

  async function signOut() {
    if (!alive() || signingOut) return;

    const confirmed = await ui.confirm({
      title: "Выход из аккаунта",
      message:
        "Вы действительно хотите завершить текущую сессию?",
      confirmText: "Выйти",
      cancelText: "Отмена",
      danger: true
    });

    if (!confirmed || !alive()) return;

    signingOut = true;

    ui.showLoading(
      logoutButton,
      true,
      "Выход..."
    );

    try {
      const { error } = await db.auth.signOut({
        scope: "local"
      });

      if (error) throw error;

      // Auth Service / auth listener may redirect first.
      // This fallback ensures logout also works directly.
      if (alive()) {
        window.location.replace(
          new URL("../index.html", window.location.href).href
        );
      }

    } catch (error) {
      signingOut = false;

      console.error(
        "Profile logout:",
        error
      );

      ui.toast(
        "Не удалось выйти: " +
        error.message,
        "error"
      );

      ui.showLoading(
        logoutButton,
        false
      );
    }
  }

  // ========================================================
  // EVENTS
  // ========================================================

  nameInput.addEventListener(
    "input",
    updateNameActions
  );

  passwordInput.addEventListener(
    "input",
    updatePasswordActions
  );

  togglePassword.addEventListener(
    "click",
    () => {
      const visible =
        passwordInput.type === "text";

      passwordInput.type =
        visible ? "password" : "text";

      togglePassword.textContent =
        visible ? "Показать" : "Скрыть";
    }
  );

  saveNameButton.addEventListener(
    "click",
    saveName
  );

  savePasswordButton.addEventListener(
    "click",
    savePassword
  );

  logoutButton.addEventListener(
    "click",
    signOut
  );

  updateNameActions();
  updatePasswordActions();

  const ready = loadProfile();

  const cleanup = () => {
    disposed = true;

    // Do not clear UI here; Settings page loader
    // manages the panel lifecycle.
  };

  if (signal) {
    signal.addEventListener(
      "abort",
      cleanup,
      { once: true }
    );
  }

  return {
    ready,
    cleanup,

    hasUnsavedChanges() {
      return nameInput.value.trim() !== storedName;
    }
  };
}
