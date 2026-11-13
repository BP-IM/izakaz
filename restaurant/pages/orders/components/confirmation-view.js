/* IZAKAZ v0.3.0 — confirmation summary and modal. No DB writes. */
(function () {
  "use strict";
  function el(tag, text, className = "") {
    const node = document.createElement(tag);
    node.textContent = text || "";
    if (className) node.className = className;
    return node;
  }
  function button(text, className, handler) {
    const node = el("button", text, className);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }
  function renderSummary({ calculation, summary, onConfirm, confirmedOrder }) {
    const root = el("section", "", "ro-confirm-summary");
    root.style.cssText = "border:1px solid var(--ui-border,#d9dee6);border-radius:14px;padding:20px;display:grid;gap:16px";
    root.append(el("h3", confirmedOrder ? "Заказ подтверждён" : "ИТОГО ПО ЗАКАЗУ"));
    const grid = el("div");
    grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px";
    const cells = [
      ["Всего товаров", summary.total],
      ["Позиций к заказу", summary.positions],
      ["Всего CASE", summary.packages],
      ["Изменено вручную", summary.changes]
    ];
    cells.forEach(([label,value]) => {
      const cell = el("div");
      cell.style.cssText = "padding:12px;border-radius:10px;background:var(--ui-surface-muted,#f0f1f4)";
      cell.append(el("div",label),el("strong",String(value)));
      grid.append(cell);
    });
    root.append(grid);
    if (confirmedOrder) {
      root.append(el("p", "Заказ № " + confirmedOrder.id + ". Редактирование доступно только в разделе «Поставки»."));
      return root;
    }
    root.append(el("p", "После подтверждения изменить количество можно будет в разделе «Поставки»."));
    const confirmButton = button("Подтвердить заказ", "ui-btn ui-btn-primary", onConfirm);
    root.append(confirmButton);
    return root;
  }


 function renderConfirmedDetails({
    details,
    onOpenDeliveries
  }) {
    const { order, items, summary } = details;

    const root = el(
      "section",
      "",
      "ro-confirmed-details"
    );

    root.style.cssText =
      "display:grid;gap:16px";

    // ==========================================
    // HEADER
    // ==========================================

    const header = el("div");

    header.style.cssText =
      "background:#fff;" +
      "border:1px solid #e1e5ea;" +
      "border-radius:14px;" +
      "padding:20px;" +
      "display:grid;" +
      "gap:16px";

    const titleRow = el("div");

    titleRow.style.cssText =
      "display:flex;" +
      "align-items:center;" +
      "justify-content:space-between;" +
      "gap:12px;" +
      "flex-wrap:wrap";

    const title = el(
      "h3",
      order.supplier + " — Подтверждённый заказ"
    );

    title.style.margin = "0";

    const badge = el(
      "span",
      "Подтверждён"
    );

    badge.style.cssText =
      "background:#e4f5e9;" +
      "color:#16713b;" +
      "border-radius:999px;" +
      "padding:6px 12px;" +
      "font-weight:700;" +
      "font-size:12px";

    titleRow.append(title, badge);

    const meta = el(
      "div",
      "Заказ: " + order.order_date +
      " · Поставка: " + order.delivery_date
    );

    meta.style.cssText =
      "color:#687385;font-size:13px";

    // ==========================================
    // SUMMARY
    // ==========================================

    const stats = el("div");

    stats.style.cssText =
      "display:grid;" +
      "grid-template-columns:" +
      "repeat(3,minmax(0,1fr));" +
      "gap:12px";

    const metrics = [
      ["Всего товаров", summary.total],
      ["Позиций к заказу", summary.positions],
      ["Всего CASE", summary.packages]
    ];

    metrics.forEach(([label, value]) => {
      const block = el("div");

      block.style.cssText =
        "background:#f0f1f4;" +
        "border-radius:10px;" +
        "padding:14px;" +
        "min-width:0";

      const caption = el("div", label);

      caption.style.cssText =
        "font-size:12px;" +
        "color:#687385;" +
        "margin-bottom:6px";

      const amount = el(
        "strong",
        String(value)
      );

      amount.style.cssText =
        "font-size:20px";

      block.append(caption, amount);
      stats.append(block);
    });

    // ==========================================
    // NOTICE
    // ==========================================

    const notice = el(
      "p",
      "Только просмотр. Для изменения количества " +
      "откройте заказ в разделе «Поставки»."
    );

    notice.style.cssText =
      "margin:0;" +
      "color:#687385;" +
      "font-size:13px";

    const actions = el("div");

    actions.style.cssText =
      "display:flex;" +
      "justify-content:flex-end";

    actions.append(
      button(
        "Открыть в поставках",
        "ui-btn ui-btn-primary",
        onOpenDeliveries
      )
    );

    header.append(
      titleRow,
      meta,
      stats,
      notice,
      actions
    );

    // ==========================================
    // PRODUCT LIST
    // ==========================================

    const table = el("div");

    table.style.cssText =
      "background:#fff;" +
      "border:1px solid #e1e5ea;" +
      "border-radius:14px;" +
      "overflow:hidden";

    const tableTitle = el(
      "h3",
      "Состав заказа · " +
      items.length +
      " товаров"
    );

    tableTitle.style.cssText =
      "font-size:16px;" +
      "margin:0;" +
      "padding:18px 20px;" +
      "border-bottom:1px solid #e1e5ea";

    table.append(tableTitle);

    for (const item of items) {
      const line = el("div");

      line.style.cssText =
        "display:flex;" +
        "align-items:center;" +
        "justify-content:space-between;" +
        "gap:12px;" +
        "padding:14px 20px;" +
        "border-bottom:1px solid #edf0f3";

      const identity = el("div");

      identity.style.cssText =
        "min-width:0";

      const name = el(
        "strong",
        item.product_name_snapshot || "Товар"
      );

      name.style.cssText =
        "display:block;" +
        "font-size:13px;" +
        "overflow-wrap:anywhere";

      const code = el(
        "small",
        item.iiko_code_snapshot || ""
      );

      code.style.cssText =
        "display:block;" +
        "margin-top:4px;" +
        "color:#7b8696";

      identity.append(name, code);

      const unit =
        item.order_unit === "sleeve"
          ? "SLEEVE"
          : item.order_unit === "unit"
            ? "UNIT"
            : "CASE";

      const amount = el(
        "strong",
        String(item.final_packages) +
        " " + unit
      );

      amount.style.cssText =
        "white-space:nowrap;" +
        "font-size:14px;" +
        "color:" +
        (
          Number(item.final_packages) > 0
            ? "#202734"
            : "#82909e"
        );

      line.append(identity, amount);
      table.append(line);
    }

    root.append(header, table);

    return root;
  }


  function openConfirmModal({ supplier, coverage, summary, onSubmit }) {
    const overlay = el("div", "", "ro-confirm-overlay");
    overlay.style.cssText = "position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.55)";
    const panel = el("div", "", "ro-confirm-dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Подтверждение заказа");
    panel.style.cssText = "width:min(100%,460px);padding:24px;border-radius:16px;background:var(--ui-surface,#fff);color:var(--ui-text,#19212a);box-shadow:0 14px 48px #0004;display:grid;gap:14px";
    panel.append(el("h3","Подтверждение заказа"));
    panel.append(el("p", supplier + " · Поставка " + coverage.deliveryDate));
    panel.append(el("p", "Товаров: " + summary.total + " · Позиций: " + summary.positions + " · CASE: " + summary.packages));
    panel.append(el("p", "После подтверждения редактирование будет доступно в разделе «Поставки»."));
    const message = el("p");
    message.setAttribute("role","alert");
    const actions = el("div");
    actions.style.cssText = "display:flex;gap:12px;justify-content:flex-end;flex-wrap:wrap";
    let busy = false;
    const close = () => { if (!busy) overlay.remove(); };
    const cancel = button("Назад", "ui-btn ui-btn-secondary", close);
    const submit = button("Подтвердить", "ui-btn ui-btn-primary", async () => {
      if (busy) return;
      busy = true;
      cancel.disabled = true;
      submit.disabled = true;
      submit.textContent = "Сохранение…";
      message.textContent = "";
      try { await onSubmit(); overlay.remove(); }
      catch (error) {
        message.textContent = error.message || "Ошибка сохранения";
        busy = false;
        cancel.disabled = false;
        submit.disabled = false;
        submit.textContent = "Повторить";
      }
    });
    actions.append(cancel, submit);
    panel.append(message, actions);
    overlay.append(panel);
    document.body.append(overlay);
    cancel.focus();
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    const keydown = e => { if (e.key === "Escape") close(); };
    overlay.addEventListener("keydown", keydown);
    return overlay;
  }
  window.IZAKAZOrdersConfirmationView = Object.freeze({
    renderSummary,
    renderConfirmedDetails,
    openConfirmModal
  });
})();
