
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Requests
   New Product: validation + duplicate iiko detection
   ========================================================== */

import { $, numberValue } from "./requests-utils.js";

const ALLOWED_UNITS = ["pcs", "kg", "l"];

function requiredText(ctx, selector, label, maxLength) {
  const control = $(ctx, selector);

  if (!control) {
    throw new Error("Поле не найдено: " + label);
  }

  const value = control.value.trim();

  if (!value) {
    throw new Error("Заполните поле: " + label);
  }

  if (value.length > maxLength) {
    throw new Error(
      label + ": максимум " + maxLength + " символов"
    );
  }

  return value;
}

function duplicateError(product, code) {
  const error = new Error(
    "Товар с кодом iiko " + code +
    " уже существует в каталоге"
  );

  error.code = "IZAKAZ_DUPLICATE_IIKO";
  error.productCode = product.iiko_code;
  error.productName = product.name;

  return error;
}

async function checkProductCode(ctx, code) {
  // Escape ILIKE wildcard characters to compare
  // the entered iiko code literally.
  const escaped = code
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_");

  const { data, error } = await ctx.db
    .from("products")
    .select("id,iiko_code,name")
    .ilike("iiko_code", escaped)
    .limit(1);

  if (error) {
    throw new Error(
      "Не удалось проверить код iiko: " +
      error.message
    );
  }

  if (data?.length) {
    throw duplicateError(data[0], code);
  }
}

function validateCategory(ctx, categoryId) {
  if (!categoryId) return null;

  const exists = ctx.categories?.some(
    item => item.id === categoryId
  );

  if (!exists) {
    throw new Error(
      "Выбранная категория товара недоступна"
    );
  }

  return categoryId;
}

export async function prepareNewProduct(ctx) {
  const code = requiredText(
    ctx,
    "#rrProductCode",
    "Код iiko",
    100
  );

  const name = requiredText(
    ctx,
    "#rrProductName",
    "Наименование",
    250
  );

  const unit = $(ctx, "#rrProductUnit").value;

  if (!ALLOWED_UNITS.includes(unit)) {
    throw new Error(
      "Выберите корректную единицу измерения"
    );
  }

  const categoryId = validateCategory(
    ctx,
    $(ctx, "#rrProductCategory").value
  );

  const unitsPerCase = numberValue(
    $(ctx, "#rrProductCase"),
    "Количество в кейсе"
  );

  const unitsPerSleeve = numberValue(
    $(ctx, "#rrProductSleeve"),
    "Количество в сливсе"
  );

  // Duplicate check before inserting into requests.
  await checkProductCode(ctx, code);

  return {
    operation: "create_product",
    iiko_code: code,
    name,
    category_id: categoryId,
    unit,
    units_per_case: unitsPerCase,
    units_per_sleeve: unitsPerSleeve
  };
}
