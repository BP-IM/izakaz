
/* IZAKAZ v0.3.0 — Restaurant Requests orchestrator */
(function () {
  "use strict";

  const SCRIPT_URL = document.currentScript?.src;
  let current = null;
  const modules = new Map();

  function loadModule(file) {
    if (!SCRIPT_URL) {
      return Promise.reject(
        new Error("Путь requests.js не определён")
      );
    }

    if (!modules.has(file)) {
      const url = new URL(
        "modules/" + file,
        SCRIPT_URL
      ).href;

      modules.set(
        file,
        import(url).catch(error => {
          modules.delete(file);
          throw error;
        })
      );
    }

    return modules.get(file);
  }

  function alive(ctx) {
    return current === ctx &&
      !ctx.disposed &&
      !ctx.signal.aborted &&
      ctx.container.isConnected;
  }

  window.RestaurantPageLoader.register("requests", {
    async init({ container, access, db, signal }) {
      const restaurantId = access?.restaurant?.id;

      if (!restaurantId) {
        throw new Error(
          "Ресторан пользователя не найден"
        );
      }

      const ctx = {
        container,
        access,
        db,
        signal,
        restaurantId,
        userId: null,
        rows: [],
        unread: new Map(),
        hasMore: false,
        loading: false,
        disposed: false,
        version: 0,
        statsVersion: 0,
        channel: null,
        refreshTimer: null,
        list: null,
        create: null,
        editor: null,
        history: null
      };

      current = ctx;

      container.querySelector("#rrRestaurantName").textContent =
        "Ресторан: " +
        (access.restaurant.name || "—");

      // 1. List
      const listModule = await loadModule(
        "requests-list.js"
      );

      if (!alive(ctx)) return;

      ctx.list = listModule.mountRequestsList(ctx);

      await ctx.list.ready;

      if (!alive(ctx)) return;

      // 2. View / edit / cancel
      const editorModule = await loadModule(
        "requests-editor.js"
      );

      if (!alive(ctx)) return;

      ctx.editor = editorModule.mountRequestsEditor(
        ctx,
        {
          alive: () => alive(ctx),
          onUpdated: () => ctx.list?.refresh()
        }
      );

      const requestList =
        container.querySelector("#rrList");

      // Use request IDs, not card indexes:
      // unread-first sorting changes card positions.
      requestList.addEventListener(
        "click",
        event => {
          if (!alive(ctx)) return;

          const card = event.target.closest(
            ".rr-card"
          );

          if (
            !card ||
            !requestList.contains(card)
          ) {
            return;
          }

          const requestId =
            card.dataset.requestId;

          if (requestId) {
            ctx.editor.open(requestId);
          }
        },
        { signal }
      );

      // 3. Create request
      const createModule = await loadModule(
        "requests-create.js"
      );

      if (!alive(ctx)) return;

      ctx.create = createModule.mountRequestsCreate(
        ctx,
        {
          loadModule,
          onCreated: () => ctx.list?.refresh(),
          alive: () => alive(ctx)
        }
      );

      // 4. Restaurant-wide request history
      const historyModule = await loadModule(
        "requests-history.js"
      );

      if (!alive(ctx)) return;

      ctx.history =
        historyModule.mountRequestsHistory(
          ctx,
          {
            alive: () => alive(ctx)
          }
        );
    },

    cleanup() {
      const ctx = current;
      if (!ctx) return;

      ctx.history?.cleanup?.();
      ctx.editor?.cleanup?.();
      ctx.create?.cleanup?.();
      ctx.list?.cleanup?.();

      ctx.disposed = true;
      current = null;
    }
  });
})();
