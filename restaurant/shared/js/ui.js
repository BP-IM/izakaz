
/* ==========================================================
   IZAKAZ v0.3.0 — RESTAURANT SHARED UI
   Toast / Modal / Confirm / Button / Status / Loading
   ========================================================== */

(function () {
  "use strict";

  let toastTimer = null;
  let activeModal = null;

  const STATUS_TYPES = [
    "active", "inactive", "success",
    "warning", "danger", "info", "neutral"
  ];

  const BUTTON_TYPES = [
    "primary", "secondary", "outline", "danger"
  ];

  function createElement(tag, className = "", text = null) {
    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== null) node.textContent = String(text);

    return node;
  }

  // ========================================================
  // TOAST — bottom right, shared across all restaurant pages
  // Compatible with AdminUI.toast(message, duration)
  // ========================================================

  function getToastElement() {
    let node = document.getElementById("restaurantToast");

    if (!node) {
      node = createElement("div", "toast");
      node.id = "restaurantToast";
      node.hidden = true;
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      document.body.append(node);
    }

    return node;
  }

  function toast(message, typeOrDuration = 3500, duration = 3500) {
    const node = getToastElement();

    // Supports both:
    // toast("Saved")
    // toast("Saved", 4000)
    // toast("Saved", "success")
    // toast("Error", "error", 5000)
    let type = "info";
    let timeout = 3500;

    if (typeof typeOrDuration === "number") {
      timeout = typeOrDuration;
    } else {
      type = typeOrDuration;
      timeout = duration;
    }

    const variants = [
      "success", "error", "warning", "info"
    ];

    if (!variants.includes(type)) {
      type = "info";
    }

    clearTimeout(toastTimer);

    node.className = "toast restaurant-toast";
    node.dataset.type = type;
    node.textContent = String(message ?? "");
    node.hidden = false;

    node.setAttribute(
      "role",
      type === "error" ? "alert" : "status"
    );

    node.setAttribute(
      "aria-live",
      type === "error" ? "assertive" : "polite"
    );

    if (timeout > 0) {
      toastTimer = setTimeout(() => {
        node.hidden = true;
        toastTimer = null;
      }, timeout);
    }

    return node;
  }

  function hideToast() {
    clearTimeout(toastTimer);
    toastTimer = null;

    const node = document.getElementById("restaurantToast");
    if (node) node.hidden = true;
  }

  // ========================================================
  // STATUS
  // ========================================================

  function status(label, type = "neutral") {
    const variant = STATUS_TYPES.includes(type)
      ? type
      : "neutral";

    return createElement(
      "span",
      "ui-status " + variant,
      label
    );
  }

  // ========================================================
  // BUTTON
  // ========================================================

  function button(label, variant = "secondary", onClick = null) {
    const kind = BUTTON_TYPES.includes(variant)
      ? variant
      : "secondary";

    const node = createElement(
      "button",
      "btn btn-" + kind,
      label
    );

    node.type = "button";

    if (typeof onClick === "function") {
      node.addEventListener("click", onClick);
    }

    return node;
  }

  // ========================================================
  // BUTTON LOADING STATE
  // ========================================================

  function showLoading(node, loading = true, text = "Загрузка...") {
    if (!(node instanceof HTMLElement)) return;

    if (loading) {
      if (node.dataset.uiLoading === "true") return;

      node.dataset.uiLoading = "true";
      node.dataset.uiOriginalText = node.textContent;
      node.dataset.uiOriginalDisabled =
        String(node.disabled === true);

      node.disabled = true;
      node.textContent = text;
      node.setAttribute("aria-busy", "true");
    } else {
      if (node.dataset.uiLoading !== "true") return;

      node.textContent = node.dataset.uiOriginalText || "";
      node.disabled =
        node.dataset.uiOriginalDisabled === "true";

      node.removeAttribute("aria-busy");

      delete node.dataset.uiLoading;
      delete node.dataset.uiOriginalText;
      delete node.dataset.uiOriginalDisabled;
    }
  }

  // ========================================================
  // MODAL
  // ========================================================

  function closeModal(force = false) {
    if (!activeModal) return false;

    const current = activeModal;

    if (!force && !current.canClose()) {
      return false;
    }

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

    return true;
  }

  function openModal({
    title = "",
    subtitle = "",
    content,
    wide = false,
    onClose = null,
    canClose = () => true
  } = {}) {
    closeModal(true);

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
    dialog.tabIndex = -1;

    const header = createElement(
      "div",
      "ui-modal-header"
    );

    const heading = createElement("div");
    const titleNode = createElement("h2", "", title);
    const subtitleNode = createElement("p", "", subtitle);

    const modalId =
      "restaurant-modal-" + crypto.randomUUID();

    titleNode.id = modalId;
    dialog.setAttribute("aria-labelledby", modalId);

    heading.append(titleNode, subtitleNode);

    const closeButton = createElement(
      "button",
      "ui-modal-close",
      "×"
    );

    closeButton.type = "button";
    closeButton.setAttribute(
      "aria-label",
      "Закрыть окно"
    );

    header.append(heading, closeButton);
    dialog.append(header, content);
    overlay.append(dialog);

    const instance = {
      overlay,
      previousFocus,
      onClose,
      canClose,
      onKeydown: null
    };

    const attemptClose = () => {
      if (activeModal === instance) {
        closeModal();
      }
    };

    closeButton.addEventListener(
      "click",
      attemptClose
    );

    overlay.addEventListener("click", event => {
      if (event.target === overlay) {
        attemptClose();
      }
    });

    instance.onKeydown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        attemptClose();
        return;
      }

      if (event.key !== "Tab") return;

      const controls = [
        ...dialog.querySelectorAll(
          'button:not(:disabled), ' +
          'input:not(:disabled), ' +
          'select:not(:disabled), ' +
          'textarea:not(:disabled), ' +
          'a[href]'
        )
      ].filter(node =>
        node.getClientRects().length > 0
      );

      if (!controls.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = controls[0];
      const last = controls[controls.length - 1];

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
    };

    document.addEventListener(
      "keydown",
      instance.onKeydown
    );

    activeModal = instance;
    document.body.append(overlay);

    const firstInput = dialog.querySelector(
      "input:not(:disabled), " +
      "select:not(:disabled), " +
      "textarea:not(:disabled)"
    );

    (firstInput || closeButton).focus();

    return {
      element: dialog,
      close: () => {
        if (activeModal === instance) {
          return closeModal();
        }
        return false;
      }
    };
  }

  // ========================================================
  // CONFIRM
  // ========================================================

  function confirm({
    title = "Подтверждение",
    message = "Вы уверены?",
    confirmText = "Подтвердить",
    cancelText = "Отмена",
    danger = false
  } = {}) {
    return new Promise(resolve => {
      let settled = false;

      const settle = value => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const content = createElement("div");
      const body = createElement(
        "div",
        "ui-modal-body"
      );

      const footer = createElement(
        "div",
        "ui-modal-footer"
      );

      body.append(
        createElement(
          "p",
          "ui-modal-message",
          message
        )
      );

      const cancel = button(
        cancelText,
        "secondary"
      );

      const accept = button(
        confirmText,
        danger ? "danger" : "primary"
      );

      footer.append(cancel, accept);
      content.append(body, footer);

      const modal = openModal({
        title,
        content,
        onClose: () => settle(false)
      });

      cancel.addEventListener("click", () => {
        modal.close();
        settle(false);
      });

      accept.addEventListener("click", () => {
        settle(true);
        modal.close();
      });
    });
  }

  // ========================================================
  // PUBLIC API
  // ========================================================

  window.RestaurantUI = Object.freeze({
    toast,
    hideToast,
    status,
    button,
    createElement,
    showLoading,
    openModal,
    closeModal,
    confirm
  });
})();
