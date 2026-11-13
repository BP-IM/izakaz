
/*
 * IZAKAZ v0.3.0
 * Orders — Data Service
 *
 * Loads:
 * - Restaurant delivery schedules
 * - Active restaurant products
 * - Product categories
 * - Packaging information
 *
 * Read-only. No Supabase writes.
 */

(function () {
  "use strict";

  const SUPPLIERS = ["Cola", "ABL"];
  const PAGE_SIZE = 500;
  const ID_BATCH = 120;

  function normalizeSupplier(value) {
    return String(value ?? "")
      .trim()
      .toLowerCase();
  }

  function isSupportedSupplier(value) {
    return SUPPLIERS.some(
      supplier =>
        normalizeSupplier(supplier) ===
        normalizeSupplier(value)
    );
  }

  function canonicalSupplier(value) {
    return normalizeSupplier(value) === "cola"
      ? "Cola"
      : normalizeSupplier(value) === "abl"
        ? "ABL"
        : null;
  }

  function requireContext(db, restaurantId) {
    if (!db || typeof db.from !== "function") {
      throw new Error(
        "OrderDataService: Supabase недоступен"
      );
    }

    if (!restaurantId) {
      throw new Error(
        "OrderDataService: ресторан не определён"
      );
    }
  }

  async function fetchAll(
    db,
    table,
    columns,
    configure
  ) {
    const result = [];

    for (
      let offset = 0;
      ;
      offset += PAGE_SIZE
    ) {
      let query = db
        .from(table)
        .select(columns)
        .range(
          offset,
          offset + PAGE_SIZE - 1
        );

      if (configure) {
        query = configure(query);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(
          `${table}: ${error.message}`
        );
      }

      const rows = data || [];

      result.push(...rows);

      if (rows.length < PAGE_SIZE) {
        break;
      }
    }

    return result;
  }

  async function fetchByIds(
    db,
    table,
    columns,
    ids,
    idColumn = "id"
  ) {
    const uniqueIds = [
      ...new Set((ids || []).filter(Boolean))
    ];

    if (!uniqueIds.length) {
      return [];
    }

    const result = [];

    for (
      let index = 0;
      index < uniqueIds.length;
      index += ID_BATCH
    ) {
      const chunk = uniqueIds.slice(
        index,
        index + ID_BATCH
      );

      const rows = await fetchAll(
        db,
        table,
        columns,
        query => query
          .in(idColumn, chunk)
          .order(idColumn)
      );

      result.push(...rows);
    }

    return result;
  }

  async function loadSchedules(
    db,
    restaurantId
  ) {
    requireContext(db, restaurantId);

    return fetchAll(
      db,
      "delivery_schedules",
      "id,supplier,order_day,delivery_day",
      query => query
        .eq("restaurant_id", restaurantId)
        .order("order_day")
        .order("id")
    );
  }

  async function loadProducts(
    db,
    restaurantId
  ) {
    requireContext(db, restaurantId);

    const assignments = await fetchAll(
      db,
      "restaurant_products",
      "product_id,is_active",
      query => query
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .order("product_id")
    );

    const productIds = assignments
      .map(row => row.product_id)
      .filter(Boolean);

    if (!productIds.length) {
      return [];
    }

    const products = await fetchByIds(
      db,
      "products",
      "id,iiko_code,name,unit,category_id,is_active,supplier",
      productIds
    );

    const activeProducts = products.filter(
      product =>
        product.is_active === true &&
        isSupportedSupplier(product.supplier)
    );

    if (!activeProducts.length) {
      return [];
    }

    const categoryIds = activeProducts
      .map(product => product.category_id)
      .filter(Boolean);

    const [
      categories,
      packaging
    ] = await Promise.all([
      fetchByIds(
        db,
        "product_categories",
        "id,name,sort_order",
        categoryIds
      ),

      fetchByIds(
        db,
        "product_packaging",
        "product_id,units_per_case,units_per_sleeve",
        activeProducts.map(
          product => product.id
        ),
        "product_id"
      )
    ]);

    const categoryMap = new Map(
      categories.map(row => [
        row.id,
        row
      ])
    );

    const packagingMap = new Map(
      packaging.map(row => [
        row.product_id,
        row
      ])
    );

    return activeProducts
      .map(product => {
        const category = categoryMap.get(
          product.category_id
        );

        const pack = packagingMap.get(
          product.id
        );

        return {
          id: product.id,
          name: product.name,
          code: product.iiko_code,
          unit: product.unit || "pcs",

          supplier: canonicalSupplier(
            product.supplier
          ),

          categoryId:
            product.category_id || null,

          categoryName:
            category?.name || "Без категории",

          categorySort:
            Number(category?.sort_order ?? 9999),

          unitsPerCase:
            pack?.units_per_case ?? null,

          unitsPerSleeve:
            pack?.units_per_sleeve ?? null
        };
      })
      .sort((a, b) =>
        a.name.localeCompare(b.name, "ru")
      );
  }

  async function loadRestaurantData(
    db,
    restaurantId
  ) {
    requireContext(db, restaurantId);

    const [schedules, products] =
      await Promise.all([
        loadSchedules(db, restaurantId),
        loadProducts(db, restaurantId)
      ]);

    return {
      schedules,
      products
    };
  }

  window.IZAKAZOrdersData = Object.freeze({
    loadSchedules,
    loadProducts,
    loadRestaurantData
  });
})();
