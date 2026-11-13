
// IZAKAZ v0.3.0 — Dashboard Module

(function () {
  "use strict";

  async function getCount(db, active, signal) {
    let query = db
      .from("restaurants")
      .select("id", {
        count: "exact",
        head: true
      });

    if (active !== null) {
      query = query.eq("is_active", active);
    }

    if (signal) {
      query = query.abortSignal(signal);
    }

    const { count, error } = await query;

    if (error) throw error;

    return count ?? 0;
  }

  async function init({ container, db, navigate, signal }) {
    const [total, active, inactive] = await Promise.all([
      getCount(db, null, signal),
      getCount(db, true, signal),
      getCount(db, false, signal)
    ]);

    if (signal?.aborted) return;

    container.querySelector("#dashboardTotal")
      .textContent = total;

    container.querySelector("#dashboardActive")
      .textContent = active;

    container.querySelector("#dashboardInactive")
      .textContent = inactive;

    container.querySelector("#openRestaurantsBtn")
      .addEventListener("click", () => {
        navigate("restaurants");
      });
  }

  function cleanup() {
    // Бұл бетте әзірге таймер немесе
    // тұрақты сыртқы listener жоқ.
  }

  window.AdminPageLoader.register("dashboard", {
    init,
    cleanup
  });
})();
