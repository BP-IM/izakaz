const field = (tag, label, value) => {
    const node = document.createElement(tag);
    if (label !== undefined) node.textContent = label;
    if (value !== undefined) node.value = value;
    return node;
};

function option(value, label) {
    return field("option", label, value);
}

function button(text, action) {
    const element = field("button", text);
    element.type = "button";
    element.className = "rd-refresh";
    element.addEventListener("click", action);
    return element;
}

function labeled(title, input) {
    const label = field("label");
    label.append(field("span", title), input);
    return label;
}

function showError(node, error) {
    node.textContent = error?.code === "PGRST205" || error?.code === "42P01"
        ? "Планирование ещё не включено: требуется SQL-миграция."
        : error?.message || "Не удалось выполнить действие.";
}

let catalogScript;
async function catalogService() {
    if (window.IZAKAZOrdersData) return window.IZAKAZOrdersData;
    catalogScript ??= new Promise((resolve, reject) => {
        const script = field("script");
        script.src = new URL("../orders/services/order-data-service.js", import.meta.url);
        script.onload = () => window.IZAKAZOrdersData
            ? resolve(window.IZAKAZOrdersData) : reject(new Error("Справочник товаров недоступен."));
        script.onerror = () => { script.remove(); reject(new Error("Справочник товаров не загрузился.")); };
        document.head.append(script);
    }).catch(error => { catalogScript = null; throw error; });
    return catalogScript;
}

export function mountPlannedDeliveries(context) {
    const root = context.container.querySelector("#rdPlannedDeliveries");
    if (!root) return null;
    const restaurantId = context.access.restaurant.id;
    const db = context.db;
    const status = root.querySelector("[data-plan-status]");
    const list = root.querySelector("[data-plan-list]");
    const editor = root.querySelector("[data-plan-editor]");
    const add = root.querySelector("[data-plan-add]");
    let catalog;
    let editing = false;
    let busy = false;
    let readVersion = 0;

    async function products() {
        if (!catalog) catalog = await (await catalogService()).loadProducts(db, restaurantId);
        return catalog;
    }

    async function refresh() {
        const version = ++readVersion;
        status.textContent = "Загружаем плановые поставки…";
        const { data, error } = await db.from("planned_deliveries")
            .select("id,supplier,delivery_date,reference,items,status,linked_order_id,updated_at")
            .eq("restaurant_id", restaurantId).order("delivery_date", { ascending: false }).limit(100);
        if (context.signal?.aborted || version !== readVersion) return;
        if (error) { showError(status, error); add.disabled = true; list.replaceChildren(); return; }
        add.disabled = editing;
        status.textContent = (data || []).length === 100 ? "Показано до 100 последних записей." : "";
        list.replaceChildren();
        if (!(data || []).length) list.append(field("p", "Плановых поставок пока нет."));
        const names = new Map((catalog || []).map(p => [String(p.id), p.name]));
        for (const row of data || []) {
            const card = field("article");
            card.className = "rd-plan-card";
            const label = row.status === "cancelled" ? "Отменена"
                : row.linked_order_id ? "Учтена как заказ" : "Ожидается";
            card.append(field("strong", [row.delivery_date, row.supplier, label, row.reference].filter(Boolean).join(" · ")));
            const goods = field("ul");
            for (const item of row.items) goods.append(field("li",
                `${names.get(item.product_id) || "Товар " + item.product_id}: ${item.cases} кор.`));
            card.append(goods);
            if (row.status === "planned" && !row.linked_order_id) {
                const actions = field("div");
                actions.className = "rd-plan-actions";
                actions.append(button("Изменить", () => edit(row)),
                    button("Связать с заказом", () => link(row)),
                    button("Отменить план", () => cancel(row)));
                card.append(actions);
            }
            list.append(card);
        }
    }

    function begin() {
        if (editing || busy) return false;
        editing = true;
        add.disabled = true;
        editor.hidden = false;
        editor.replaceChildren();
        return true;
    }

    function close() {
        if (busy) return;
        editing = false;
        editor.replaceChildren();
        editor.hidden = true;
        add.disabled = false;
    }

    async function change(row, values) {
        const result = row
            ? await db.from("planned_deliveries").update(values)
                .eq("id", row.id).eq("restaurant_id", restaurantId).eq("updated_at", row.updated_at)
                .select("id").maybeSingle()
            : await db.from("planned_deliveries").insert({ ...values, restaurant_id: restaurantId })
                .select("id").single();
        if (result.error) throw result.error;
        if (!result.data) throw new Error("План изменился. Закройте форму, нажмите «Обновить» и повторите.");
    }

    function send(form, errorNode, submit, action) {
        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (busy) return;
            busy = true;
            submit.disabled = true;
            errorNode.textContent = "";
            try {
                await action();
                busy = false;
                close();
                await refresh();
            } catch (error) {
                showError(errorNode, error);
            } finally {
                busy = false;
                submit.disabled = false;
            }
        });
    }

    function formParts(title) {
        const form = field("form");
        form.append(field("h3", title));
        const error = field("p");
        error.setAttribute("role", "alert");
        const submit = field("button", "Сохранить");
        submit.className = "rd-refresh";
        submit.type = "submit";
        return { form, error, submit };
    }

    function finishForm({ form, error, submit }) {
        const actions = field("div");
        actions.className = "rd-plan-actions";
        actions.append(submit, button("Закрыть", close));
        form.append(actions, error);
        editor.replaceChildren(form);
        editor.scrollIntoView({ block: "nearest" });
    }

    async function edit(row = null) {
        if (!begin()) return;
        const loading = field("p", "Загружаем справочник товаров…");
        editor.append(loading);
        try {
            const all = (await products()).filter(p => Number(p.unitsPerCase) > 0);
            if (context.signal?.aborted) return;
            const parts = formParts(row ? "Изменить поставку" : "Запланировать поставку");
            const { form, error, submit } = parts;
            const supplier = field("select");
            supplier.append(option("Cola", "Cola"), option("ABL", "ABL"));
            supplier.value = row?.supplier || "ABL";
            const date = field("input");
            date.type = "date"; date.required = true;
            date.value = row?.delivery_date ||
                new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Almaty", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
            const ref = field("input");
            ref.value = row?.reference || ""; ref.maxLength = 120;
            form.append(labeled("Поставщик", supplier), labeled("Дата поставки", date),
                labeled("Накладная / примечание (необязательно)", ref));
            const lines = field("div");
            lines.className = "rd-plan-lines";
            function addLine(initial) {
                if (lines.children.length >= 200) return;
                const wrap = field("div");
                const product = field("select");
                product.required = true;
                product.append(option("", "Выберите товар"));
                for (const p of all.filter(p => p.supplier === supplier.value)) {
                    product.append(option(String(p.id), [p.code, p.name].filter(Boolean).join(" · ")));
                }
                if (initial?.product_id && !Array.from(product.options).some(o => o.value === initial.product_id)) {
                    product.append(option(initial.product_id, "Товар недоступен: " + initial.product_id));
                }
                product.value = initial?.product_id || "";
                const qty = field("input");
                qty.type = "number"; qty.required = true; qty.min = "1"; qty.max = "100000"; qty.step = "1";
                qty.value = initial?.cases ?? "";
                wrap.append(labeled("Товар", product), labeled("Коробки", qty),
                    button("Убрать", () => { wrap.remove(); if (!lines.children.length) addLine(); }));
                lines.append(wrap);
            }
            if (row) row.items.forEach(addLine); else addLine();
            supplier.addEventListener("change", () => { lines.replaceChildren(); addLine(); });
            form.append(lines, button("+ Товар", () => addLine()));
            send(form, error, submit, async () => {
                const items = Array.from(lines.children, line => ({
                    product_id: line.querySelector("select").value,
                    cases: Number(line.querySelector("input").value)
                }));
                if (new Set(items.map(item => item.product_id)).size !== items.length) {
                    throw new Error("Один товар можно добавить только один раз.");
                }
                // Preserve the saved conversion snapshot when only the header changed.
                const unchanged = row && items.length === row.items.length && items.every(
                    (item, i) => item.product_id === row.items[i].product_id && item.cases === Number(row.items[i].cases)
                );
                const values = { supplier: supplier.value, delivery_date: date.value, reference: ref.value.trim() };
                if (!unchanged || supplier.value !== row?.supplier) values.items = items;
                await change(row, values);
            });
            finishForm(parts);
        } catch (error) {
            showError(loading, error);
            editor.append(button("Закрыть", close));
        }
    }

    async function link(row) {
        if (!begin()) return;
        const loading = field("p", "Загружаем подтверждённые заказы…");
        editor.append(loading);
        try {
            const { data, error } = await db.from("orders").select("id,order_date,confirmed_at")
                .eq("restaurant_id", restaurantId).eq("supplier", row.supplier)
                .eq("delivery_date", row.delivery_date).eq("status", "confirmed").limit(100);
            if (error) throw error;
            if (context.signal?.aborted) return;
            if (!(data || []).length) throw new Error("На эту дату нет подтверждённого заказа этого поставщика.");
            const parts = formParts("Связать план с заказом");
            const select = field("select");
            select.required = true;
            select.append(option("", "Выберите заказ"));
            data.forEach(order => select.append(option(order.id, `Заказ от ${order.order_date} · ${order.id}`)));
            parts.form.append(field("p", "Связывайте только один и тот же приход: после этого прогноз возьмёт количество из заказа."),
                labeled("Подтверждённый заказ", select));
            send(parts.form, parts.error, parts.submit, async () => {
                // Use the original typed ID, including if the database uses a numeric key.
                const order = data.find(item => String(item.id) === select.value);
                if (!order) throw new Error("Выберите заказ.");
                await change(row, { linked_order_id: order.id });
            });
            finishForm(parts);
        } catch (error) {
            showError(loading, error);
            editor.append(button("Закрыть", close));
        }
    }

    function cancel(row) {
        if (!begin()) return;
        const parts = formParts("Отменить план поставки?");
        parts.form.append(field("p", "Запись останется в списке, но исключится из прогноза."));
        parts.submit.textContent = "Подтвердить отмену";
        send(parts.form, parts.error, parts.submit, () => change(row, { status: "cancelled" }));
        finishForm(parts);
    }

    add.addEventListener("click", () => edit(), { signal: context.signal });
    // Catalog failure must not block planning list or older delivery functionality.
    products().then(refresh, refresh).catch(error => showError(status, error));
    return { refresh: () => refresh().catch(error => showError(status, error)) };
}
