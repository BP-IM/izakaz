
// ==========================================
// IZAKAZ v0.3.0 — SHARED UI SERVICE
// ==========================================

(function () {
  "use strict";

  let toastTimer = null;
  let activeModal = null;

  function createElement(
    tag,
    className = "",
    text = null
  ) {
    const el = document.createElement(tag);

    if (className) {
      el.className = className;
    }

    if (text !== null) {
      el.textContent = String(text);
    }

    return el;
  }

  // ========================================
  // TOAST
  // ========================================

  function toast(message, duration = 3500) {
    const el = document.getElementById("toast");

    if (!el) return;

    el.textContent = String(message);
    el.hidden = false;

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, duration);
  }

  // ========================================
  // STATUS
  // ========================================

  function status(label, type = "neutral") {
    const allowed = [
      "active",
      "inactive",
      "success",
      "warning",
      "danger",
      "info",
      "neutral"
    ];

    const variant = allowed.includes(type)
      ? type
      : "neutral";

    return createElement(
      "span",
      `ui-status ${variant}`,
      label
    );
  }

  // ========================================
  // BUTTON
  // ========================================

  function button(
    label,
    variant = "secondary",
    onClick = null
  ) {
    const allowed = [
      "primary",
      "secondary",
      "outline",
      "danger"
    ];

    const type = allowed.includes(variant)
      ? variant
      : "secondary";

    const btn = createElement(
      "button",
      `btn btn-${type}`,
      label
    );

    btn.type = "button";

    if (typeof onClick === "function") {
      btn.addEventListener("click", onClick);
    }

    return btn;
  }

  // ========================================
  // MODAL
  // ========================================

  function closeModal() {
    if (!activeModal) return;

    const current = activeModal;
    activeModal = null;

    document.removeEventListener(
      "keydown",
      current.onKeydown
    );

    current.overlay.remove();

    if (
      current.previousFocus &&
      current.previousFocus.isConnected
    ) {
      current.previousFocus.focus();
    }

    if (typeof current.onClose === "function") {
      current.onClose();
    }
  }

  function openModal({
    title = "",
    subtitle = "",
    content,
    wide = false,
    onClose = null,
    canClose = () => true
  } = {}) {
    closeModal();

    if (!(content instanceof Node)) {
      throw new Error(
        "Modal content должен быть DOM-элементом."
      );
    }

    const previousFocus = document.activeElement;

    const overlay = createElement(
      "div",
      "ui-modal-overlay"
    );

    const dialog = createElement(
      "section",
      "ui-modal" + (wide ? " ui-modal-wide" : "")
    );

    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");

    const header = createElement(
      "div",
      "ui-modal-header"
    );

    const heading = document.createElement("div");

    const titleEl = createElement("h2", "", title);
    const subtitleEl = createElement("p", "", subtitle);

    titleEl.id = "izakaz-active-modal-title";

    dialog.setAttribute(
      "aria-labelledby",
      titleEl.id
    );

    heading.append(titleEl, subtitleEl);

    const closeBtn = createElement(
      "button",
      "ui-modal-close",
      "×"
    );

    closeBtn.type = "button";
    closeBtn.setAttribute(
      "aria-label",
      "Закрыть окно"
    );

    const attemptClose = () => {
      if (canClose()) closeModal();
    };

    closeBtn.addEventListener(
      "click",
      attemptClose
    );

    header.append(heading, closeBtn);

    dialog.append(header, content);
    overlay.appendChild(dialog);

    overlay.addEventListener("click", event => {
      if (event.target === overlay) {
        attemptClose();
      }
    });

    const onKeydown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        attemptClose();
      }

      if (event.key === "Tab") {
        const focusables = [
          ...dialog.querySelectorAll(
            'button:not(:disabled), ' +
            'input:not(:disabled), ' +
            'select:not(:disabled), ' +
            'textarea:not(:disabled), ' +
            'a[href]'
          )
        ].filter(el => el.getClientRects().length);

        if (!focusables.length) {
          event.preventDefault();
          dialog.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (
          event.shiftKey &&
          document.activeElement === first
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          document.activeElement === last
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener(
      "keydown",
      onKeydown
    );

    const instance = {
      overlay,
      onKeydown,
      previousFocus,
      onClose
    };

    activeModal = instance;
    document.body.appendChild(overlay);

    const firstInput = dialog.querySelector(
      "input:not(:disabled), " +
      "select:not(:disabled), " +
      "textarea:not(:disabled)"
    );

    (firstInput || closeBtn).focus();

    return {
      element: dialog,

      close() {
        if (activeModal === instance) {
          closeModal();
        }
      }
    };
  }

  // ========================================
  // CONFIRM MODAL
  // ========================================

  function confirm({
    title = "Подтверждение",
    message = "Вы уверены?",
    confirmText = "Подтвердить",
    cancelText = "Отмена",
    danger = false
  } = {}) {
    return new Promise(resolve => {
      let resolved = false;

      const settle = value => {
        if (resolved) return;
        resolved = true;
        resolve(value);
      };

      const content = createElement("div");

      const body = createElement(
        "div",
        "ui-modal-body"
      );

      body.appendChild(
        createElement(
          "p",
          "ui-modal-message",
          message
        )
      );

      const footer = createElement(
        "div",
        "ui-modal-footer"
      );

      const cancelBtn = button(
        cancelText,
        "secondary"
      );

      const confirmBtn = button(
        confirmText,
        danger ? "danger" : "primary"
      );

      footer.append(cancelBtn, confirmBtn);
      content.append(body, footer);

      const modal = openModal({
        title,
        content,
        onClose: () => settle(false)
      });

      cancelBtn.addEventListener("click", () => {
        modal.close();
        settle(false);
      });

      confirmBtn.addEventListener("click", () => {
        settle(true);
        modal.close();
      });
    });
  }

  // ========================================
  // PUBLIC API
  // ========================================

  window.AdminUI = Object.freeze({
    toast,
    status,
    button,
    createElement,
    openModal,
    closeModal,
    confirm,

    // Бұрынғы кодтармен үйлесімділік
    showConfirm(message) {
      return window.confirm(message);
    }
  });
})();
