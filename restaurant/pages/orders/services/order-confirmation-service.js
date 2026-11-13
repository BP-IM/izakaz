/* IZAKAZ v0.3.0 — Orders confirmation (Supabase authoritative). */
(function () {
  "use strict";

  function check(result, table) {
    if (result.error) throw new Error(table + ": " + result.error.message);
    return result.data;
  }

  async function getStockCount(db, restaurantId, supplier, countDate) {
    const data = check(await db.from("stock_counts")
      .select("id,revision,today_delivery_included")
      .eq("restaurant_id", restaurantId)
      .eq("supplier", supplier)
      .eq("count_date", countDate)
      .maybeSingle(), "stock_counts");
    if (!data) throw new Error("Сохранённый подсчёт остатков не найден");
    if (!Number.isSafeInteger(Number(data.revision))) {
      throw new Error("Некорректная ревизия подсчёта остатков");
    }
    return data;
  }

  async function findOrder(db, stockCountId, deliveryDate) {
    return check(await db.from("orders")
      .select("id,status,delivery_date,confirmed_at")
      .eq("stock_count_id", stockCountId)
      .eq("delivery_date", deliveryDate)
      .maybeSingle(), "orders");
  }


    async function loadConfirmedDetails(db, orderId) {
      const order = check(
        await db
          .from("orders")
          .select(
            "id,status,supplier,order_date," +
            "delivery_date,confirmed_at"
          )
          .eq("id", orderId)
          .single(),
        "orders"
      );

      if (!order || order.status !== "confirmed") {
        throw new Error(
          "Подтверждённый заказ не найден"
        );
      }

      const items = check(
        await db
          .from("order_items")
          .select(
            "id,product_id,product_name_snapshot," +
            "iiko_code_snapshot,unit_snapshot," +
            "order_unit,final_packages," +
            "package_size_snapshot,recommended_packages"
          )
          .eq("order_id", orderId)
          .order("product_name_snapshot", {
            ascending: true
          })
          .limit(1000),
        "order_items"
      ) || [];

      if (items.length === 1000) {
        throw new Error(
          "Слишком много позиций заказа"
        );
      }

      const summary = {
        total: items.length,
        positions: 0,
        packages: 0,
        changes: 0
      };

      for (const item of items) {
        const quantity = Number(item.final_packages);

        if (
          !Number.isSafeInteger(quantity) ||
          quantity < 0
        ) {
          throw new Error(
            "Некорректное количество: " +
            item.product_name_snapshot
          );
        }

        summary.packages += quantity;

        if (quantity > 0) {
          summary.positions++;
        }

        if (
          item.recommended_packages !== null &&
          quantity !== Number(item.recommended_packages)
        ) {
          summary.changes++;
        }
      }

      return {
        order,
        items,
        summary
      };
    }


  function getFinalCases(calculation, productId, recommendedCases) {
    if (calculation.finalCases.has(productId)) {
      return calculation.finalCases.get(productId);
    }
    return recommendedCases;
  }

  function readSummary(calculation) {
    if (!calculation || calculation.errors.length) {
      throw new Error("Расчёт не завершён для всех товаров");
    }
    if (!calculation.results.length) throw new Error("Нет товаров");
    let packages = 0, positions = 0, changes = 0;
    for (const item of calculation.results) {
      const cases = getFinalCases(calculation, item.product.id, item.recommendedCases);
      if (!Number.isSafeInteger(cases) || cases < 0) {
        throw new Error("Проверьте количество CASE: " + item.product.name);
      }
      if (!(Number(item.input.unitsPerCase) > 0)) {
        throw new Error("Нет размера CASE: " + item.product.name);
      }
      packages += cases;
      if (cases > 0) positions++;
      if (cases !== item.recommendedCases) changes++;
    }
    return { total: calculation.results.length, positions, packages, changes };
  }

  function buildItems(calculation) {
    readSummary(calculation);
    return calculation.results.map(item => {
      const { product, input, forecast } = item;
      const finalCases = getFinalCases(calculation, product.id, item.recommendedCases);
      // Snapshot is a historical explanation. The database must independently
      // validate trusted values before this can be used in production.
      return {
        product_id: product.id,
        product_name_snapshot: product.name,
        iiko_code_snapshot: product.code || "",
        unit_snapshot: product.unit || "шт",
        base_usage_snapshot: input.weeklyUsage,
        coefficient_snapshot: input.coefficient,
        packaging_snapshot: {
          units_per_case: input.unitsPerCase,
          units_per_sleeve: input.unitsPerSleeve
        },
        calculation_snapshot: {
          count_date: calculation.coverage.countDate,
          delivery_date: calculation.coverage.deliveryDate,
          coverage_end: calculation.coverage.coverageEnd,
          initial_stock: forecast.initialStock,
          total_usage: forecast.totalUsage,
          total_incoming: forecast.totalIncoming,
          final_balance: forecast.finalBalance,
          days: forecast.days
        },
        required_units: Math.max(0, Number(forecast.requiredUnits)),
        projected_stock_units: Number(forecast.finalBalance),
        recommended_units: Math.max(0, Number(forecast.requiredUnits)),
        order_unit: "case",
        package_size_snapshot: input.unitsPerCase,
        recommended_packages: item.recommendedCases,
        final_packages: finalCases
      };
    });
  }

  async function confirm(db, { stockCount, expectedRevision, calculation }) {
    const items = buildItems(calculation);
    const { data, error } = await db.rpc("create_and_confirm_order", {
      p_stock_count_id: stockCount.id,
      p_expected_revision: expectedRevision,
      p_delivery_date: calculation.coverage.deliveryDate,
      p_coverage_end: calculation.coverage.coverageEnd,
      p_items: items
    });
    if (error) throw new Error(error.message);
    if (!data?.success || !data.order_id || data.status !== "confirmed") {
      throw new Error("Сервер не подтвердил сохранение заказа");
    }
    return data;
  }

  window.IZAKAZOrdersConfirmationService = Object.freeze({
    getStockCount,
    findOrder,
    loadConfirmedDetails,
    readSummary,
    buildItems,
    confirm
  });
})();
