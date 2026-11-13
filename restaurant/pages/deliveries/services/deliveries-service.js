
/*
 * IZAKAZ v0.3.0
 * Deliveries — Data Service
 * Stage 3: Orders list + order details
 * Read-only.
 */

(function () {
    "use strict";

    const PAGE_SIZE = 500;
    const ID_BATCH = 100;

    function requireContext(db, restaurantId) {
        if (!db || typeof db.from !== "function") {
            throw new Error("База данных недоступна");
        }

        if (!restaurantId) {
            throw new Error("Ресторан не определён");
        }
    }

    async function fetchOrders(db, restaurantId) {
        const result = [];

        for (let offset = 0; ; offset += PAGE_SIZE) {
            const { data, error } = await db
                .from("orders")
                .select(
                    "id,restaurant_id,supplier,order_date," +
                    "delivery_date,status,confirmed_at," +
                    "created_at,updated_at"
                )
                .eq("restaurant_id", restaurantId)
                .eq("status", "confirmed")
                .order("delivery_date", {
                    ascending: false
                })
                .order("id", {
                    ascending: false
                })
                .range(offset, offset + PAGE_SIZE - 1);

            if (error) {
                throw new Error(
                    "Ошибка загрузки заказов: " +
                    error.message
                );
            }

            const rows = data || [];
            result.push(...rows);

            if (rows.length < PAGE_SIZE) break;
        }

        return result;
    }

    async function fetchItems(db, orderIds) {
        if (!orderIds.length) return [];

        const result = [];

        for (
            let index = 0;
            index < orderIds.length;
            index += ID_BATCH
        ) {
            const ids = orderIds.slice(
                index,
                index + ID_BATCH
            );

            for (
                let offset = 0;
                ;
                offset += PAGE_SIZE
            ) {
                const { data, error } = await db
                    .from("order_items")
                    .select(
                        "id,order_id,product_id," +
                        "product_name_snapshot," +
                        "iiko_code_snapshot," +
                        "unit_snapshot," +
                        "order_unit," +
                        "package_size_snapshot," +
                        "recommended_packages," +
                        "final_packages"
                    )
                    .in("order_id", ids)
                    .order("id")
                    .range(offset, offset + PAGE_SIZE - 1);

                if (error) {
                    throw new Error(
                        "Ошибка загрузки товаров: " +
                        error.message
                    );
                }

                const rows = data || [];
                result.push(...rows);

                if (rows.length < PAGE_SIZE) break;
            }
        }

        return result;
    }

    function summarize(orders, items) {
        const itemsByOrder = new Map();

        for (const item of items) {
            if (!itemsByOrder.has(item.order_id)) {
                itemsByOrder.set(item.order_id, []);
            }

            itemsByOrder.get(item.order_id).push(item);
        }

        return orders.map(order => {
            const rows = itemsByOrder.get(order.id) || [];

            const quantities = {
                case: 0,
                sleeve: 0,
                unit: 0
            };

            for (const item of rows) {
                const unit = String(
                    item.order_unit || ""
                ).toLowerCase();

                const quantity = Number(
                    item.final_packages || 0
                );

                if (Object.prototype.hasOwnProperty.call(
                    quantities, unit
                )) {
                    quantities[unit] += quantity;
                }
            }

            return {
                ...order,
                itemsCount: rows.length,
                positions: rows.filter(
                    item => Number(item.final_packages) > 0
                ).length,
                quantities
            };
        });
    }

    async function loadConfirmedOrders(db, restaurantId) {
        requireContext(db, restaurantId);

        const orders = await fetchOrders(db, restaurantId);

        if (!orders.length) return [];

        const items = await fetchItems(
            db,
            orders.map(order => order.id)
        );

        return summarize(orders, items);
    }

    async function loadOrderDetails(
        db,
        restaurantId,
        orderId
    ) {
        requireContext(db, restaurantId);

        if (!orderId) {
            throw new Error("ID заказа не указан");
        }

        const { data: order, error } = await db
            .from("orders")
            .select(
                "id,restaurant_id,supplier,order_date," +
                "delivery_date,status,confirmed_at," +
                "created_at,updated_at"
            )
            .eq("id", orderId)
            .eq("restaurant_id", restaurantId)
            .eq("status", "confirmed")
            .single();

        if (error || !order) {
            throw new Error(
                "Заказ не найден или нет доступа"
            );
        }

        const items = await fetchItems(db, [orderId]);

        items.sort((a, b) =>
            String(a.product_name_snapshot || "")
                .localeCompare(
                    String(b.product_name_snapshot || ""),
                    "ru",
                    { numeric: true }
                )
        );

        const summary = summarize([order], items)[0];

        return {
            order: summary,
            items
        };
    }

    
    async function updateOrderItem(
        db,
        orderItemId,
        newPackages,
        reason = null
    ) {
        if (!db || typeof db.rpc !== "function") {
            throw new Error("База данных недоступна");
        }

        if (!orderItemId) {
            throw new Error("Товар заказа не указан");
        }

        if (
            !Number.isSafeInteger(newPackages) ||
            newPackages < 0
        ) {
            throw new Error(
                "Количество должно быть целым числом от 0"
            );
        }

        const { data, error } = await db.rpc(
            "update_confirmed_order",
            {
                p_order_item_id: orderItemId,
                p_new_packages: newPackages,
                p_reason: reason
            }
        );

        if (error) {
            throw new Error(
                "Не удалось сохранить изменение: " +
                error.message
            );
        }

        if (!data?.success) {
            throw new Error(
                "Сервер не подтвердил изменение"
            );
        }

        return data;
    }


    async function loadOrderHistory(
        db,
        restaurantId,
        orderId
    ) {
        requireContext(db, restaurantId);

        if (!orderId) {
            throw new Error("ID заказа не указан");
        }

        // Проверяем принадлежность заказа ресторану
        const { data: order, error: orderError } =
            await db
                .from("orders")
                .select("id")
                .eq("id", orderId)
                .eq("restaurant_id", restaurantId)
                .eq("status", "confirmed")
                .single();

        if (orderError || !order) {
            throw new Error(
                "Заказ не найден или нет доступа"
            );
        }

        // Получаем товары заказа
        const items = await fetchItems(db, [orderId]);

        if (!items.length) return [];

        const itemMap = new Map(
            items.map(item => [item.id, item])
        );

        const changes = [];

        // Загружаем историю пакетами
        for (let i = 0; i < items.length; i += ID_BATCH) {
            const ids = items
                .slice(i, i + ID_BATCH)
                .map(item => item.id);

            for (
                let offset = 0;
                ;
                offset += PAGE_SIZE
            ) {
                const { data, error } = await db
                    .from("order_item_changes")
                    .select(
                        "id,order_item_id,old_packages," +
                        "new_packages,changed_by," +
                        "changed_at,reason"
                    )
                    .in("order_item_id", ids)
                    .order("changed_at", {
                        ascending: false
                    })
                    .range(
                        offset,
                        offset + PAGE_SIZE - 1
                    );

                if (error) {
                    throw new Error(
                        "Ошибка загрузки истории: " +
                        error.message
                    );
                }

                changes.push(...(data || []));

                if ((data || []).length < PAGE_SIZE) {
                    break;
                }
            }
        }

        // Имена сотрудников (если доступны)
        const userIds = [
            ...new Set(
                changes.map(row => row.changed_by)
                    .filter(Boolean)
            )
        ];

        const names = new Map();

        for (let i = 0; i < userIds.length; i += ID_BATCH) {
            const ids = userIds.slice(i, i + ID_BATCH);

            const { data, error } = await db
                .from("profiles")
                .select("id,full_name")
                .in("id", ids);

            // Недоступные profiles не блокируют историю
            if (!error) {
                for (const user of data || []) {
                    names.set(user.id, user.full_name);
                }
            }
        }

        return changes
            .map(change => {
                const item = itemMap.get(
                    change.order_item_id
                );

                return {
                    ...change,
                    productName:
                        item?.product_name_snapshot ||
                        "Неизвестный товар",
                    productCode:
                        item?.iiko_code_snapshot || "",
                    orderUnit:
                        item?.order_unit || "case",
                    employeeName:
                        names.get(change.changed_by) ||
                        null
                };
            })
            .sort((a, b) =>
                new Date(b.changed_at) -
                new Date(a.changed_at)
            );
    }


    // =========================================
    // DELIVERY RECEIVING / ARCHIVE
    // =========================================

    async function loadDeliveryReceipts(db, restaurantId) {
        requireContext(db, restaurantId);

        const result = [];

        for (let offset = 0; ; offset += PAGE_SIZE) {
            const { data, error } = await db
                .from("delivery_receipts")
                .select(
                    "id,order_id,restaurant_id," +
                    "received_by,received_at"
                )
                .eq("restaurant_id", restaurantId)
                .order("received_at", {
                    ascending: false
                })
                .range(
                    offset,
                    offset + PAGE_SIZE - 1
                );

            if (error) {
                throw new Error(
                    "Ошибка загрузки архива: " +
                    error.message
                );
            }

            const rows = data || [];
            result.push(...rows);

            if (rows.length < PAGE_SIZE) break;
        }

        return result;
    }

    async function receiveDelivery(db, orderId) {
        if (!db || typeof db.rpc !== "function") {
            throw new Error("Supabase недоступен");
        }

        if (!orderId) {
            throw new Error("Не указан ID поставки");
        }

        const { data, error } = await db.rpc(
            "receive_delivery",
            {
                p_order_id: orderId
            }
        );

        if (error) {
            throw new Error(
                "Ошибка приёмки: " + error.message
            );
        }

        if (!data?.success) {
            throw new Error(
                "Сервер не подтвердил получение поставки"
            );
        }

        return data;
    }

    async function loadDeliveryReceipt(
        db,
        restaurantId,
        orderId
    ) {
        requireContext(db, restaurantId);

        const { data, error } = await db
            .from("delivery_receipts")
            .select(
                "id,order_id,restaurant_id," +
                "received_by,received_at"
            )
            .eq("restaurant_id", restaurantId)
            .eq("order_id", orderId)
            .maybeSingle();

        if (error) {
            throw new Error(
                "Ошибка проверки поставки: " +
                error.message
            );
        }

        return data || null;
    }


    window.IZAKAZDeliveriesService = Object.freeze({
        loadConfirmedOrders,
        loadOrderDetails,
        updateOrderItem,
        loadOrderHistory,
        loadDeliveryReceipts,
        loadDeliveryReceipt,
        receiveDelivery
    });

})();
