
// IZAKAZ v0.3.0 — Login Controller

document.addEventListener("DOMContentLoaded", async () => {
  "use strict";

  const auth = window.izakazAuth;

  const form = document.getElementById("loginForm");
  const email = document.getElementById("email");
  const password = document.getElementById("password");

  const loginButton = document.getElementById("loginButton");
  const message = document.getElementById("loginMessage");
  const togglePassword = document.getElementById("togglePassword");

  function showError(text) {
    message.textContent = text;
    message.hidden = false;
  }

  function clearError() {
    message.textContent = "";
    message.hidden = true;
  }

  function setLoading(loading, label = "Вход...") {
    loginButton.disabled = loading;
    loginButton.textContent = loading
      ? label
      : "Войти в систему";
  }

  togglePassword.addEventListener("click", () => {
    const isHidden = password.type === "password";

    password.type = isHidden ? "text" : "password";

    togglePassword.textContent = isHidden
      ? "Скрыть"
      : "Показать";

    togglePassword.setAttribute(
      "aria-pressed",
      String(isHidden)
    );
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();

    const emailValue = email.value.trim();
    const passwordValue = password.value;

    if (!emailValue || !passwordValue) {
      showError("Заполните email и пароль.");
      return;
    }

    setLoading(true);

    try {
      const access = await auth.login(
        emailValue,
        passwordValue
      );

      setLoading(true, "Перенаправление...");
      auth.redirectByRole(access);

    } catch (error) {
      showError(
        error.message || "Не удалось войти в систему."
      );

      setLoading(false);
    }
  });

  // Егер сессия бұрыннан бар болса,
  // қайта Login сұрамаймыз.
  try {
    const access = await auth.getAccess();

    if (access) {
      auth.redirectByRole(access);
    }
  } catch (error) {
    console.error("Session check:", error);
  }
});
