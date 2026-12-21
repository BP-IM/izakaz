
/*
 * IZAKAZ v0.3.0
 * Restaurant / Deliveries
 *
 * Orders, filters, details, editing,
 * history, print, receiving, archive.
 */

(function () {
    "use strict";

    const SERVICE_PATH =
        "pages/deliveries/services/deliveries-service.js";
    const PRINT_PATH =
        "pages/deliveries/delivery-print.js";

    let ctx = null;
    let servicePromise = null;
    let printPromise = null;

    let orders = [];
    let receipts = new Map();
    let currentDetail = null;

    let deliveryTab = "pending";
    let activeSupplier = "all";
    let activePeriod = "week";
    let selectedDate = "";

    let detailSearch = "";
    let detailFilter = "all";
    let editingItemId = null;
    let savingItem = false;
    let printingOrder = false;

    let historyOpen = false;
    let historyLoading = false;
    let historyRecords = [];
    let historyError = "";

    let receivingOrderId = null;
    let receivingBusy = false;

    let listVersion = 0;
    let detailVersion = 0;
    let historyVersion = 0;

    // -----------------------------------------
    // HELPERS
    // -----------------------------------------

    function el(tag, className = "", text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) {
            node.textContent = String(text);
        }
        return node;
    }

    function button(text, className, dataset = {}) {
        const node = el("button", className, text);
        node.type = "button";
        Object.assign(node.dataset, dataset);
        return node;
    }

    function container() {
        return ctx?.container || null;
    }

    function content() {
        return container()?.querySelector("#rdContent");
    }

    function active(context) {
        return context &&
            context === ctx &&
            !context.signal?.aborted;
    }

    function restaurantId() {
        const id = ctx?.access?.restaurant?.id;
        if (!id) throw new Error("Ресторан не определён");
        return id;
    }

    function toast(message, type = "success") {
        if (ctx?.ui?.toast) {
            ctx.ui.toast(message, type);
        } else {
            console.log("[Deliveries]", message);
        }
    }

    function number(value) {
        return new Intl.NumberFormat("ru-RU").format(
            Number(value) || 0
        );
    }

    function dateText(value) {
        if (!value) return "—";
        const parts = String(value).split("-");
        return parts.length === 3
            ? `${parts[2]}.${parts[1]}.${parts[0]}`
            : String(value);
    }

    function dateTime(value) {
        if (!value) return "—";
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "—";
        return new Intl.DateTimeFormat("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    }

    function unitLabel(value) {
        const labels = {
            case: "CASE",
            sleeve: "SLEEVE",
            unit: "UNIT"
        };
        const key = String(value || "").toLowerCase();
        return labels[key] || key.toUpperCase() || "UNIT";
    }

    function quantitiesText(values) {
        const output = [];
        for (const unit of ["case", "sleeve", "unit"]) {
            const amount = Number(values?.[unit] || 0);
            if (amount > 0) {
                output.push(
                    number(amount) + " " + unitLabel(unit)
                );
            }
        }
        return output.join(" · ") || "0";
    }

    function metric(label, value) {
        const node = el("div", "rd-metric");
        node.append(
            el("span", "", label),
            el("strong", "", value)
        );
        return node;
    }

    function message(title, description) {
        const target = content();
        if (!target) return;
        const box = el("div", "rd-empty");
        box.append(
            el("h3", "", title),
            el("p", "", description)
        );
        target.replaceChildren(box);
    }

    function isReceived(orderId) {
        return receipts.has(orderId);
    }

    function getReceipt(orderId) {
        return receipts.get(orderId) || null;
    }

    function statusBadge(orderId) {
        return el(
            "span",
            "rd-status" +
                (isReceived(orderId)
                    ? " rd-status-received"
                    : ""),
            isReceived(orderId)
                ? "Получено"
                : "Ожидается"
        );
    }

    // -----------------------------------------
    // SERVICE
    // -----------------------------------------

    function loadService() {
        if (window.IZAKAZDeliveriesService) {
            return Promise.resolve(
                window.IZAKAZDeliveriesService
            );
        }

        if (servicePromise) return servicePromise;

        servicePromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = SERVICE_PATH;
            script.async = true;
            script.onload = () => {
                const service =
                    window.IZAKAZDeliveriesService;
                if (!service) {
                    reject(new Error(
                        "Сервис поставок не зарегистрирован"
                    ));
                    return;
                }
                resolve(service);
            };
            script.onerror = () => {
                script.remove();
                reject(new Error(
                    "Не удалось загрузить deliveries-service.js"
                ));
            };
            document.head.append(script);
        }).catch(error => {
            servicePromise = null;
            throw error;
        });

        return servicePromise;
    }

    function loadPrintModule() {
        if (window.IZAKAZDeliveryPrint) {
            return Promise.resolve(
                window.IZAKAZDeliveryPrint
            );
        }

        if (printPromise) return printPromise;

        printPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = PRINT_PATH;
            script.async = true;
            script.onload = () => {
                const module = window.IZAKAZDeliveryPrint;
                if (!module) {
                    reject(new Error(
                        "Модуль печати не зарегистрирован"
                    ));
                    return;
                }
                resolve(module);
            };
            script.onerror = () => {
                script.remove();
                reject(new Error(
                    "Не удалось загрузить delivery-print.js"
                ));
            };
            document.head.append(script);
        }).catch(error => {
            printPromise = null;
            throw error;
        });

        return printPromise;
    }

    // -----------------------------------------
    // DATES
    // -----------------------------------------

    function isoDate(value) {
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1)
            .padStart(2, "0");
        const d = String(value.getDate())
            .padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    function addDays(date, days) {
        const result = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            12
        );
        result.setDate(result.getDate() + days);
        return result;
    }

    function getRange() {
        const today = new Date();

        if (activePeriod === "all") return null;

        if (activePeriod === "date") {
            return selectedDate
                ? { start: selectedDate, end: selectedDate }
                : null;
        }

        if (activePeriod === "month") {
            return {
                start: isoDate(new Date(
                    today.getFullYear(),
                    today.getMonth(), 1, 12
                )),
                end: isoDate(new Date(
                    today.getFullYear(),
                    today.getMonth() + 1, 0, 12
                ))
            };
        }

        const day = (today.getDay() + 6) % 7;
        let start = addDays(today, -day);

        if (activePeriod === "next-week") {
            start = addDays(start, 7);
        }

        return {
            start: isoDate(start),
            end: isoDate(addDays(start, 6))
        };
    }

    function filteredOrders() {
        const range = getRange();

        return orders.filter(order => {
            if (
                deliveryTab === "pending" &&
                isReceived(order.id)
            ) return false;

            if (
                deliveryTab === "archive" &&
                !isReceived(order.id)
            ) return false;

            if (
                activeSupplier !== "all" &&
                String(order.supplier).toLowerCase() !==
                activeSupplier.toLowerCase()
            ) return false;

            if (!range) return true;

            return order.delivery_date >= range.start &&
                order.delivery_date <= range.end;
        });
    }

    function updateFilterUI() {
        const root = container();
        if (!root) return;

        root.querySelectorAll("[data-supplier]")
            .forEach(node => {
                node.classList.toggle(
                    "is-active",
                    node.dataset.supplier === activeSupplier
                );
            });

        root.querySelectorAll("[data-period]")
            .forEach(node => {
                node.classList.toggle(
                    "is-active",
                    node.dataset.period === activePeriod
                );
            });

        root.querySelector("#rdDeliveryDate")
            ?.classList.toggle(
                "is-active",
                activePeriod === "date"
            );

        updateTabs();
    }

    // -----------------------------------------
    // TABS
    // -----------------------------------------

    function ensureTabs() {
        const root = container();
        if (!root) return;

        if (root.querySelector(".rd-tabs")) return;

        const tabs = el("div", "rd-tabs");
        tabs.setAttribute("role", "group");
        tabs.setAttribute(
            "aria-label",
            "Раздел поставок"
        );

        const pending = button(
            "Поставки",
            "rd-tab is-active",
            { deliveryTab: "pending" }
        );

        const pendingCount = el("span", "", "0");
        pendingCount.id = "rdPendingCount";
        pending.append(pendingCount);

        const archive = button(
            "Архив",
            "rd-tab",
            { deliveryTab: "archive" }
        );

        const archiveCount = el("span", "", "0");
        archiveCount.id = "rdArchiveCount";
        archive.append(archiveCount);

        tabs.append(pending, archive);

        const filters = root.querySelector(".rd-filter-panel");

        if (filters) {
            filters.before(tabs);
        } else {
            root.querySelector(".rd-header")?.after(tabs);
        }
    }

    function updateTabs() {
        const root = container();
        if (!root) return;

        const pending = orders.filter(
            item => !isReceived(item.id)
        ).length;

        const archive = orders.filter(
            item => isReceived(item.id)
        ).length;

        const pendingLabel = root.querySelector(
            "#rdPendingCount"
        );
        const archiveLabel = root.querySelector(
            "#rdArchiveCount"
        );

        if (pendingLabel) pendingLabel.textContent = pending;
        if (archiveLabel) archiveLabel.textContent = archive;

        root.querySelectorAll("[data-delivery-tab]")
            .forEach(node => {
                node.classList.toggle(
                    "is-active",
                    node.dataset.deliveryTab === deliveryTab
                );
            });
    }

    function setTab(value) {
        if (savingItem || receivingBusy) return;

        detailVersion++;
        currentDetail = null;
        editingItemId = null;
        resetHistory();

        deliveryTab = value === "archive"
            ? "archive"
            : "pending";

        activeSupplier = "all";
        activePeriod = "all";
        selectedDate = "";

        const dateInput = container()
            ?.querySelector("#rdDeliveryDate");
        if (dateInput) dateInput.value = "";

        updateFilterUI();
        renderList();
    }

    // -----------------------------------------
    // LIST
    // -----------------------------------------

    function setListVisible(visible) {
        const root = container();
        if (!root) return;

        const filters = root.querySelector(".rd-filter-panel");
        const refresh = root.querySelector("#rdRefresh");
        const tabs = root.querySelector(".rd-tabs");

        if (filters) filters.hidden = !visible;
        if (refresh) refresh.hidden = !visible;
        if (tabs) tabs.hidden = !visible;
        const planPanel = root.querySelector("#rdPlannedDeliveries");
        if (planPanel) planPanel.hidden = !visible;
    }

    function orderCard(order) {
        const card = el("article", "rd-order-card");

        const header = el("div", "rd-order-header");
        const identity = el("div", "rd-order-identity");

        identity.append(
            el(
                "h3", "",
                `${order.supplier} — Поставка ` +
                dateText(order.delivery_date)
            ),
            el(
                "p", "",
                "Заказ от " + dateText(order.order_date)
            )
        );

        header.append(identity, statusBadge(order.id));

        const metrics = el("div", "rd-order-metrics");
        metrics.append(
            metric("Товаров", number(order.itemsCount)),
            metric("Позиций", number(order.positions)),
            metric(
                "Объём заказа",
                quantitiesText(order.quantities)
            )
        );

        const footer = el("div", "rd-order-footer");

        footer.append(
            button(
                "Открыть заказ",
                "rd-open-button",
                { openOrder: order.id }
            )
        );

        card.append(header, metrics, footer);
        return card;
    }

    function renderList() {
        const root = container();
        const target = content();
        if (!root || !target) return;

        currentDetail = null;
        setListVisible(true);
        updateTabs();

        const visible = filteredOrders();
        const range = getRange();

        const summary = root.querySelector("#rdFilterSummary");

        if (summary) {
            const period = range
                ? dateText(range.start) +
                    (range.start === range.end
                        ? ""
                        : " — " + dateText(range.end))
                : "Все даты";

            summary.textContent =
                `Период: ${period} · ` +
                `Найдено поставок: ${visible.length}`;
        }

        if (!visible.length) {
            message(
                deliveryTab === "archive"
                    ? "Архив пуст"
                    : "Поставки не найдены",
                deliveryTab === "archive"
                    ? "Полученных поставок за выбранный период нет."
                    : "Нет ожидаемых поставок за выбранный период."
            );
            return;
        }

        const fragment =
            document.createDocumentFragment();

        visible.forEach(order => {
            fragment.append(orderCard(order));
        });

        target.replaceChildren(fragment);
    }

    async function refresh() {
        const context = ctx;
        if (!active(context)) return;

        const version = ++listVersion;
        const refreshButton = container()
            ?.querySelector("#rdRefresh");

        if (refreshButton) {
            refreshButton.disabled = true;
            refreshButton.textContent = "Загрузка...";
        }

        message(
            "Загрузка поставок",
            "Получаем данные из Supabase."
        );

        try {
            const service = await loadService();
            const id = restaurantId();

            if (!active(context) ||
                version !== listVersion) return;

            const [orderRows, receiptRows] =
                await Promise.all([
                    service.loadConfirmedOrders(context.db, id),
                    service.loadDeliveryReceipts(context.db, id)
                ]);

            if (!active(context) ||
                version !== listVersion) return;

            orders = orderRows;
            receipts = new Map(
                receiptRows.map(row => [row.order_id, row])
            );

            renderList();

        } catch (error) {
            if (!active(context) ||
                version !== listVersion) return;

            console.error("[Deliveries] Refresh:", error);
            message(
                "Не удалось загрузить поставки",
                error.message
            );

        } finally {
            if (
                active(context) &&
                version === listVersion &&
                refreshButton
            ) {
                refreshButton.disabled = false;
                refreshButton.textContent = "Обновить";
            }
        }
    }

    // -----------------------------------------
    // DETAIL ITEMS
    // -----------------------------------------

    function visibleItems() {
        if (!currentDetail) return [];

        const search = detailSearch.trim()
            .toLocaleLowerCase("ru");

        return currentDetail.items.filter(item => {
            const amount = Number(item.final_packages || 0);

            if (detailFilter === "ordered" &&
                amount <= 0) return false;

            if (detailFilter === "zero" &&
                amount > 0) return false;

            if (!search) return true;

            return [
                item.product_name_snapshot,
                item.iiko_code_snapshot
            ].join(" ")
                .toLocaleLowerCase("ru")
                .includes(search);
        });
    }

    function renderItems() {
        const root = container();
        const target = root?.querySelector("#rdDetailItems");

        if (!target || !currentDetail) return;

        const items = visibleItems();
        const received = isReceived(currentDetail.order.id);

        const count = root.querySelector("#rdDetailCount");

        if (count) {
            count.textContent =
                `Показано: ${items.length} из ` +
                currentDetail.items.length;
        }

        if (!items.length) {
            target.replaceChildren(
                el("div", "rd-detail-empty", "Товары не найдены")
            );
            return;
        }

        const fragment =
            document.createDocumentFragment();

        for (const item of items) {
            const quantity = Number(
                item.final_packages || 0
            );
            const unit = unitLabel(item.order_unit);

            const row = el(
                "div",
                "rd-detail-item" +
                (quantity === 0
                    ? " rd-detail-item--zero"
                    : "")
            );

            const identity = el(
                "div",
                "rd-detail-item-identity"
            );

            identity.append(
                el(
                    "strong", "",
                    item.product_name_snapshot
                ),
                el(
                    "span", "",
                    item.iiko_code_snapshot || "—"
                )
            );

            const amount = el(
                "div",
                "rd-detail-item-amount"
            );

            amount.append(
                el(
                    "strong", "",
                    number(quantity) + " " + unit
                )
            );

            const size = Number(item.package_size_snapshot);

            if (
                item.package_size_snapshot != null &&
                Number.isFinite(size) &&
                size > 0
            ) {
                amount.append(
                    el(
                        "small", "",
                        `1 ${unit} = ${number(size)} ` +
                        (item.unit_snapshot || "unit")
                    )
                );
            }

            const actions = el(
                "div",
                "rd-detail-item-actions"
            );

            if (!received && editingItemId === item.id) {
                const input = el(
                    "input",
                    "rd-edit-input"
                );

                input.type = "number";
                input.min = "0";
                input.step = "1";
                input.value = String(quantity);
                input.dataset.editQuantity = item.id;
                input.disabled = savingItem;

                amount.replaceChildren(
                    input,
                    el("small", "", unit)
                );

                const save = button(
                    savingItem ? "Сохранение..." : "Сохранить",
                    "rd-item-save",
                    { saveItem: item.id }
                );

                const cancel = button(
                    "Отмена",
                    "rd-item-cancel",
                    { cancelEdit: "true" }
                );

                save.disabled = savingItem;
                cancel.disabled = savingItem;

                actions.append(save, cancel);

            } else if (!received) {
                const edit = button(
                    "Изменить",
                    "rd-item-edit",
                    { editItem: item.id }
                );

                edit.disabled = savingItem;
                actions.append(edit);
            }

            row.append(identity, amount, actions);
            fragment.append(row);
        }

        target.replaceChildren(fragment);
    }

    // -----------------------------------------
    // HISTORY MODAL
    // -----------------------------------------

    function createHistoryModal(order) {
        const overlay = el("div", "rd-history-modal");
        overlay.id = "rdHistoryModal";
        overlay.hidden = true;

        const dialog = el("div", "rd-history-dialog");
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute(
            "aria-labelledby", "rdHistoryTitle"
        );

        const header = el(
            "div",
            "rd-history-modal-header"
        );

        const heading = el("div");

        const title = el(
            "h3", "", "История изменений"
        );
        title.id = "rdHistoryTitle";

        heading.append(
            title,
            el(
                "p", "",
                `${order.supplier} · Поставка ` +
                dateText(order.delivery_date)
            )
        );

        const close = button(
            "×",
            "rd-history-close-icon",
            { historyClose: "true" }
        );
        close.setAttribute(
            "aria-label", "Закрыть историю"
        );

        header.append(heading, close);

        const panel = el("div", "rd-history-panel");
        panel.id = "rdHistoryPanel";

        const historyContent = el(
            "div", "rd-history-content"
        );
        historyContent.id = "rdHistoryContent";

        panel.append(historyContent);

        const footer = el(
            "div", "rd-history-modal-footer"
        );

        footer.append(
            button(
                "Обновить",
                "rd-history-refresh",
                { historyRefresh: "true" }
            ),
            button(
                "Закрыть",
                "rd-history-close",
                { historyClose: "true" }
            )
        );

        dialog.append(header, panel, footer);
        overlay.append(dialog);
        return overlay;
    }

    function resetHistory() {
        historyVersion++;
        historyOpen = false;
        historyLoading = false;
        historyRecords = [];
        historyError = "";
    }

    function renderHistory() {
        const root = container();
        if (!root) return;

        const modal = root.querySelector("#rdHistoryModal");
        const target = root.querySelector("#rdHistoryContent");
        const toggle = root.querySelector("#rdHistoryToggle");

        if (modal) modal.hidden = !historyOpen;

        if (toggle) {
            toggle.setAttribute(
                "aria-expanded",
                String(historyOpen)
            );
        }

        if (!target) return;
        target.replaceChildren();

        if (!historyOpen) return;

        if (historyLoading) {
            target.append(
                el(
                    "p",
                    "rd-history-message",
                    "Загрузка истории..."
                )
            );
            return;
        }

        if (historyError) {
            target.append(
                el("p", "rd-history-error", historyError)
            );
            return;
        }

        if (!historyRecords.length) {
            target.append(
                el(
                    "p",
                    "rd-history-message",
                    "Изменений пока нет"
                )
            );
            return;
        }

        target.append(
            el(
                "div",
                "rd-history-count",
                `Всего изменений: ${historyRecords.length}`
            )
        );

        for (const change of historyRecords) {
            const card = el(
                "article",
                "rd-history-card"
            );

            const header = el(
                "div",
                "rd-history-card-header"
            );

            const product = el("div");

            product.append(
                el(
                    "strong", "",
                    change.productName || "Неизвестный товар"
                ),
                el(
                    "small", "",
                    change.productCode || "—"
                )
            );

            header.append(
                product,
                el(
                    "time", "",
                    dateTime(change.changed_at)
                )
            );

            const unit = unitLabel(change.orderUnit);

            const values = el(
                "div", "rd-history-values"
            );

            values.append(
                el(
                    "span",
                    "rd-history-old",
                    number(change.old_packages) + " " + unit
                ),
                el(
                    "span",
                    "rd-history-arrow",
                    "→"
                ),
                el(
                    "strong",
                    "rd-history-new",
                    number(change.new_packages) + " " + unit
                )
            );

            const meta = el(
                "div",
                "rd-history-meta"
            );

            const employee = change.employeeName ||
                ("ID: " + change.changed_by);

            meta.append(
                el("span", "", "Изменил: " + employee)
            );

            if (change.reason) {
                meta.append(
                    el(
                        "span", "",
                        "Причина: " + change.reason
                    )
                );
            }

            card.append(header, values, meta);
            target.append(card);
        }
    }

    async function loadHistory() {
        const context = ctx;

        if (
            !active(context) ||
            !currentDetail ||
            !historyOpen
        ) return;

        const orderId = currentDetail.order.id;
        const version = ++historyVersion;

        historyLoading = true;
        historyError = "";
        renderHistory();

        try {
            const service = await loadService();
            const rows = await service.loadOrderHistory(
                context.db,
                restaurantId(),
                orderId
            );

            if (
                !active(context) ||
                version !== historyVersion ||
                currentDetail?.order.id !== orderId
            ) return;

            historyRecords = rows;

        } catch (error) {
            if (!active(context) ||
                version !== historyVersion) return;

            console.error("[Deliveries] History:", error);
            historyError = error.message;

        } finally {
            if (
                active(context) &&
                version === historyVersion
            ) {
                historyLoading = false;
                renderHistory();
            }
        }
    }

    function openHistory() {
        if (!currentDetail || historyOpen) return;
        historyOpen = true;
        renderHistory();
        loadHistory();

        container()
            ?.querySelector(".rd-history-close-icon")
            ?.focus();
    }

    function closeHistory() {
        if (!historyOpen) return;

        historyVersion++;
        historyOpen = false;
        historyLoading = false;
        renderHistory();

        container()
            ?.querySelector("#rdHistoryToggle")
            ?.focus();
    }

    // -----------------------------------------
    // DETAIL SCREEN
    // -----------------------------------------

    function createDetailScreen() {
        const order = currentDetail.order;
        const received = isReceived(order.id);
        const receipt = getReceipt(order.id);

        const screen = el("section", "rd-detail");

        const back = button(
            "← Назад к поставкам",
            "rd-detail-back",
            { backToDeliveries: "true" }
        );

        const heading = el(
            "div", "rd-detail-heading"
        );

        const title = el("div");

        title.append(
            el(
                "h3", "",
                `${order.supplier} — Поставка ` +
                dateText(order.delivery_date)
            ),
            el(
                "p", "",
                "Заказ от " + dateText(order.order_date)
            )
        );

        heading.append(title, statusBadge(order.id));

        const metrics = el(
            "div", "rd-detail-metrics"
        );

        metrics.append(
            metric(
                "Всего товаров",
                number(order.itemsCount)
            ),
            metric(
                "Позиций к заказу",
                number(order.positions)
            ),
            metric(
                "Объём заказа",
                quantitiesText(order.quantities)
            )
        );

        const actions = el(
            "div", "rd-detail-actions"
        );

        const history = button(
            "История изменений",
            "rd-history-toggle",
            { historyToggle: "true" }
        );

        history.id = "rdHistoryToggle";
        history.setAttribute(
            "aria-expanded", "false"
        );

        const print = button(
            "Печать / PDF",
            "rd-detail-print",
            { printOrder: "true" }
        );

        actions.append(history, print);

        if (!received) {
            actions.append(
                button(
                    "Принять поставку",
                    "rd-receive-button",
                    { receiveOrder: order.id }
                )
            );
        }

        const toolbar = el(
            "div", "rd-detail-toolbar"
        );

        const search = el(
            "input", "rd-detail-search"
        );
        search.id = "rdDetailSearch";
        search.type = "search";
        search.autocomplete = "off";
        search.placeholder =
            "Поиск по названию или коду товара";
        search.value = detailSearch;

        const filters = el(
            "div", "rd-detail-filters"
        );

        for (const [value, name] of [
            ["all", "Все"],
            ["ordered", "К заказу"],
            ["zero", "Без заказа"]
        ]) {
            filters.append(
                button(
                    name,
                    "rd-detail-filter" +
                        (detailFilter === value
                            ? " is-active"
                            : ""),
                    { detailFilter: value }
                )
            );
        }

        toolbar.append(search, filters);

        const counter = el(
            "div", "rd-detail-count"
        );
        counter.id = "rdDetailCount";

        const items = el(
            "div", "rd-detail-items"
        );
        items.id = "rdDetailItems";

        screen.append(
            back,
            heading,
            metrics,
            actions
        );

        if (received && receipt) {
            const note = el(
                "div",
                "rd-received-note",
                "Получено: " + dateTime(receipt.received_at)
            );
            screen.append(note);
        }

        screen.append(
            toolbar,
            counter,
            items,
            createHistoryModal(order)
        );

        return screen;
    }

    function renderDetail() {
        if (!currentDetail) return;

        const target = content();
        if (!target) return;

        setListVisible(false);
        target.replaceChildren(createDetailScreen());

        renderItems();
        renderHistory();
    }

    async function openOrder(orderId) {
        const context = ctx;
        if (
            !active(context) ||
            !orderId ||
            savingItem ||
            receivingBusy
        ) return;

        const version = ++detailVersion;

        resetHistory();
        currentDetail = null;
        editingItemId = null;
        detailSearch = "";
        detailFilter = "all";

        message(
            "Загрузка заказа",
            "Получаем состав заказа из Supabase."
        );

        try {
            const service = await loadService();
            const id = restaurantId();

            const [details, receipt] = await Promise.all([
                service.loadOrderDetails(
                    context.db, id, orderId
                ),
                service.loadDeliveryReceipt(
                    context.db, id, orderId
                )
            ]);

            if (
                !active(context) ||
                version !== detailVersion
            ) return;

            if (receipt) {
                receipts.set(orderId, receipt);
            } else {
                receipts.delete(orderId);
            }

            currentDetail = details;
            renderDetail();

        } catch (error) {
            if (
                !active(context) ||
                version !== detailVersion
            ) return;

            console.error("[Deliveries] Detail:", error);
            setListVisible(false);

            const back = button(
                "← Назад к поставкам",
                "rd-detail-back",
                { backToDeliveries: "true" }
            );

            const box = el("div", "rd-empty");
            box.append(
                el(
                    "h3", "",
                    "Не удалось открыть заказ"
                ),
                el("p", "", error.message)
            );

            content()?.replaceChildren(back, box);
        }
    }

    function backToList() {
        if (savingItem || receivingBusy) return;

        detailVersion++;
        currentDetail = null;
        editingItemId = null;
        detailSearch = "";
        detailFilter = "all";

        resetHistory();
        renderList();
    }

    // -----------------------------------------
    // EDITING
    // -----------------------------------------

    function startEdit(itemId) {
        if (
            !currentDetail ||
            savingItem ||
            receivingBusy
        ) return;

        if (isReceived(currentDetail.order.id)) {
            toast(
                "Полученная поставка недоступна для изменения",
                "error"
            );
            return;
        }

        if (!currentDetail.items.some(
            item => item.id === itemId
        )) return;

        editingItemId = itemId;
        renderItems();

        container()
            ?.querySelector("[data-edit-quantity]")
            ?.focus();
    }

    function cancelEdit() {
        if (savingItem) return;
        editingItemId = null;
        renderItems();
    }

    async function saveItem(itemId) {
        const context = ctx;

        if (
            !active(context) ||
            !currentDetail ||
            savingItem ||
            receivingBusy ||
            editingItemId !== itemId
        ) return;

        const orderId = currentDetail.order.id;

        if (isReceived(orderId)) {
            toast(
                "Поставка уже получена",
                "error"
            );
            return;
        }

        const input = container()?.querySelector(
            `[data-edit-quantity="${itemId}"]`
        );

        if (!input) return;

        const raw = input.value.trim();
        const value = Number(raw);

        if (
            raw === "" ||
            !Number.isSafeInteger(value) ||
            value < 0
        ) {
            toast(
                "Введите целое количество от 0",
                "error"
            );
            input.focus();
            return;
        }

        const item = currentDetail.items.find(
            row => row.id === itemId
        );

        if (!item) return;

        if (Number(item.final_packages) === value) {
            cancelEdit();
            return;
        }

        const version = detailVersion;
        savingItem = true;
        renderItems();

        let saved = false;

        try {
            const service = await loadService();
            const id = restaurantId();

            // Check receipt before edit.
            const receipt =
                await service.loadDeliveryReceipt(
                    context.db, id, orderId
                );

            if (
                !active(context) ||
                version !== detailVersion
            ) return;

            if (receipt) {
                receipts.set(orderId, receipt);
                editingItemId = null;
                throw new Error(
                    "Поставка уже получена"
                );
            }

            await service.updateOrderItem(
                context.db,
                itemId,
                value,
                "Изменение количества в разделе Поставки"
            );

            saved = true;

            const [details, updatedOrders] =
                await Promise.all([
                    service.loadOrderDetails(
                        context.db, id, orderId
                    ),
                    service.loadConfirmedOrders(
                        context.db, id
                    )
                ]);

            if (
                !active(context) ||
                version !== detailVersion
            ) return;

            currentDetail = details;
            orders = updatedOrders;

            editingItemId = null;
            savingItem = false;

            renderDetail();
            toast("Количество успешно обновлено");

        } catch (error) {
            console.error("[Deliveries] Save:", error);

            if (active(context)) {
                if (saved) editingItemId = null;

                toast(
                    saved
                        ? "Изменение сохранено, но данные не обновились. Обновите раздел."
                        : error.message,
                    "error"
                );
            }

        } finally {
            if (active(context)) {
                savingItem = false;
                if (currentDetail) renderItems();
            }
        }
    }

    // -----------------------------------------
    // PRINT / PDF
    // -----------------------------------------

    async function printCurrentOrder() {
        const context = ctx;

        if (
            !active(context) ||
            !currentDetail ||
            savingItem ||
            receivingBusy ||
            printingOrder
        ) return;

        const printWindow = window.open("", "_blank");

        if (!printWindow) {
            toast(
                "Браузер заблокировал окно печати",
                "error"
            );
            return;
        }

        const orderId = currentDetail.order.id;
        printingOrder = true;

        printWindow.document.body.textContent =
            "Подготовка документа...";

        try {
            const [module, service] = await Promise.all([
                loadPrintModule(),
                loadService()
            ]);

            const details = await service.loadOrderDetails(
                context.db,
                restaurantId(),
                orderId
            );

            if (!active(context)) {
                printWindow.close();
                return;
            }

            module.render(
                printWindow,
                details,
                context.access?.restaurant?.name ||
                    "Ресторан"
            );

        } catch (error) {
            console.error("[Deliveries] Print:", error);
            toast(error.message, "error");

            if (!printWindow.closed) {
                printWindow.document.body.textContent =
                    "Ошибка печати: " + error.message;
            }

        } finally {
            printingOrder = false;
        }
    }

    // -----------------------------------------
    // RECEIVE MODAL
    // -----------------------------------------

    function clearReceiveModal() {
        container()
            ?.querySelector("#rdReceiveModal")
            ?.remove();
    }

    function closeReceiveModal() {
        if (receivingBusy) return;

        clearReceiveModal();
        receivingOrderId = null;
    }

    function openReceiveModal(orderId) {
        if (
            !currentDetail ||
            savingItem ||
            receivingBusy ||
            isReceived(orderId)
        ) return;

        if (currentDetail.order.id !== orderId) {
            return;
        }

        clearReceiveModal();
        receivingOrderId = orderId;

        const order = currentDetail.order;

        const overlay = el(
            "div", "rd-receive-modal"
        );
        overlay.id = "rdReceiveModal";

        const dialog = el(
            "div", "rd-receive-dialog"
        );
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute(
            "aria-labelledby", "rdReceiveTitle"
        );

        const title = el(
            "h3", "", "Принять поставку?"
        );
        title.id = "rdReceiveTitle";

        const description = el(
            "p", "",
            `${order.supplier} — Поставка ` +
            dateText(order.delivery_date)
        );

        const warning = el(
            "p",
            "rd-receive-warning",
            "После подтверждения поставка перейдёт " +
            "в архив. Редактирование количества " +
            "будет недоступно."
        );

        const actions = el(
            "div", "rd-receive-actions"
        );

        const cancel = button(
            "Отмена",
            "rd-receive-cancel",
            { receiveCancel: "true" }
        );

        const confirm = button(
            "Подтвердить получение",
            "rd-receive-confirm",
            { receiveConfirm: "true" }
        );

        actions.append(cancel, confirm);
        dialog.append(title, description, warning, actions);
        overlay.append(dialog);

        container()?.append(overlay);
        confirm.focus();
    }

    function resetPeriodToAll() {
        activeSupplier = "all";
        activePeriod = "all";
        selectedDate = "";

        const input = container()
            ?.querySelector("#rdDeliveryDate");

        if (input) input.value = "";
        updateFilterUI();
    }

    async function confirmReceive() {
        const context = ctx;
        const orderId = receivingOrderId;

        if (
            !active(context) ||
            !orderId ||
            receivingBusy ||
            savingItem
        ) return;

        receivingBusy = true;

        const confirmButton = container()
            ?.querySelector("[data-receive-confirm]");

        const cancelButton = container()
            ?.querySelector("[data-receive-cancel]");

        if (confirmButton) {
            confirmButton.disabled = true;
            confirmButton.textContent = "Сохранение...";
        }

        if (cancelButton) {
            cancelButton.disabled = true;
        }

        let saved = false;

        try {
            const service = await loadService();
            const id = restaurantId();

            const existing =
                await service.loadDeliveryReceipt(
                    context.db, id, orderId
                );

            if (!active(context)) return;

            if (existing) {
                receipts.set(orderId, existing);
                throw new Error(
                    "Поставка уже получена"
                );
            }

            await service.receiveDelivery(
                context.db,
                orderId
            );

            saved = true;

            if (!active(context)) return;

            const [updatedOrders, updatedReceipts] =
                await Promise.all([
                    service.loadConfirmedOrders(
                        context.db, id
                    ),
                    service.loadDeliveryReceipts(
                        context.db, id
                    )
                ]);

            if (!active(context)) return;

            orders = updatedOrders;
            receipts = new Map(
                updatedReceipts.map(row => [
                    row.order_id, row
                ])
            );

            receivingOrderId = null;
            clearReceiveModal();

            detailVersion++;
            currentDetail = null;
            editingItemId = null;
            resetHistory();

            deliveryTab = "archive";
            resetPeriodToAll();
            renderList();

            toast(
                "Поставка получена и перенесена в архив",
                "success"
            );

        } catch (error) {
            console.error(
                "[Deliveries] Receive:",
                error
            );

            if (active(context)) {
                toast(
                    saved
                        ? "Получение сохранено, но архив не обновился. Обновите страницу."
                        : error.message,
                    "error"
                );
            }

        } finally {
            receivingBusy = false;

            if (active(context)) {
                const confirm = container()?.querySelector(
                    "[data-receive-confirm]"
                );
                const cancel = container()?.querySelector(
                    "[data-receive-cancel]"
                );

                if (confirm) {
                    confirm.disabled = false;
                    confirm.textContent =
                        "Подтвердить получение";
                }

                if (cancel) {
                    cancel.disabled = false;
                }
            }
        }
    }

    // -----------------------------------------
    // EVENTS
    // -----------------------------------------

    function handleClick(event) {
        const root = container();
        if (!root) return;

        if (
            event.target?.id === "rdHistoryModal" &&
            historyOpen
        ) {
            closeHistory();
            return;
        }

        if (
            event.target?.id === "rdReceiveModal" &&
            !receivingBusy
        ) {
            closeReceiveModal();
            return;
        }

        if (!(event.target instanceof Element)) return;

        const clicked = event.target.closest("button");

        if (!clicked || !root.contains(clicked)) return;

        const data = clicked.dataset;

        if (data.deliveryTab) {
            setTab(data.deliveryTab);
            return;
        }

        if (data.openOrder) {
            openOrder(data.openOrder);
            return;
        }

        if (data.backToDeliveries) {
            backToList();
            return;
        }

        if (data.receiveOrder) {
            openReceiveModal(data.receiveOrder);
            return;
        }

        if (data.receiveCancel) {
            closeReceiveModal();
            return;
        }

        if (data.receiveConfirm) {
            confirmReceive();
            return;
        }

        if (data.historyClose) {
            closeHistory();
            return;
        }

        if (data.historyRefresh) {
            if (historyOpen && !historyLoading) {
                loadHistory();
            }
            return;
        }

        if (data.historyToggle) {
            openHistory();
            return;
        }

        if (data.printOrder) {
            printCurrentOrder();
            return;
        }

        if (data.editItem) {
            startEdit(data.editItem);
            return;
        }

        if (data.saveItem) {
            saveItem(data.saveItem);
            return;
        }

        if (data.cancelEdit) {
            cancelEdit();
            return;
        }

        if (data.detailFilter) {
            if (savingItem) return;

            detailFilter = data.detailFilter;
            editingItemId = null;

            root.querySelectorAll(
                "[data-detail-filter]"
            ).forEach(node => {
                node.classList.toggle(
                    "is-active",
                    node === clicked
                );
            });

            renderItems();
        }
    }

    function handleInput(event) {
        if (event.target.id !== "rdDetailSearch") return;
        if (savingItem) return;

        detailSearch = event.target.value;
        editingItemId = null;
        renderItems();
    }

    function handleKeydown(event) {
        if (event.key === "Escape") {
            if (receivingOrderId && !receivingBusy) {
                closeReceiveModal();
                return;
            }

            if (historyOpen) {
                closeHistory();
                return;
            }
        }

        if (event.key !== "Tab") return;

        const modal = receivingOrderId
            ? container()?.querySelector("#rdReceiveModal")
            : historyOpen
                ? container()?.querySelector("#rdHistoryModal")
                : null;

        if (!modal) return;

        const focusables = [
            ...modal.querySelectorAll(
                "button:not([disabled])"
            )
        ];

        if (!focusables.length) return;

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

    // -----------------------------------------
    // LIFECYCLE
    // -----------------------------------------

    async function init(context) {
        ctx = context;

        orders = [];
        receipts = new Map();
        currentDetail = null;

        deliveryTab = "pending";
        activeSupplier = "all";
        activePeriod = "week";
        selectedDate = "";

        detailSearch = "";
        detailFilter = "all";
        editingItemId = null;
        savingItem = false;
        printingOrder = false;

        receivingOrderId = null;
        receivingBusy = false;

        resetHistory();

        const root = context.container;

        if (!root) {
            throw new Error(
                "Deliveries container not found"
            );
        }

        ensureTabs();

        let planPanel;
        import("./planned-deliveries.js").then(module => {
            if (active(context)) planPanel = module.mountPlannedDeliveries(context);
        }).catch(() => {
            const status = root.querySelector("[data-plan-status]");
            if (active(context) && status) status.textContent = "Не удалось загрузить плановые поставки.";
        });

        root.querySelectorAll("[data-supplier]")
            .forEach(node => {
                node.addEventListener(
                    "click",
                    () => {
                        activeSupplier =
                            node.dataset.supplier || "all";
                        updateFilterUI();
                        renderList();
                    },
                    { signal: context.signal }
                );
            });

        root.querySelectorAll("[data-period]")
            .forEach(node => {
                node.addEventListener(
                    "click",
                    () => {
                        activePeriod =
                            node.dataset.period || "week";
                        updateFilterUI();
                        renderList();
                    },
                    { signal: context.signal }
                );
            });

        root.querySelector("#rdDeliveryDate")
            ?.addEventListener(
                "change",
                event => {
                    selectedDate = event.target.value;
                    activePeriod = selectedDate
                        ? "date"
                        : "all";
                    updateFilterUI();
                    renderList();
                },
                { signal: context.signal }
            );

        root.querySelector("#rdRefresh")
            ?.addEventListener(
                "click",
                () => { refresh(); planPanel?.refresh(); },
                { signal: context.signal }
            );

        root.addEventListener(
            "click",
            handleClick,
            { signal: context.signal }
        );

        root.addEventListener(
            "input",
            handleInput,
            { signal: context.signal }
        );

        document.addEventListener(
            "keydown",
            handleKeydown,
            { signal: context.signal }
        );

        updateFilterUI();
        await refresh();

        console.log(
            "[IZAKAZ] Deliveries: receiving/archive ready"
        );
    }

    function cleanup() {
        listVersion++;
        detailVersion++;
        resetHistory();

        clearReceiveModal();

        ctx = null;
        orders = [];
        receipts = new Map();
        currentDetail = null;

        editingItemId = null;
        savingItem = false;
        printingOrder = false;

        receivingOrderId = null;
        receivingBusy = false;
    }

    window.RestaurantPageLoader.register(
        "deliveries",
        { init, cleanup }
    );
})();
