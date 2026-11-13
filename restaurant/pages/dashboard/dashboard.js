
/* =====================================================
   IZAKAZ v0.3.0 — RESTAURANT DASHBOARD
   Version 8.2.1
   ===================================================== */

(function () {
  "use strict";

  const PAGE_ID = "dashboard";

  const STATUS_LABELS = {
    new: "Новая",
    in_review: "На рассмотрении",
    completed: "Завершена",
    rejected: "Отклонена",
    cancelled: "Отменена"
  };

  const CATEGORY_LABELS = {
    product_add: "Новый товар",
    product_change: "Изменение товара",
    other: "Прочее",
    schedule_change: "Изменение графика"
  };

  const MAX_IDS = 2000;
  const BATCH_SIZE = 200;

  let state = null;

  const $ = (root, selector) =>
    root.querySelector(selector);

  function formatDate(value) {
    if (!value) return "—";

    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Asia/Almaty",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
  }

  function setText(root, selector, text) {
    const node = $(root, selector);

    if (node) {
      node.textContent = String(text);
    }
  }

  function create(tag, className, text) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function isCurrent(ctx) {
    return (
      state === ctx &&
      !ctx.disposed &&
      !ctx.signal.aborted &&
      ctx.container.isConnected
    );
  }

  function showError(ctx, message) {
    if (!isCurrent(ctx)) return;

    const node = $(ctx.container, "#rdError");

    if (!node) return;

    node.textContent = message;
    node.hidden = false;
  }

  function clearError(ctx) {
    const node = $(ctx.container, "#rdError");

    if (!node) return;

    node.textContent = "";
    node.hidden = true;
  }

  function setupIdentity(ctx) {
    const restaurant =
      ctx.access?.restaurant?.name || "Ресторан";

    const employee =
      ctx.access?.fullName || "Сотрудник";

    setText(
      ctx.container,
      "#rdRestaurantName",
      restaurant
    );

    setText(
      ctx.container,
      "#rdEmployeeName",
      "Сотрудник: " + employee
    );
  }

  function setupActions(ctx) {
    const buttons = ctx.container.querySelectorAll(
      ".rd-action[data-target]"
    );

    for (const button of buttons) {
      const id = button.dataset.target;

      const available =
        window.RestaurantNavigation
          ?.getPage(id)?.enabled === true;

      button.disabled = !available;

      if (!available) {
        button.title = "Раздел скоро появится";
        button.querySelector(
          ".rd-action-arrow"
        ).textContent = "Скоро";
      } else {
        button.title = "";

        button.addEventListener(
          "click",
          () => ctx.navigate(id),
          { signal: ctx.signal }
        );
      }
    }
  }

  async function countRequests(ctx, status = null) {
    let query = ctx.db
      .from("requests")
      .select("id", {
        count: "exact",
        head: true
      })
      .eq(
        "restaurant_id",
        ctx.access.restaurant.id
      );

    if (status) {
      query = query.eq("status", status);
    }

    const { count, error } = await query;

    if (error) throw error;

    return count ?? 0;
  }

  async function getAllRequestIds(ctx) {
    const ids = [];

    // The RPC accepts up to 200 request IDs
    // per call. Retrieve IDs in batches.
    for (
      let offset = 0;
      offset < MAX_IDS;
      offset += BATCH_SIZE
    ) {
      if (!isCurrent(ctx)) return ids;

      const { data, error } = await ctx.db
        .from("requests")
        .select("id")
        .eq(
          "restaurant_id",
          ctx.access.restaurant.id
        )
        .order("created_at", {
          ascending: false
        })
        .order("id", {
          ascending: false
        })
        .range(
          offset,
          offset + BATCH_SIZE - 1
        );

      if (error) throw error;

      const rows = data || [];

      ids.push(...rows.map(row => row.id));

      if (rows.length < BATCH_SIZE) {
        break;
      }
    }

    return ids;
  }

  async function getUnreadCounts(ctx, ids) {
    const counts = new Map();

    for (
      let i = 0;
      i < ids.length;
      i += BATCH_SIZE
    ) {
      if (!isCurrent(ctx)) return counts;

      const batch = ids.slice(
        i,
        i + BATCH_SIZE
      );

      const { data, error } = await ctx.db.rpc(
        "get_requests_unread_counts",
        {
          p_request_ids: batch
        }
      );

      if (error) throw error;

      for (const row of data || []) {
        counts.set(
          row.request_id,
          Number(row.unread_count) || 0
        );
      }
    }

    return counts;
  }

  async function getRecentRequests(ctx) {
    const { data, error } = await ctx.db
      .from("requests")
      .select(
        "id,title,category,status,created_at"
      )
      .eq(
        "restaurant_id",
        ctx.access.restaurant.id
      )
      .order("created_at", {
        ascending: false
      })
      .order("id", {
        ascending: false
      })
      .limit(6);

    if (error) throw error;

    return data || [];
  }

  function createRequestCard(ctx, item, unread) {
    const available =
      window.RestaurantNavigation
        ?.getPage("requests")?.enabled === true;

    const card = create(
      available ? "button" : "div",
      "rd-request"
    );

    if (available) {
      card.type = "button";

      card.addEventListener(
        "click",
        () => ctx.navigate("requests"),
        { signal: ctx.signal }
      );
    }

    const body = create(
      "div",
      "rd-request-body"
    );

    const title = create(
      "strong",
      "rd-request-title",
      item.title || "Без названия"
    );

    const meta = create(
      "div",
      "rd-request-meta"
    );

    const category = create(
      "span",
      "",
      CATEGORY_LABELS[item.category] ||
      item.category ||
      "Заявка"
    );

    const status = create(
      "span",
      "rd-status rd-status-" +
        (STATUS_LABELS[item.status]
          ? item.status
          : "new"),
      STATUS_LABELS[item.status] ||
        item.status
    );

    const date = create(
      "span",
      "",
      formatDate(item.created_at)
    );

    meta.append(category, status, date);

    body.append(title, meta);

    card.append(body);

    if (unread > 0) {
      card.append(
        create(
          "span",
          "rd-unread",
          unread + " новых"
        )
      );
    }

    return card;
  }

  function renderRequests(ctx, rows, counts) {
    const list = $(
      ctx.container,
      "#rdRequestList"
    );

    if (!list) return;

    list.replaceChildren();

    setText(
      ctx.container,
      "#rdRequestsCount",
      rows.length
        ? "Последние " + rows.length
        : "Нет заявок"
    );

    if (!rows.length) {
      list.append(
        create(
          "div",
          "rd-empty",
          "Заявок пока нет. " +
          "Здесь будут отображаться " +
          "обращения вашего ресторана."
        )
      );
      return;
    }

    for (const row of rows) {
      list.append(
        createRequestCard(
          ctx,
          row,
          counts.get(row.id) || 0
        )
      );
    }
  }

  async function refreshData(ctx) {
    if (!isCurrent(ctx)) return;

    // Prevent parallel full refreshes.
    if (ctx.loading) {
      ctx.needsRefresh = true;
      return;
    }

    ctx.loading = true;

    const refreshButton = $(
      ctx.container,
      "#rdRefresh"
    );

    if (refreshButton) {
      refreshButton.disabled = true;
      refreshButton.textContent = "Обновление...";
    }

    try {
      do {
        ctx.needsRefresh = false;

        clearError(ctx);

        const [
          total,
          review,
          recent,
          ids
        ] = await Promise.all([
          countRequests(ctx),
          countRequests(ctx, "in_review"),
          getRecentRequests(ctx),
          getAllRequestIds(ctx)
        ]);

        if (!isCurrent(ctx)) return;

        const counts =
          await getUnreadCounts(ctx, ids);

        if (!isCurrent(ctx)) return;

        let totalUnread = 0;

        for (const count of counts.values()) {
          totalUnread += count;
        }

        setText(
          ctx.container,
          "#rdTotalRequests",
          total
        );

        setText(
          ctx.container,
          "#rdReviewRequests",
          review
        );

        setText(
          ctx.container,
          "#rdUnreadMessages",
          totalUnread
        );

        const unreadNote = $(
          ctx.container,
          ".rd-stat:nth-child(3) small"
        );

        if (unreadNote) {
          unreadNote.textContent =
            total > MAX_IDS
              ? "Среди последних 2000 заявок"
              : "Непрочитанные сообщения";
        }

        renderRequests(
          ctx,
          recent,
          counts
        );

        setText(
          ctx.container,
          "#rdLastUpdated",
          "Обновлено: " +
          formatDate(new Date().toISOString())
        );

      } while (
        ctx.needsRefresh &&
        isCurrent(ctx)
      );

    } catch (error) {
      if (isCurrent(ctx)) {
        console.error(
          "Restaurant Dashboard:",
          error
        );

        showError(
          ctx,
          "Не удалось обновить данные: " +
          (error.message || "Неизвестная ошибка")
        );
      }
    } finally {
      ctx.loading = false;

      if (isCurrent(ctx) && refreshButton) {
        refreshButton.disabled = false;
        refreshButton.textContent = "Обновить";
      }
    }
  }

  function scheduleRefresh(ctx) {
    if (!isCurrent(ctx)) return;

    if (ctx.refreshTimer) {
      clearTimeout(ctx.refreshTimer);
    }

    ctx.refreshTimer = setTimeout(() => {
      ctx.refreshTimer = null;

      if (isCurrent(ctx)) {
        refreshData(ctx);
      }
    }, 350);
  }

  function setupRealtime(ctx) {
    ctx.channel = ctx.db.channel(
      "izakaz-restaurant-dashboard-" +
      ctx.access.restaurant.id + "-" +
      crypto.randomUUID()
    );

    ctx.channel
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "requests",
          filter:
            "restaurant_id=eq." +
            ctx.access.restaurant.id
        },
        () => scheduleRefresh(ctx)
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_messages"
        },
        payload => {
          // Reload counts only if a message
          // belongs to a request in this restaurant.
          if (
            ctx.requestIds.has(
              payload.new?.request_id
            )
          ) {
            scheduleRefresh(ctx);
          }
        }
      )
      .subscribe(status => {
        if (
          status === "SUBSCRIBED" &&
          isCurrent(ctx)
        ) {
          scheduleRefresh(ctx);
        }
      });
  }

  window.RestaurantPageLoader.register(
    PAGE_ID,
    {
      async init({
        container,
        access,
        db,
        navigate,
        signal
      }) {
        const ctx = {
          container,
          access,
          db,
          navigate,
          signal,
          disposed: false,
          loading: false,
          needsRefresh: false,
          refreshTimer: null,
          channel: null,
          requestIds: new Set()
        };

        state = ctx;

        setupIdentity(ctx);
        setupActions(ctx);

        const refreshButton = $(
          container,
          "#rdRefresh"
        );

        refreshButton.addEventListener(
          "click",
          () => refreshData(ctx),
          { signal }
        );

        // Initial load.
        await refreshData(ctx);

        if (!isCurrent(ctx)) return;

        // IDs are used only to determine whether
        // a Realtime message belongs to this restaurant.
        try {
          ctx.requestIds = new Set(
            await getAllRequestIds(ctx)
          );
        } catch (error) {
          console.warn(
            "Dashboard request IDs:",
            error
          );
        }

        if (isCurrent(ctx)) {
          setupRealtime(ctx);
        }
      },

      cleanup() {
        const ctx = state;

        if (!ctx) return;

        ctx.disposed = true;
        state = null;

        if (ctx.refreshTimer) {
          clearTimeout(ctx.refreshTimer);
          ctx.refreshTimer = null;
        }

        if (ctx.channel) {
          ctx.db.removeChannel(
            ctx.channel
          ).catch(error => {
            console.warn(
              "Dashboard Realtime cleanup:",
              error
            );
          });

          ctx.channel = null;
        }
      }
    }
  );

})();
