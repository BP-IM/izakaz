
/*
 * IZAKAZ v0.3.0
 * Orders — Daily Forecast Calculator
 *
 * Pure calculation module.
 *
 * No DOM.
 * No Supabase.
 * No database writes.
 *
 * Rules:
 * 1. Count date is included in forecast.
 * 2. Coverage end is included.
 * 3. Daily usage is subtracted every day.
 * 4. Existing deliveries affect stock
 *    starting on the following day.
 * 5. The new order is NOT included when
 *    calculating the required quantity.
 * 6. Usage coefficient is applied once.
 */

(function () {
  "use strict";

  const DAY_MS = 86400000;

  // ==========================================
  // DATE UTILITIES
  // ==========================================

  function parseISO(value) {
    if (
      typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
      throw new Error(
        "Calculator: invalid ISO date"
      );
    }

    const [year, month, day] =
      value.split("-").map(Number);

    const date = new Date(
      Date.UTC(year, month - 1, day)
    );

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new Error(
        "Calculator: invalid calendar date"
      );
    }

    return date;
  }

  function dateISO(date) {
    return date.toISOString().slice(0, 10);
  }

  function addDays(iso, amount) {
    const date = parseISO(iso);

    date.setUTCDate(
      date.getUTCDate() + amount
    );

    return dateISO(date);
  }

  function dayNumber(iso) {
    const day = parseISO(iso).getUTCDay();

    // Monday = 1, Sunday = 7
    return day === 0 ? 7 : day;
  }

  function dayDifference(from, to) {
    return Math.round(
      (
        parseISO(to).getTime() -
        parseISO(from).getTime()
      ) / DAY_MS
    );
  }

  function round(value, digits = 4) {
    const factor = 10 ** digits;

    return Math.round(
      (value + Number.EPSILON) * factor
    ) / factor;
  }

  // ==========================================
  // NUMBER VALIDATION
  // ==========================================

  function nonNegative(value, label) {
    const number = Number(value);

    if (
      value === null ||
      value === undefined ||
      value === "" ||
      !Number.isFinite(number) ||
      number < 0
    ) {
      throw new Error(
        "Calculator: invalid " + label
      );
    }

    return number;
  }

  function coefficientOf(value) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      return 1;
    }

    return nonNegative(
      value,
      "coefficient"
    );
  }

  // ==========================================
  // WEEKLY USAGE
  // ==========================================

  const WEEKDAYS = Object.freeze({
    1: "monday",
    2: "tuesday",
    3: "wednesday",
    4: "thursday",
    5: "friday",
    6: "saturday",
    7: "sunday"
  });

  function dailyUsage(weeklyUsage, iso) {
    const day = WEEKDAYS[
      dayNumber(iso)
    ];

    const raw = weeklyUsage?.[day];

    // No forecast entry means no
    // recorded usage, not an invalid number.
    if (
      raw === null ||
      raw === undefined ||
      raw === ""
    ) {
      return 0;
    }

    return nonNegative(
      raw,
      "weekly usage: " + day
    );
  }

  // ==========================================
  // EXISTING DELIVERIES
  // ==========================================

  function prepareDeliveries(deliveries) {
    if (!Array.isArray(deliveries)) {
      throw new Error(
        "Calculator: deliveries must be an array"
      );
    }

    return deliveries.map(delivery => {
      parseISO(delivery.deliveryDate);

      return {
        id: delivery.id ?? null,
        deliveryDate:
          delivery.deliveryDate,

        quantity: nonNegative(
          delivery.quantity,
          "delivery quantity"
        ),

        // Only already eligible existing
        // deliveries should be passed here.
        includedInStock:
          delivery.includedInStock === true
      };
    });
  }

  function incomingForDay(
    deliveries,
    iso,
    countDate
  ) {
    return deliveries.reduce(
      (total, delivery) => {
        const availableDate = addDays(
          delivery.deliveryDate,
          1
        );

        // Delivery starts affecting stock
        // the day after its arrival.
        if (availableDate !== iso) {
          return total;
        }

        // Deliveries already included in
        // the counted stock must not be
        // added again.
        if (delivery.includedInStock) {
          return total;
        }

        // Never add deliveries from before
        // the count date. Their effect must
        // already be resolved in initialStock.
        if (
          delivery.deliveryDate < countDate
        ) {
          return total;
        }

        return total + delivery.quantity;
      },
      0
    );
  }

  // ==========================================
  // DAILY FORECAST
  // ==========================================

  function calculateForecast(options) {
    const {
      countDate,
      coverageEnd,
      initialStock,
      weeklyUsage,
      coefficient = 1,
      deliveries = []
    } = options || {};

    parseISO(countDate);
    parseISO(coverageEnd);

    const numberOfDays = dayDifference(
      countDate,
      coverageEnd
    );

    if (
      numberOfDays < 0 ||
      numberOfDays > 60
    ) {
      throw new Error(
        "Calculator: invalid coverage range"
      );
    }

    const stock = nonNegative(
      initialStock,
      "initial stock"
    );

    const factor = coefficientOf(
      coefficient
    );

    const existingDeliveries =
      prepareDeliveries(deliveries);

    let balance = stock;
    let totalUsage = 0;
    let totalIncoming = 0;

    // Cumulative shortage determines
    // how much stock is needed to avoid
    // falling below zero on any day.
    let minimumBalance = balance;

    const days = [];

    for (
      let offset = 0;
      offset <= numberOfDays;
      offset++
    ) {
      const iso = addDays(
        countDate,
        offset
      );

      const weekday = dayNumber(iso);

      const baseUsage = dailyUsage(
        weeklyUsage,
        iso
      );

      const usage = round(
        baseUsage * factor
      );

      const incoming = round(
        incomingForDay(
          existingDeliveries,
          iso,
          countDate
        )
      );

      const openingBalance = balance;

      // Incoming becomes available at the
      // beginning of its effective day.
      balance = round(
        openingBalance + incoming - usage
      );

      totalIncoming = round(
        totalIncoming + incoming
      );

      totalUsage = round(
        totalUsage + usage
      );

      minimumBalance = Math.min(
        minimumBalance,
        balance
      );

      days.push({
        date: iso,
        weekday,

        openingBalance:
          round(openingBalance),

        baseUsage:
          round(baseUsage),

        coefficient: factor,

        usage,
        incoming,

        closingBalance:
          round(balance),

        deficit: round(
          Math.max(0, -balance)
        )
      });
    }

    const finalShortage = round(
      Math.max(0, -balance)
    );

    // Use maximum cumulative shortage,
    // not only the final day's shortage.
    // Otherwise an earlier stockout
    // could be hidden by a later delivery.
    const requiredUnits = round(
      Math.max(0, -minimumBalance)
    );

    return {
      countDate,
      coverageEnd,

      initialStock: stock,
      coefficient: factor,

      totalUsage,
      totalIncoming,

      finalBalance: round(balance),
      finalShortage,
      requiredUnits,

      days
    };
  }

  // ==========================================
  // PACKAGING
  // ==========================================

  function recommendCases(
    requiredUnits,
    unitsPerCase
  ) {
    const required = nonNegative(
      requiredUnits,
      "required units"
    );

    const size = nonNegative(
      unitsPerCase,
      "units per case"
    );

    if (size <= 0) {
      throw new Error(
        "Calculator: case size must be positive"
      );
    }

    // Small tolerance avoids accidental
    // rounding up from floating point noise.
    const cases = Math.ceil(
      required / size - 1e-10
    );

    return {
      requiredUnits: required,
      unitsPerCase: size,

      recommendedCases: Math.max(
        0,
        cases
      ),

      orderedUnits: round(
        Math.max(0, cases) * size
      )
    };
  }

  // ==========================================
  // PREVIEW WITH NEW ORDER
  // ==========================================

  function projectWithOrder(
    forecast,
    deliveryDate,
    orderedUnits
  ) {
    parseISO(deliveryDate);

    const quantity = nonNegative(
      orderedUnits,
      "ordered units"
    );

    // New order becomes available
    // the day AFTER delivery.
    const effectiveDate = addDays(
      deliveryDate,
      1
    );

    return forecast.days.map(day => {
      const additionalStock =
        day.date >= effectiveDate
          ? quantity
          : 0;

      return {
        ...day,

        newOrderUnits:
          day.date === deliveryDate
            ? quantity
            : 0,

        projectedBalance: round(
          day.closingBalance +
          additionalStock
        )
      };
    });
  }

  // ==========================================
  // EXPORT
  // ==========================================

  window.IZAKAZOrdersCalculator =
    Object.freeze({
      calculateForecast,
      recommendCases,
      projectWithOrder,

      addDays,
      dayNumber,
      dailyUsage
    });
})();
