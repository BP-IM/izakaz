
/* ==========================================================
   IZAKAZ v0.3.0 — Restaurant Settings

   Tabs:
   - Products
   - Usage
   - Schedule
   - Profile

   Version: 8.4.6
   ========================================================== */

(function () {
  "use strict";

  const scriptUrl = document.currentScript.src;

  const modules = {
    products: new URL(
      "./modules/settings-products.js",
      scriptUrl
    ).href,

    usage: new URL(
      "./modules/settings-usage.js",
      scriptUrl
    ).href,

    schedule: new URL(
      "./modules/settings-schedule.js",
      scriptUrl
    ).href,

    inventory: new URL(
      "./modules/settings-inventory.js",
      scriptUrl
    ).href,


    profile: new URL(
      "./modules/settings-profile.js",
      scriptUrl
    ).href
  };

  const mountFunctions = {
    products: "mountSettingsProducts",
    usage: "mountSettingsUsage",
    schedule: "mountSettingsSchedule",
    inventory: "mountSettingsInventory",
    profile: "mountSettingsProfile"
  };

  const imports = new Map();

  let active = null;

  // ========================================================
  // DYNAMIC MODULE IMPORT
  // ========================================================

  async function importModule(name) {
    const url = modules[name];

    if (!url) {
      throw new Error(
        `Unknown Settings module: ${name}`
      );
    }

    if (!imports.has(name)) {
      const promise = import(url).catch(error => {
        imports.delete(name);
        throw error;
      });

      imports.set(name, promise);
    }

    return imports.get(name);
  }

  // ========================================================
  // MODULE CONTEXT
  // ========================================================

  function getModuleContext(ctx, name) {
    if (
      name === "products" ||
      name === "usage"
    ) {
      return ctx;
    }

    const panel = ctx.container.querySelector(
      `[data-rs-panel="${name}"]`
    );

    if (!panel) {
      throw new Error(
        `Settings: панель ${name} не найдена`
      );
    }

    return {
      container: panel,
      pageContainer: ctx.container,
      access: ctx.access,
      db: ctx.db,
      signal: ctx.signal,
      restaurantId: ctx.restaurantId
    };
  }

  // ========================================================
  // INITIALIZE MODULE
  // ========================================================

  async function ensureModule(ctx, name) {
    if (
      ctx.disposed ||
      ctx.signal?.aborted
    ) {
      return;
    }

    if (ctx[name]) {
      await ctx[name].ready;
      return;
    }

    if (ctx.pending.has(name)) {
      return ctx.pending.get(name);
    }

    const task = (async () => {
      const key = mountFunctions[name];

      if (!key) {
        throw new Error(
          `Unknown Settings module: ${name}`
        );
      }

      const module = await importModule(name);

      if (
        ctx.disposed ||
        ctx.signal?.aborted
      ) {
        return;
      }

      if (typeof module[key] !== "function") {
        throw new Error(
          `Settings module ${name}: ` +
          `function ${key} not found`
        );
      }

      const moduleContext =
        getModuleContext(ctx, name);

      const instance =
        module[key](moduleContext);

      if (
        ctx.disposed ||
        ctx.signal?.aborted
      ) {
        instance?.cleanup?.();
        return;
      }

      ctx[name] = instance || null;

      if (instance?.ready) {
        await instance.ready;
      }
    })();

    ctx.pending.set(name, task);

    try {
      await task;
    } finally {
      if (ctx.pending.get(name) === task) {
        ctx.pending.delete(name);
      }
    }
  }

  // ========================================================
  // TAB NAVIGATION
  // ========================================================

  function selectTab(ctx, name) {
    if (
      ctx.disposed ||
      ctx.signal?.aborted
    ) {
      return;
    }

    const valid = [
      "products",
      "usage",
      "schedule",
      "inventory",
      "profile"
    ];

    if (!valid.includes(name)) {
      return;
    }

    ctx.selectedTab = name;

    ctx.container.querySelectorAll(
      "[data-rs-tab]"
    ).forEach(button => {
      const selected =
        button.dataset.rsTab === name;

      button.classList.toggle(
        "active",
        selected
      );

      button.setAttribute(
        "aria-selected",
        String(selected)
      );
    });

    ctx.container.querySelectorAll(
      "[data-rs-panel]"
    ).forEach(panel => {
      const selected =
        panel.dataset.rsPanel === name;

      panel.classList.toggle(
        "active",
        selected
      );

      panel.hidden = !selected;
    });

    ensureModule(ctx, name).catch(error => {
      if (
        ctx.disposed ||
        ctx.signal?.aborted
      ) {
        return;
      }

      console.error(
        `Settings module ${name}:`,
        error
      );

      window.RestaurantUI?.toast(
        "Ошибка загрузки раздела",
        "error"
      );
    });
  }

  // ========================================================
  // SETTINGS INIT
  // ========================================================

  async function init({
    container,
    access,
    db,
    signal
  }) {
    if (active) {
      cleanup();
    }

    if (
      !container ||
      !access?.restaurant?.id ||
      !db
    ) {
      throw new Error(
        "Settings: отсутствует контекст ресторана"
      );
    }

    const ctx = {
      container,
      access,
      db,
      signal,

      restaurantId: access.restaurant.id,

      selectedTab: "products",

      products: null,
      usage: null,
      schedule: null,
      inventory: null,
      profile: null,

      pending: new Map(),

      disposed: false
    };

    active = ctx;

    const restaurantName =
      access.restaurant?.name ||
      "Ресторан";

    const fullName =
      access.fullName ||
      "Сотрудник";

    const restaurantEl =
      container.querySelector(
        "#rsRestaurantName"
      );

    const profileRestaurant =
      container.querySelector(
        "#rsProfileRestaurant"
      );

    const profileName =
      container.querySelector(
        "#rsFullName"
      );

    const avatar =
      container.querySelector(
        "#rsAvatar"
      );

    if (restaurantEl) {
      restaurantEl.textContent =
        restaurantName;
    }

    if (profileRestaurant) {
      profileRestaurant.textContent =
        restaurantName;
    }

    if (profileName) {
      profileName.textContent =
        fullName;
    }

    if (avatar) {
      avatar.textContent =
        fullName.trim()
          .charAt(0)
          .toUpperCase();
    }

    container.querySelectorAll(
      "[data-rs-tab]"
    ).forEach(button => {
      button.addEventListener(
        "click",
        () => {
          selectTab(
            ctx,
            button.dataset.rsTab
          );
        },
        { signal }
      );
    });

    selectTab(ctx, "products");
  }

  // ========================================================
  // CLEANUP
  // ========================================================

  function cleanup() {
    if (!active) {
      return;
    }

    const ctx = active;

    ctx.disposed = true;

    ctx.products?.cleanup?.();
    ctx.usage?.cleanup?.();
    ctx.schedule?.cleanup?.();
    ctx.inventory?.cleanup?.();
    ctx.profile?.cleanup?.();

    ctx.pending.clear();

    active = null;
  }

  window.RestaurantPageLoader.register(
    "settings",
    {
      init,
      cleanup
    }
  );

})();
