
/* ==========================================================
   IZAKAZ v0.3.0
   Restaurant Requests — Shared Utilities
   ========================================================== */

// DOM elements: supports forms moved into RestaurantUI modal.
export const $ = (ctx, selector) => {
  return (
    ctx.container.querySelector(selector) ||
    document.querySelector(selector)
  );
};

// Allowed attachment MIME types.
export const MIME_TYPES = Object.freeze({
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
});

// Detect MIME type from file extension.
export const mimeOf = file => {
  const extension =
    "." +
    file.name
      .split(".")
      .pop()
      .toLowerCase();

  return MIME_TYPES[extension] || null;
};

// Numeric validation for case/sleeve quantities.
export function numberValue(input, label) {
  if (!input.value.trim()) {
    return null;
  }

  const number = Number(input.value);

  if (
    !Number.isFinite(number) ||
    number <= 0 ||
    number > 99999999.9999 ||
    Math.abs(
      number * 10000 -
      Math.round(number * 10000)
    ) > 0.00001
  ) {
    throw new Error(
      label +
      ": положительное число, до 4 знаков после запятой"
    );
  }

  return number;
}

// Populate category dropdowns.
export function fillOptions(
  element,
  rows,
  empty
) {
  element.replaceChildren(
    new Option(empty, "")
  );

  for (const item of rows) {
    element.add(
      new Option(
        item.name,
        item.id
      )
    );
  }
}
