
/*
 * IZAKAZ v0.3.0
 * Orders — Quantity Utilities
 *
 * Stock counting:
 * Cases + Sleeves + Individual Units
 *
 * Pure calculations. No Supabase calls.
 */

(function () {
  "use strict";

  const FIELDS = [
    "cases",
    "sleeves",
    "units"
  ];

  function emptyValues() {
    return {
      cases: "",
      sleeves: "",
      units: ""
    };
  }

  function normalizeInput(value) {
    if (value === null || value === undefined) {
      return "";
    }

    return String(value)
      .trim()
      .replace(",", ".");
  }

  function isCounted(values) {
    return FIELDS.some(field =>
      normalizeInput(values?.[field]) !== ""
    );
  }

  function parseNumber(value) {
    const text = normalizeInput(value);

    if (text === "") {
      return 0;
    }

    if (!/^\d+(?:\.\d+)?$/.test(text)) {
      return NaN;
    }

    return Number(text);
  }

  function validateField(
    field,
    value,
    unit = "pcs"
  ) {
    if (!FIELDS.includes(field)) {
      return {
        valid: false,
        message: "Неизвестное поле"
      };
    }

    const text = normalizeInput(value);

    if (text === "") {
      return {
        valid: true,
        message: ""
      };
    }

    const number = parseNumber(text);

    if (!Number.isFinite(number) || number < 0) {
      return {
        valid: false,
        message: "Введите число от 0 и выше"
      };
    }

    const integerRequired =
      field === "cases" ||
      field === "sleeves" ||
      String(unit).toLowerCase() === "pcs";

    if (
      integerRequired &&
      !Number.isInteger(number)
    ) {
      return {
        valid: false,
        message: "Введите целое число"
      };
    }

    return {
      valid: true,
      message: ""
    };
  }

  function validateStock(product, values) {
    for (const field of FIELDS) {
      const validation = validateField(
        field,
        values?.[field],
        product.unit
      );

      if (!validation.valid) {
        return {
          valid: false,
          field,
          message: validation.message
        };
      }
    }

    const cases = parseNumber(values?.cases);
    const sleeves = parseNumber(values?.sleeves);

    if (
      cases > 0 &&
      !(Number(product.unitsPerCase) > 0)
    ) {
      return {
        valid: false,
        field: "cases",
        message: "Не задан размер кейса"
      };
    }

    if (
      sleeves > 0 &&
      !(Number(product.unitsPerSleeve) > 0)
    ) {
      return {
        valid: false,
        field: "sleeves",
        message: "Не задан размер сливса"
      };
    }

    return {
      valid: true,
      field: null,
      message: ""
    };
  }

  function calculateTotal(product, values) {
    const validation = validateStock(
      product,
      values
    );

    if (!validation.valid) {
      return null;
    }

    if (!isCounted(values)) {
      return null;
    }

    const cases = parseNumber(values.cases);
    const sleeves = parseNumber(values.sleeves);
    const units = parseNumber(values.units);

    const unitsPerCase =
      Number(product.unitsPerCase) || 0;

    const unitsPerSleeve =
      Number(product.unitsPerSleeve) || 0;

    return (
      cases * unitsPerCase +
      sleeves * unitsPerSleeve +
      units
    );
  }

  function formatQuantity(number) {
    if (
      number === null ||
      number === undefined ||
      !Number.isFinite(Number(number))
    ) {
      return "—";
    }

    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 4
    }).format(number);
  }

  function getProgress(products, valuesMap) {
    const list = products || [];

    let completed = 0;

    for (const product of list) {
      const values = valuesMap.get(product.id);

      if (
        isCounted(values) &&
        validateStock(product, values).valid
      ) {
        completed++;
      }
    }

    return {
      completed,
      total: list.length,
      complete:
        list.length > 0 &&
        completed === list.length
    };
  }

  function toStockPayload(product, values) {
    const validation = validateStock(
      product,
      values
    );

    if (!validation.valid) {
      throw new Error(
        `${product.name}: ${validation.message}`
      );
    }

    const read = field => {
      const value = normalizeInput(
        values?.[field]
      );

      return value === ""
        ? null
        : Number(value);
    };

    return {
      product_id: product.id,
      stock_cases: read("cases"),
      stock_sleeves: read("sleeves"),
      stock_units: read("units"),

      units_per_case:
        product.unitsPerCase ?? null,

      units_per_sleeve:
        product.unitsPerSleeve ?? null
    };
  }

  window.IZAKAZOrdersQuantity = Object.freeze({
    FIELDS,
    emptyValues,
    normalizeInput,
    isCounted,
    parseNumber,
    validateField,
    validateStock,
    calculateTotal,
    formatQuantity,
    getProgress,
    toStockPayload
  });
})();
