
/*
 * IZAKAZ v0.3.0
 * Orders — Schedule Service
 *
 * Weekdays:
 * 1 = Monday
 * 7 = Sunday
 */

(function () {
  "use strict";

  const DateUtils = window.IZAKAZOrdersDate;

  if (!DateUtils) {
    throw new Error(
      "ScheduleService: date-utils.js не загружен"
    );
  }

  function normalizeSupplier(value) {
    return String(value || "")
      .trim()
      .toLowerCase();
  }

  function supplierMatches(a, b) {
    return normalizeSupplier(a) ===
      normalizeSupplier(b);
  }

  function forSupplier(schedules, supplier) {
    return (schedules || []).filter(
      row => supplierMatches(
        row.supplier,
        supplier
      )
    );
  }

  function orderDays(schedules, supplier) {
    return [
      ...new Set(
        forSupplier(schedules, supplier)
          .map(row => Number(row.order_day))
          .filter(day =>
            Number.isInteger(day) &&
            day >= 1 &&
            day <= 7
          )
      )
    ].sort((a, b) => a - b);
  }

  function targets(schedules, supplier, iso) {
    const selected = DateUtils.parseDate(iso);

    if (!selected) return [];

    return forSupplier(schedules, supplier)
      .filter(row =>
        Number(row.order_day) === selected.day
      )
      .map(row => {
        const deliveryDay = Number(
          row.delivery_day
        );

        if (
          !Number.isInteger(deliveryDay) ||
          deliveryDay < 1 ||
          deliveryDay > 7
        ) {
          return null;
        }

        const difference = (
          deliveryDay - selected.day + 7
        ) % 7;

        return {
          ...row,
          deliveryDate: DateUtils.addDays(
            iso,
            difference || 7
          )
        };
      })
      .filter(Boolean)
      .sort((a, b) =>
        a.deliveryDate.localeCompare(
          b.deliveryDate
        )
      );
  }

  function canOrder(schedules, supplier, iso) {
    return targets(
      schedules,
      supplier,
      iso
    ).length > 0;
  }

  function nextOrderDate(
    schedules,
    supplier,
    iso
  ) {
    const selected = DateUtils.parseDate(iso);

    if (!selected) return null;

    const days = orderDays(
      schedules,
      supplier
    );

    if (!days.length) return null;

    const shift = Math.min(
      ...days.map(day =>
        (day - selected.day + 7) % 7
      )
    );

    return DateUtils.addDays(
      iso,
      shift
    );
  }

  function hasDeliveryOn(
    schedules,
    supplier,
    iso
  ) {
    const selected = DateUtils.parseDate(iso);

    if (!selected) return false;

    return forSupplier(schedules, supplier)
      .some(row =>
        Number(row.delivery_day) === selected.day
      );
  }

  window.IZAKAZOrdersSchedule = Object.freeze({
    normalizeSupplier,
    supplierMatches,
    forSupplier,
    orderDays,
    targets,
    canOrder,
    nextOrderDate,
    hasDeliveryOn
  });
})();
