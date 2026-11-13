
/* ==========================================================
   IZAKAZ v0.3.0
   Smart Import — Product Matcher
   Match ONLY by iiko_code
   ========================================================== */

export function normalizeIikoCode(value) {
  return String(value ?? "")
    .replace(/\u00A0/g, " ")
    .trim();
}

export function createProductMatcher(products) {
  const codeMap = new Map();
  const duplicates = new Set();

  for (const product of products) {
    const code = normalizeIikoCode(
      product.iiko_code ?? product.code
    );

    if (!code) continue;

    if (codeMap.has(code)) {
      duplicates.add(code);
      continue;
    }

    codeMap.set(code, product);
  }

  function match(codeValue, excelName = "") {
    const code = normalizeIikoCode(codeValue);

    if (!code) {
      return {
        status: "missing_code",
        code,
        product: null
      };
    }

    if (duplicates.has(code)) {
      return {
        status: "ambiguous",
        code,
        product: null
      };
    }

    const product = codeMap.get(code);

    if (!product) {
      return {
        status: "not_found",
        code,
        product: null
      };
    }

    const catalogName = String(product.name ?? "").trim();
    const sourceName = String(excelName ?? "").trim();

    return {
      status: "matched",
      code,
      productId: product.id,
      product,
      catalogName,
      excelName: sourceName,
      nameDifferent:
        !!sourceName &&
        sourceName.toLocaleLowerCase("ru") !==
        catalogName.toLocaleLowerCase("ru")
    };
  }

  return {
    match,
    totalCodes: codeMap.size,
    duplicateCodes: [...duplicates]
  };
}
