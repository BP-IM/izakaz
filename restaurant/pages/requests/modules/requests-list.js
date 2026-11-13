/* Restaurant requests: list, filters, counts, realtime — 8.3.2 preserved */
export function mountRequestsList(ctx) {
  const PAGE_SIZE = 20;

  const CATEGORIES = {
    product_add: "Новый товар",
    product_change: "Изменение товара",
    other: "Прочее"
  };

  const STATUSES = {
    new: "Новая",
    in_review: "На рассмотрении",
    approved: "Одобрена",
    completed: "Выполнена",
    rejected: "Отклонена",
    cancelled: "Отменена"
  };

  let active = ctx;

  function el(tag, className, text) {
    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== undefined) {
      node.textContent = String(text);
    }

    return node;
  }

  function find(ctx, selector) {
    return ctx.container.querySelector(selector);
  }

  function setText(ctx, id, value) {
    const node = find(ctx, "#" + id);
    if (node) node.textContent = String(value);
  }

  function alive(ctx) {
    return active === ctx &&
      !ctx.disposed &&
      !ctx.signal.aborted &&
      ctx.container.isConnected;
  }

  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";

    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Asia/Almaty",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(date);
  }

  function errorMessage(error) {
    return error?.message || "Неизвестная ошибка";
  }

  function showError(ctx, message = "") {
    const node = find(ctx, "#rrError");
    if (!node) return;

    node.textContent = message;
    node.hidden = !message;
  }

  function getFilters(ctx) {
    return {
      search: find(ctx, "#rrSearch").value.trim(),
      category: find(ctx, "#rrCategory").value,
      status: find(ctx, "#rrStatus").value
    };
  }

  function buildQuery(ctx, offset) {
    const filters = getFilters(ctx);

    let query = ctx.db
      .from("requests")
      .select(
        "id,restaurant_id,created_by,category," +
        "title,description,status,created_at,updated_at"
      )
      .eq("restaurant_id", ctx.restaurantId);

    if (filters.category !== "all") {
      query = query.eq("category", filters.category);
    }

    if (filters.status !== "all") {
      query = query.eq("status", filters.status);
    }

    if (filters.search) {
      // Treat user input as a literal substring,
      // rather than an ILIKE wildcard expression.
      const escaped = filters.search
        .replace(/\\/g, "\\\\")
        .replace(/%/g, "\\%")
        .replace(/_/g, "\\_");

      query = query.ilike("title", "%" + escaped + "%");
    }

    return query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE_SIZE)
      .abortSignal(ctx.signal);
  }

  function renderCard(ctx, item) {
    const card = el("article", "rr-card");
    const top = el("div", "rr-card-top");
    const heading = el("div");

    heading.append(
      el("h4", "rr-card-title", item.title || "Без названия"),
      el("span", "rr-card-id", "ID: " + item.id.slice(0, 8))
    );

    const statusClass = STATUSES[item.status]
      ? item.status
      : "new";

    const status = el(
      "span",
      "rr-badge rr-badge-" + statusClass,
      STATUSES[item.status] || item.status || "—"
    );

    top.append(heading, status);
    card.append(top);

    if (item.description) {
      const description = item.description.length > 240
        ? item.description.slice(0, 240) + "…"
        : item.description;

      card.append(
        el("p", "rr-description", description)
      );
    }

    const bottom = el("div", "rr-card-bottom");

    bottom.append(
      el("span", "", CATEGORIES[item.category] || item.category),
      el("span", "", "Создана: " + formatDate(item.created_at))
    );

    const unread = ctx.unread.get(item.id) || 0;

    if (unread > 0) {
      bottom.append(
        el("span", "rr-unread", unread + " новых")
      );
    }

    card.append(bottom);

    return card;
  }

  function render(ctx) {
    if (!alive(ctx)) return;

    const list = find(ctx, "#rrList");
    list.replaceChildren();

    if (!ctx.rows.length) {
      list.append(
        el(
          "div",
          "rr-empty",
          ctx.loading
            ? "Загрузка заявок..."
            : "Заявки не найдены. Проверьте фильтры."
        )
      );
    } else {
      const fragment = document.createDocumentFragment();

      
      const sortedRows = [...ctx.rows].sort((a, b) => {
        const unreadA = ctx.unread.get(a.id) || 0;
        const unreadB = ctx.unread.get(b.id) || 0;

        // Сначала заявки с непрочитанными сообщениями.
        if (Boolean(unreadA) !== Boolean(unreadB)) {
          return unreadB > 0 ? 1 : -1;
        }

        // Внутри группы сохраняем порядок по дате создания.
        const dateA = new Date(a.created_at).getTime() || 0;
        const dateB = new Date(b.created_at).getTime() || 0;

        return dateB - dateA;
      });

      for (const item of sortedRows) {
        const card = renderCard(ctx, item);
        card.dataset.requestId = item.id;
        fragment.append(card);
      }


      list.append(fragment);
    }

    setText(
      ctx,
      "rrLoadedCount",
      ctx.rows.length + " загружено"
    );

    setText(
      ctx,
      "rrPageInfo",
      ctx.rows.length + " заявок показано"
    );

    const more = find(ctx, "#rrLoadMore");
    more.hidden = !ctx.hasMore;
    more.disabled = ctx.loading;
    more.textContent = ctx.loading
      ? "Загрузка..."
      : "Загрузить ещё";
  }

  async function loadUnread(ctx, version) {
    const ids = ctx.rows.map(row => row.id);
    const map = new Map();

    try {
      for (let i = 0; i < ids.length; i += 200) {
        if (!alive(ctx) || version !== ctx.version) return;

        const chunk = ids.slice(i, i + 200);

        const { data, error } = await ctx.db.rpc(
          "get_requests_unread_counts",
          { p_request_ids: chunk }
        );

        if (error) throw error;

        for (const row of data || []) {
          map.set(row.request_id, Number(row.unread_count) || 0);
        }
      }

      if (!alive(ctx) || version !== ctx.version) return;

      ctx.unread = map;

      const totalUnread = [...map.values()]
        .reduce((sum, value) => sum + value, 0);

      setText(ctx, "rrStatUnread", totalUnread);
      render(ctx);

    } catch (error) {
      if (!alive(ctx) || version !== ctx.version) return;

      console.error("Requests unread:", error);
      setText(ctx, "rrStatUnread", "—");
      showError(
        ctx,
        "Заявки загружены, но не удалось получить " +
        "непрочитанные сообщения: " + errorMessage(error)
      );
    }
  }

  async function loadPage(ctx, reset = false) {
    if (!alive(ctx)) return;

    if (ctx.loading && !reset) return;

    // Increase the version so stale responses cannot
    // replace newer search/filter results.
    const version = ++ctx.version;
    const offset = reset ? 0 : ctx.rows.length;

    ctx.loading = true;
    showError(ctx);

    if (reset) {
      ctx.rows = [];
      ctx.unread.clear();
      ctx.hasMore = false;
    }

    render(ctx);

    try {
      const { data, error } = await buildQuery(ctx, offset);

      if (error) throw error;
      if (!alive(ctx) || version !== ctx.version) return;

      const fetched = data || [];
      const page = fetched.slice(0, PAGE_SIZE);

      ctx.rows = reset
        ? page
        : [...ctx.rows, ...page];

      ctx.hasMore = fetched.length > PAGE_SIZE;

      setText(ctx, "rrStatUnread", "…");

    } catch (error) {
      if (!alive(ctx) || version !== ctx.version) return;

      console.error("Requests list:", error);
      showError(
        ctx,
        "Не удалось загрузить заявки: " + errorMessage(error)
      );

    } finally {
      if (alive(ctx) && version === ctx.version) {
        ctx.loading = false;
        render(ctx);
        await loadUnread(ctx, version);
      }
    }
  }

  async function countRequests(ctx, status = null) {
    let query = ctx.db
      .from("requests")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", ctx.restaurantId);

    if (status) {
      query = query.eq("status", status);
    }

    const { count, error } = await query
      .abortSignal(ctx.signal);

    if (error) throw error;

    return count || 0;
  }

  async function loadStats(ctx) {
    const version = ++ctx.statsVersion;

    try {
      const results = await Promise.all([
        countRequests(ctx),
        countRequests(ctx, "new"),
        countRequests(ctx, "in_review")
      ]);

      if (!alive(ctx) || version !== ctx.statsVersion) return;

      setText(ctx, "rrStatAll", results[0]);
      setText(ctx, "rrStatNew", results[1]);
      setText(ctx, "rrStatReview", results[2]);

    } catch (error) {
      if (!alive(ctx) || version !== ctx.statsVersion) return;

      console.error("Requests statistics:", error);

      for (const id of [
        "rrStatAll",
        "rrStatNew",
        "rrStatReview"
      ]) {
        setText(ctx, id, "—");
      }

      showError(
        ctx,
        "Не удалось получить статистику: " + errorMessage(error)
      );
    }
  }

  function refresh(ctx) {
    if (!alive(ctx)) return;

    loadPage(ctx, true);
    loadStats(ctx);
  }

  function scheduleRefresh(ctx, delay = 450) {
    if (!alive(ctx)) return;

    clearTimeout(ctx.refreshTimer);

    ctx.refreshTimer = setTimeout(() => {
      ctx.refreshTimer = null;
      refresh(ctx);
    }, delay);
  }

  function subscribe(ctx) {
    ctx.channel = ctx.db
      .channel(
        "restaurant-requests-" +
        ctx.restaurantId + "-" +
        crypto.randomUUID()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "requests",
          filter: "restaurant_id=eq." + ctx.restaurantId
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
          if (!alive(ctx)) return;

          const requestId = payload.new?.request_id;

          if (ctx.rows.some(row => row.id === requestId)) {
            scheduleRefresh(ctx);
          }
        }
      )
      .subscribe();
  }

  function setupEvents(ctx) {
    find(ctx, "#rrRefresh").addEventListener(
      "click",
      () => refresh(ctx),
      { signal: ctx.signal }
    );

    find(ctx, "#rrSearch").addEventListener(
      "input",
      () => scheduleRefresh(ctx, 400),
      { signal: ctx.signal }
    );

    for (const selector of ["#rrCategory", "#rrStatus"]) {
      find(ctx, selector).addEventListener(
        "change",
        () => scheduleRefresh(ctx, 0),
        { signal: ctx.signal }
      );
    }

    find(ctx, "#rrLoadMore").addEventListener(
      "click",
      () => loadPage(ctx, false),
      { signal: ctx.signal }
    );
  }

  setupEvents(ctx);
  const ready = Promise.all([loadPage(ctx, true), loadStats(ctx)]).then(() => {
    if (alive(ctx)) subscribe(ctx);
  });
  return {
    ready,
    refresh: () => refresh(ctx),
    cleanup: () => {
      ctx.disposed = true;
      ctx.version++;
      ctx.statsVersion++;
      clearTimeout(ctx.refreshTimer);
      if (ctx.channel) {
        const channel = ctx.channel;
        ctx.channel = null;
        ctx.db.removeChannel(channel).catch(e => console.warn('Requests channel:', e));
      }
      active = null;
    }
  };
}
