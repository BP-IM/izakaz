
/*
 * IZAKAZ v0.3.0
 * Orders — Calculation Data Service
 *
 * Read-only Supabase service.
 *
 * Loads:
 * - Weekly product usage
 * - Product coefficients
 * - Product packaging
 * - Confirmed order candidates
 *
 * IMPORTANT:
 * A confirmed order does NOT prove
 * that its delivery actually arrived.
 *
 * No database writes.
 */

(function () {
  "use strict";

  const WEEKDAYS = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday"
  ];

  const CHUNK_SIZE = 100;

  // ==========================================
  // VALIDATION
  // ==========================================

  function requireDb(db) {
    if (!db || typeof db.from !== "function") {
      throw new Error(
        "CalculationService: Supabase client missing"
      );
    }
  }

  function requireId(value, label) {
    const id = String(value || "").trim();

    if (!id) {
      throw new Error(
        "CalculationService: missing " + label
      );
    }

    return id;
  }

  function requireDate(value, label) {
    if (
      typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
      throw new Error(
        "CalculationService: invalid " + label
      );
    }

    const [y, m, d] = value
      .split("-")
      .map(Number);

    const date = new Date(
      Date.UTC(y, m - 1, d)
    );

    if (
      date.getUTCFullYear() !== y ||
      date.getUTCMonth() !== m - 1 ||
      date.getUTCDate() !== d
    ) {
      throw new Error(
        "CalculationService: invalid " + label
      );
    }

    return value;
  }

  function optionalNumber(value, label) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      return null;
    }

    const number = Number(value);

    if (
      !Number.isFinite(number) ||
      number < 0
    ) {
      throw new Error(
        "CalculationService: invalid " + label
      );
    }

    return number;
  }

  function chunks(items, size = CHUNK_SIZE) {
    const result = [];

    for (
      let i = 0;
      i < items.length;
      i += size
    ) {
      result.push(
        items.slice(i, i + size)
      );
    }

    return result;
  }

  function indexUnique(rows, keyName, tableName) {
    const map = new Map();

    for (const row of rows) {
      const key = row[keyName];

      if (map.has(key)) {
        throw new Error(
          "CalculationService: duplicate " +
          tableName + " record for " + key
        );
      }

      map.set(key, row);
    }

    return map;
  }

  // ==========================================
  // SUPABASE READ
  // ==========================================

  async function fetchByProducts(
    db,
    table,
    columns,
    productIds,
    restaurantId = null
  ) {
    const result = [];

    for (const batch of chunks(productIds)) {
      let query = db
        .from(table)
        .select(columns)
        .in("product_id", batch);

      if (restaurantId) {
        query = query.eq(
          "restaurant_id",
          restaurantId
        );
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(
          table + ": " + error.message
        );
      }

      result.push(...(data || []));
    }

    return result;
  }

  // ==========================================
  // USAGE / COEFFICIENT / PACKAGING
  // ==========================================

  async function loadProductInputs(
    db,
    restaurantId,
    products
  ) {
    requireDb(db);

    const rid = requireId(
      restaurantId,
      "restaurantId"
    );

    if (!Array.isArray(products)) {
      throw new Error(
        "CalculationService: products must be an array"
      );
    }

    const ids = [
      ...new Set(
        products.map(product =>
          requireId(product.id, "product.id")
        )
      )
    ];

    if (!ids.length) {
      return {
        products: [],
        byProductId: new Map(),
        missingUsage: [],
        missingPackaging: []
      };
    }

    const [
      usageRows,
      coefficientRows,
      packagingRows
    ] = await Promise.all([
      fetchByProducts(
        db,
        "product_weekly_usage",
        "product_id,monday,tuesday," +
        "wednesday,thursday,friday," +
        "saturday,sunday",
        ids,
        rid
      ),

      fetchByProducts(
        db,
        "product_usage_coefficients",
        "product_id,coefficient",
        ids,
        rid
      ),

      fetchByProducts(
        db,
        "product_packaging",
        "product_id,units_per_case," +
        "units_per_sleeve",
        ids
      )
    ]);

    const usageMap = indexUnique(
      usageRows,
      "product_id",
      "product_weekly_usage"
    );

    const coefficientMap = indexUnique(
      coefficientRows,
      "product_id",
      "product_usage_coefficients"
    );

    const packagingMap = indexUnique(
      packagingRows,
      "product_id",
      "product_packaging"
    );

    const missingUsage = [];
    const missingPackaging = [];

    const result = products.map(product => {
      const usageRow = usageMap.get(
        product.id
      );

      const coefficientRow =
        coefficientMap.get(product.id);

      const packagingRow =
        packagingMap.get(product.id);

      const weeklyUsage = {};
      const missingDays = [];

      for (const day of WEEKDAYS) {
        const value = usageRow?.[day];

        weeklyUsage[day] = optionalNumber(
          value,
          "usage " + product.id + " " + day
        );

        if (weeklyUsage[day] === null) {
          missingDays.push(day);
        }
      }

      const coefficient = optionalNumber(
        coefficientRow?.coefficient ?? 1,
        "coefficient " + product.id
      );

      const unitsPerCase = optionalNumber(
        packagingRow?.units_per_case,
        "units_per_case " + product.id
      );

      const unitsPerSleeve = optionalNumber(
        packagingRow?.units_per_sleeve,
        "units_per_sleeve " + product.id
      );

      const hasUsage =
        Boolean(usageRow) &&
        missingDays.length === 0;

      if (!hasUsage) {
        missingUsage.push({
          productId: product.id,
          name: product.name,
          missingDays
        });
      }

      if (
        unitsPerCase === null ||
        unitsPerCase <= 0
      ) {
        missingPackaging.push({
          productId: product.id,
          name: product.name
        });
      }

      return {
        productId: product.id,
        name: product.name,
        code: product.code,
        unit: product.unit,

        weeklyUsage,
        hasUsage,
        missingDays,

        coefficient,

        unitsPerCase,
        unitsPerSleeve
      };
    });

    return {
      products: result,

      byProductId: new Map(
        result.map(item => [
          item.productId,
          item
        ])
      ),

      missingUsage,
      missingPackaging
    };
  }

  // ==========================================
  // CONFIRMED ORDER CANDIDATES
  // ==========================================

  async function loadConfirmedOrders(
    db,
    {
      restaurantId,
      supplier,
      fromDate,
      toDate
    }
  ) {
    requireDb(db);

    const rid = requireId(
      restaurantId,
      "restaurantId"
    );

    requireDate(fromDate, "fromDate");
    requireDate(toDate, "toDate");

    if (fromDate > toDate) {
      throw new Error(
        "CalculationService: invalid date range"
      );
    }

    if (
      supplier !== "Cola" &&
      supplier !== "ABL"
    ) {
      throw new Error(
        "CalculationService: invalid supplier"
      );
    }

    const { data: orders, error } =
      await db
        .from("orders")
        .select(
          "id,order_date,delivery_date," +
          "status,confirmed_at"
        )
        .eq("restaurant_id", rid)
        .eq("supplier", supplier)
        .eq("status", "confirmed")
        .gte("delivery_date", fromDate)
        .lte("delivery_date", toDate)
        .order("delivery_date")
        .limit(1000);

    if (error) {
      throw new Error(
        "orders: " + error.message
      );
    }

    if (!orders?.length) {
      return [];
    }

    if (orders.length === 1000) {
      throw new Error(
        "CalculationService: too many orders"
      );
    }

    const orderIds = orders.map(
      order => order.id
    );

    const items = [];

    for (const batch of chunks(orderIds)) {
      const { data, error: itemsError } =
        await db
          .from("order_items")
          .select(
            "order_id,product_id," +
            "final_packages," +
            "package_size_snapshot," +
            "order_unit"
          )
          .in("order_id", batch)
          .limit(1000);

      if (itemsError) {
        throw new Error(
          "order_items: " +
          itemsError.message
        );
      }

      if ((data || []).length === 1000) {
        throw new Error(
          "CalculationService: too many order items"
        );
      }

      items.push(...(data || []));
    }

    const itemsByOrder = new Map();

    for (const item of items) {
      if (!itemsByOrder.has(item.order_id)) {
        itemsByOrder.set(
          item.order_id,
          []
        );
      }

      const packages = optionalNumber(
        item.final_packages,
        "final_packages"
      );

      const packageSize = optionalNumber(
        item.package_size_snapshot,
        "package_size_snapshot"
      );

      itemsByOrder.get(item.order_id).push({
        productId: item.product_id,
        finalPackages: packages,
        packageSize,
        orderUnit: item.order_unit,

        orderedUnits:
          packages !== null &&
          packageSize !== null
            ? packages * packageSize
            : null
      });
    }

    return orders.map(order => ({
      orderId: order.id,
      orderDate: order.order_date,
      deliveryDate: order.delivery_date,

      status: order.status,
      confirmedAt: order.confirmed_at,

      items:
        itemsByOrder.get(order.id) || [],

      // IMPORTANT:
      // Confirmation is not proof
      // of physical delivery.
      arrivalVerified: false,
      eligibleForForecast: false
    }));
  }


// ==========================================
// CONFIRMED DELIVERIES FOR FORECAST
// ==========================================

    async function loadPlannedDeliveries(db, { restaurantId, supplier, fromDate, toDate }) {
        const { data, error } = await db.from("planned_deliveries")
            .select("id,delivery_date,items")
            .eq("restaurant_id", restaurantId).eq("supplier", supplier)
            .eq("status", "planned").is("linked_order_id", null)
            .gte("delivery_date", fromDate).lte("delivery_date", toDate)
            .order("delivery_date").limit(1000);
        // The old installation can continue calculating until the migration is applied.
        if (error?.code === "42P01" || error?.code === "PGRST205") return [];
        if (error) throw new Error("Планы поставок: " + error.message);
        if ((data || []).length === 1000) throw new Error("Слишком много планов поставок.");
        return (data || []).map(row => ({
            orderId: row.id, deliveryDate: row.delivery_date, source: "manual_plan",
            items: row.items.map(item => ({
                productId: item.product_id, orderUnit: "case",
                orderedUnits: Number(item.cases) * Number(item.units_per_case)
            }))
        }));
    }

    function buildForecastDeliveries(
        confirmedOrders,
        countDate,
        todayDeliveryIncluded,
        products,
        plannedDeliveries = []
    ) {
        const candidates = [...confirmedOrders, ...plannedDeliveries];
        const todayOrders = candidates.filter(
        order => order.deliveryDate === countDate
        );

        if (todayDeliveryIncluded === false && !todayOrders.length) {
        throw new Error(
            "Выбрано «Не учитывать», но на " +
            countDate +
            " нет подтверждённого заказа или плана поставки. " +
            "Проверьте поставку."
        );
        }

        const productsById = new Map(products.map(product => [String(product.id), product.id]));

        // Do not merge different arrival dates: each delivery becomes
        // available on the following day in the forecast calculator.
        const totals = new Map();

        for (const order of candidates) {
        // Earlier deliveries are already represented by counted stock.
        if (order.deliveryDate < countDate) {
            continue;
        }

        // A count-day delivery is extra stock only when the user says it
        // was not included in the count. Later confirmed orders are pending
        // deliveries and must always participate in the forecast.
        if (
            order.deliveryDate === countDate &&
            todayDeliveryIncluded !== false
        ) {
            continue;
        }

        for (const item of order.items) {
            if (!productsById.has(String(item.productId))) {
            continue;
            }

            if (item.orderUnit !== "case") {
            throw new Error(
                "Поставка содержит неподдерживаемую " +
                "единицу заказа: " + item.productId
            );
            }

            const quantity = item.orderedUnits;

            if (
            quantity === null ||
            !Number.isFinite(quantity) ||
            quantity < 0
            ) {
            throw new Error(
                "Не указано количество в заказе " +
                order.orderId +
                ", товар " +
                item.productId
            );
            }

            const source = order.source || "confirmed_order";
            const key = item.productId + "|" + order.deliveryDate + "|" + source;
            const total = totals.get(key) || {
            productId: productsById.get(String(item.productId)),
            deliveryDate: order.deliveryDate,
            source,
            quantity: 0
            };

            total.quantity += quantity;
            totals.set(key, total);
        }
        }

        return Array.from(totals.values()).map(item => ({
        ...item,
        includedInStock: false
        })).filter(item => item.quantity > 0);
    }

    // Compatibility helper for callers interested only in count-day stock.
    function buildCountDayDeliveries(
        confirmedOrders,
        countDate,
        todayDeliveryIncluded,
        products
    ) {
        return buildForecastDeliveries(
        confirmedOrders,
        countDate,
        todayDeliveryIncluded,
        products
        ).filter(item => item.deliveryDate === countDate);
    }


  // ==========================================
  // COMBINED LOAD
  // ==========================================

    async function loadCalculationData(
            db,
            {
            restaurantId,
            supplier,
            products,
            fromDate,
            toDate,
            todayDeliveryIncluded = null
            }
        ) {
            const filters = { restaurantId, supplier, fromDate, toDate };
            const [productInputs, confirmedOrders, plannedDeliveries] = await Promise.all([
                loadProductInputs(db, restaurantId, products),
                loadConfirmedOrders(db, filters),
                loadPlannedDeliveries(db, filters)
            ]);

            const forecastDeliveries =
            buildForecastDeliveries(
                confirmedOrders,
                fromDate,
                todayDeliveryIncluded,
                products,
                plannedDeliveries
            );

            return {
            ...productInputs,
            confirmedOrders,
            forecastDeliveries
            };
    }


  // ==========================================
  // EXPORT
  // ==========================================

    window.IZAKAZOrdersCalculationService =
    Object.freeze({
      loadProductInputs,
      loadConfirmedOrders,
      loadPlannedDeliveries,
      loadCalculationData,
      buildCountDayDeliveries,
      buildForecastDeliveries
    });
})();
