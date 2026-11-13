
/*
 * IZAKAZ v0.3.0
 * Orders — Save Status Component
 *
 * Displays local and server saving status.
 *
 * No Supabase calls.
 * No database writes.
 */

(function () {
  "use strict";

  const STATUSES = Object.freeze({
    idle: {
      text: "Остатки ещё не сохранены",
      icon: "○",
      className: "ro-save--idle"
    },

    saving_local: {
      text: "Сохранение на устройстве…",
      icon: "◌",
      className: "ro-save--saving"
    },

    pending: {
      text: "Сохранено на устройстве · Ожидает синхронизации",
      icon: "◷",
      className: "ro-save--pending"
    },

    syncing: {
      text: "Синхронизация с сервером…",
      icon: "↻",
      className: "ro-save--saving"
    },

    synced: {
      text: "Сохранено в Supabase",
      icon: "✓",
      className: "ro-save--synced"
    },

    offline: {
      text: "Нет соединения · Сохранено на устройстве",
      icon: "◷",
      className: "ro-save--pending"
    },

    conflict: {
      text: "Конфликт: остатки изменены на другом устройстве",
      icon: "!",
      className: "ro-save--error"
    },

    error: {
      text: "Ошибка сохранения или синхронизации",
      icon: "!",
      className: "ro-save--error"
    }
  });

  function getElement(ctx) {
    return ctx.container?.querySelector(
      "#roSaveStatus"
    ) || null;
  }

  function mount(ctx) {
    if (!ctx?.container) {
      throw new Error(
        "SaveStatus: отсутствует контейнер"
      );
    }

    const existing = getElement(ctx);

    if (existing) {
      return existing;
    }

    const toolbar = ctx.container.querySelector(
      ".ro-count-toolbar"
    );

    if (!toolbar) {
      throw new Error(
        "SaveStatus: ro-count-toolbar не найден"
      );
    }

    const node = document.createElement("div");

    node.id = "roSaveStatus";
    node.className =
      "ro-save-status ro-save--idle";

    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");

    const icon = document.createElement("span");
    icon.className = "ro-save-icon";
    icon.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "ro-save-label";

    node.append(icon, label);

    toolbar.insertAdjacentElement(
      "afterend",
      node
    );

    setStatus(ctx, "idle");

    return node;
  }

  function setStatus(ctx, status, message) {
    const node = getElement(ctx);

    if (!node) return;

    const config = STATUSES[status];

    if (!config) {
      throw new Error(
        "SaveStatus: неизвестный статус " +
        status
      );
    }

    node.className =
      "ro-save-status " + config.className;

    node.dataset.status = status;

    const icon = node.querySelector(
      ".ro-save-icon"
    );

    const label = node.querySelector(
      ".ro-save-label"
    );

    if (icon) {
      icon.textContent = config.icon;
    }

    if (label) {
      label.textContent =
        message || config.text;
    }
  }

  function unmount(ctx) {
    getElement(ctx)?.remove();
  }

  window.IZAKAZOrdersSaveStatus =
    Object.freeze({
      mount,
      setStatus,
      unmount
    });
})();
