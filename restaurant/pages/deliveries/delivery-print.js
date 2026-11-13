
/*
 * IZAKAZ v0.3.0
 * Deliveries — Print / PDF
 *
 * Uses confirmed order snapshots.
 * No database writes.
 */

(function () {
    "use strict";

    function escapeHTML(value) {
        return String(value ?? "").replace(
            /[&<>"']/g,
            char => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[char]
        );
    }

    function formatDate(value) {
        if (!value) return "—";

        const parts = String(value).split("-");

        return parts.length === 3
            ? `${parts[2]}.${parts[1]}.${parts[0]}`
            : String(value);
    }

    function formatNumber(value) {
        return new Intl.NumberFormat("ru-RU", {
            maximumFractionDigits: 4
        }).format(Number(value) || 0);
    }

    function unitLabel(value) {
        return ({
            case: "CASE",
            sleeve: "SLEEVE",
            unit: "UNIT"
        })[String(value || "").toLowerCase()] ||
            String(value || "UNIT").toUpperCase();
    }

    function buildRows(items) {
        const ordered = items.filter(
            item => Number(item.final_packages) > 0
        );

        return ordered.map((item, index) => {
            const quantity = Number(item.final_packages);
            const unit = unitLabel(item.order_unit);

            const size = Number(
                item.package_size_snapshot
            );

            const sizeText =
                item.package_size_snapshot != null &&
                Number.isFinite(size) &&
                size > 0
                    ? `${formatNumber(size)} ${
                        escapeHTML(item.unit_snapshot || "")
                    }`
                    : "—";

            return `
                <tr>
                    <td class="center">${index + 1}</td>
                    <td class="code">
                        ${escapeHTML(item.iiko_code_snapshot)}
                    </td>
                    <td class="product">
                        ${escapeHTML(item.product_name_snapshot)}
                    </td>
                    <td class="center">${sizeText}</td>
                    <td class="right quantity">
                        ${formatNumber(quantity)}
                    </td>
                    <td class="center">${escapeHTML(unit)}</td>
                </tr>
            `;
        }).join("");
    }

    function getTotals(items) {
        const totals = new Map();

        for (const item of items) {
            const quantity = Number(
                item.final_packages || 0
            );

            if (quantity <= 0) continue;

            const unit = unitLabel(item.order_unit);

            totals.set(
                unit,
                (totals.get(unit) || 0) + quantity
            );
        }

        return [...totals.entries()]
            .map(([unit, count]) =>
                `${formatNumber(count)} ${escapeHTML(unit)}`
            )
            .join(" · ") || "0";
    }

    function render(printWindow, details, restaurantName) {
        if (!printWindow || printWindow.closed) {
            throw new Error(
                "Окно печати закрыто"
            );
        }

        const { order, items } = details;

        const ordered = items.filter(
            item => Number(item.final_packages) > 0
        );

        const totals = getTotals(items);

        const restaurant = escapeHTML(
            restaurantName || "Ресторан"
        );

        const supplier = escapeHTML(order.supplier);

        const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport"
      content="width=device-width, initial-scale=1">

<title>Заказ ${supplier} — ${formatDate(order.delivery_date)}</title>

<style>
    * {
        box-sizing: border-box;
    }

    body {
        margin: 0;
        padding: 28px;
        background: #f1f2f5;
        color: #20242b;
        font-family: Arial, sans-serif;
        font-size: 12px;
    }

    .toolbar {
        max-width: 960px;
        margin: 0 auto 16px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
    }

    .toolbar button {
        padding: 11px 20px;
        border: 0;
        border-radius: 9px;
        background: #ffc400;
        color: #171819;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
    }

    .sheet {
        max-width: 960px;
        margin: 0 auto;
        padding: 32px;
        background: #fff;
        box-shadow: 0 4px 20px rgba(0,0,0,.08);
    }

    .brand {
        font-size: 13px;
        font-weight: 800;
        letter-spacing: 1px;
        color: #b78900;
    }

    .document-title {
        margin: 14px 0 5px;
        font-size: 23px;
        font-weight: 800;
    }

    .subtitle {
        margin: 0 0 22px;
        color: #697281;
    }

    .meta {
        display: grid;
        grid-template-columns: repeat(2, minmax(0,1fr));
        gap: 12px;
        margin-bottom: 22px;
    }

    .meta-item {
        padding: 11px 13px;
        border: 1px solid #e4e7ec;
        border-radius: 8px;
    }

    .meta-label {
        display: block;
        margin-bottom: 5px;
        color: #7b8491;
        font-size: 10px;
    }

    .meta-value {
        font-weight: 700;
        font-size: 12px;
    }

    table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
    }

    thead {
        display: table-header-group;
    }

    th, td {
        padding: 9px 7px;
        border-bottom: 1px solid #e2e5e9;
        vertical-align: top;
        overflow-wrap: anywhere;
    }

    th {
        background: #f1f3f5;
        color: #343b45;
        text-align: left;
        font-size: 10px;
    }

    tr {
        break-inside: avoid;
        page-break-inside: avoid;
    }

    .center {
        text-align: center;
    }

    .right {
        text-align: right;
    }

    .code {
        font-size: 10px;
        color: #626c79;
    }

    .product {
        font-weight: 600;
    }

    .quantity {
        font-weight: 800;
    }

    .summary {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 16px 0;
        font-size: 13px;
    }

    .summary strong {
        font-size: 15px;
    }

    .footer {
        margin-top: 30px;
        padding-top: 12px;
        border-top: 1px solid #dfe3e8;
        color: #777;
        font-size: 10px;
    }

    @page {
        size: A4 portrait;
        margin: 12mm;
    }

    @media print {
        body {
            padding: 0;
            background: white;
            font-size: 10px;
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
        }

        .toolbar {
            display: none !important;
        }

        .sheet {
            max-width: none;
            padding: 0;
            margin: 0;
            box-shadow: none;
        }

        .document-title {
            font-size: 20px;
        }

        th, td {
            padding: 6px 5px;
        }

        .meta-item {
            padding: 8px 10px;
        }
    }
</style>
</head>

<body>
    <div class="toolbar">
        <strong>Предпросмотр заказа</strong>

        <button id="printButton" type="button">
            Печать / Сохранить PDF
        </button>
    </div>

    <main class="sheet">
        <div class="brand">IZAKAZ</div>

        <h1 class="document-title">
            Заказ поставщику — ${supplier}
        </h1>

        <p class="subtitle">
            Подтверждённый заказ ресторана
        </p>

        <section class="meta">
            <div class="meta-item">
                <span class="meta-label">Ресторан</span>
                <span class="meta-value">${restaurant}</span>
            </div>

            <div class="meta-item">
                <span class="meta-label">Поставщик</span>
                <span class="meta-value">${supplier}</span>
            </div>

            <div class="meta-item">
                <span class="meta-label">Дата заказа</span>
                <span class="meta-value">
                    ${formatDate(order.order_date)}
                </span>
            </div>

            <div class="meta-item">
                <span class="meta-label">Дата поставки</span>
                <span class="meta-value">
                    ${formatDate(order.delivery_date)}
                </span>
            </div>
        </section>

        <table>
            <colgroup>
                <col style="width:5%">
                <col style="width:14%">
                <col style="width:43%">
                <col style="width:14%">
                <col style="width:10%">
                <col style="width:14%">
            </colgroup>

            <thead>
                <tr>
                    <th class="center">№</th>
                    <th>Код</th>
                    <th>Наименование товара</th>
                    <th class="center">Штук в каробке</th>
                    <th class="right">Кол-во</th>
                    <th class="center">Ед.</th>
                </tr>
            </thead>

            <tbody>
                ${buildRows(items)}
            </tbody>
        </table>

        <section class="summary">
            <div>
                Позиций к заказу:
                <strong>${ordered.length}</strong>
            </div>

            <div>
                Итого:
                <strong>${totals}</strong>
            </div>
        </section>

        <div class="footer">
            IZAKAZ · Сформировано:
            ${escapeHTML(
                new Date().toLocaleString("ru-RU")
            )}
        </div>
    </main>
</body>
</html>`;

        const documentRef = printWindow.document;

        documentRef.open();
        documentRef.write(html);
        documentRef.close();

        const printButton =
            documentRef.getElementById("printButton");

        printButton?.addEventListener("click", () => {
            printWindow.focus();
            printWindow.print();
        });
    }

    window.IZAKAZDeliveryPrint = Object.freeze({
        render
    });
})();
