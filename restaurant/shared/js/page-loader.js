/* IZAKAZ 8.1.1 — Isolated module lifecycle */
(function () {
  "use strict";
  const registry = new Map();
  const resources = new Map();
  let current = null, currentController = null, version = 0;
  const $ = id => document.getElementById(id);
  function register(id, module) {
    if (!window.RestaurantNavigation.getPage(id) || typeof module?.init !== "function")
      throw new Error("Неверный модуль: " + id);
    registry.set(id, module);
  }
  function asset(url, type) {
    const key = type + ":" + url;
    if (resources.has(key)) return resources.get(key);
    const p = new Promise((resolve, reject) => {
      const node = document.createElement(type === "js" ? "script" : "link");
      if (type === "js") { node.src = url; node.async = true; }
      else { node.rel = "stylesheet"; node.href = url; }
      node.onload = resolve;
      node.onerror = () => { node.remove(); reject(new Error("Не загружен ресурс: " + url)); };
      document.head.append(node);
    });
    resources.set(key, p);
    p.catch(() => resources.delete(key));
    return p;
  }
  async function load(id, context) {
    const nav = window.RestaurantNavigation;
    const page = nav.getPage(id);
    if (!page?.enabled) throw new Error("Раздел недоступен: " + id);
    const token = ++version;
    currentController?.abort();
    currentController = new AbortController();
    $("pageContent").hidden = true;
    $("pageLoader").hidden = false;
    const old = current; current = null;
    try { await old?.cleanup?.(); } catch (e) { console.error("Cleanup:", e); }
    if (token !== version) return;
    const target = $("pageContent");
    target.replaceChildren();
    try {
      const result = await Promise.all([
        fetch(nav.getPath(id,"html"), { signal:currentController.signal, cache:"no-cache" }).then(r => {
          if (!r.ok) throw new Error("HTML: " + r.status);
          return r.text();
        }),
        asset(nav.getPath(id,"css"), "css"),
        asset(nav.getPath(id,"js"), "js")
      ]);
      if (token !== version) return;
      const module = registry.get(id);
      if (!module) throw new Error("Модуль не зарегистрирован: " + id);
      target.innerHTML = result[0]; // local, fixed-route HTML templates only
      current = module;
      await module.init({ ...context, container:target, signal:currentController.signal });
      if (token !== version) return;
    } catch (error) {
      if (token !== version) return;
      console.error("Restaurant page:", error);
      target.replaceChildren();
      const box=document.createElement("div");box.className="page-error";
      const title=document.createElement("h2");title.textContent="Не удалось загрузить раздел";
      const msg=document.createElement("p");msg.textContent=error.message;
      const retry=document.createElement("button");retry.textContent="Повторить";retry.onclick=()=>load(id,context);
      box.append(title,msg,retry);target.append(box);
    } finally {
      if(token === version) { $("pageLoader").hidden = true; target.hidden = false; $("mainContent").scrollTop = 0; }
    }
  }
  window.RestaurantPageLoader = Object.freeze({ register, load });
})();
