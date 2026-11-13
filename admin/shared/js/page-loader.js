
// IZAKAZ v0.3.0 — Dynamic Page Loader

(function () {
  "use strict";

  const navigation = window.AdminNavigation;

  const registeredPages = new Map();
  const loadedScripts = new Map();
  const loadedStyles = new Map();

  let currentPage = null;
  let requestController = null;
  let version = 0;

  const $ = id => document.getElementById(id);

  function register(id, module) {
    if (!navigation.getPage(id)) {
      throw new Error("Unknown page: " + id);
    }

    if (!module || typeof module.init !== "function") {
      throw new Error(
        "Page module must provide init(): " + id
      );
    }

    registeredPages.set(id, module);
  }

  function loadScript(src) {
    if (loadedScripts.has(src)) {
      return loadedScripts.get(src);
    }

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;

      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("Не удалось загрузить JS: " + src));
      };

      document.head.appendChild(script);
    });

    loadedScripts.set(src, promise);

    promise.catch(() => {
      loadedScripts.delete(src);
    });

    return promise;
  }

  function loadStyle(href) {
    if (loadedStyles.has(href)) {
      return loadedStyles.get(href);
    }

    const promise = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;

      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        reject(new Error("Не удалось загрузить CSS: " + href));
      };

      document.head.appendChild(link);
    });

    loadedStyles.set(href, promise);

    promise.catch(() => {
      loadedStyles.delete(href);
    });

    return promise;
  }

  function showLoading() {
    $("pageContent").hidden = true;
    $("pageLoader").hidden = false;
  }

  function showContent() {
    $("pageLoader").hidden = true;
    $("pageContent").hidden = false;
  }

  async function load(id, context = {}) {
    const page = navigation.getPage(id);

    if (!page || !page.enabled) {
      throw new Error("Страница недоступна: " + id);
    }

    const currentVersion = ++version;

    if (requestController) {
      requestController.abort();
    }

    const controller = new AbortController();
    requestController = controller;

    showLoading();

    // Detach first: overlapping navigations must never clean up
    // the same module twice or leave an initializing module alive.
    const previousPage = currentPage;
    currentPage = null;

    if (previousPage?.cleanup) {
      try {
        await previousPage.cleanup();
      } catch (error) {
        console.error("Page cleanup:", error);
      }
    }

    if (currentVersion !== version) return;

    const container = $("pageContent");
    container.replaceChildren();

    if (currentVersion !== version) return;

    try {
      const htmlPath = navigation.getPath(id, "html");
      const cssPath = navigation.getPath(id, "css");
      const jsPath = navigation.getPath(id, "js");

      const htmlRequest = fetch(htmlPath, {
        signal: controller.signal,
        cache: "no-cache"
      }).then(async response => {
        if (!response.ok) {
          throw new Error(
            `Ошибка загрузки страницы: ${response.status}`
          );
        }

        return response.text();
      });

      const [html] = await Promise.all([
        htmlRequest,
        loadStyle(cssPath),
        loadScript(jsPath)
      ]);

      if (currentVersion !== version) return;

      const module = registeredPages.get(id);

      if (!module) {
        throw new Error("JS-модуль не зарегистрирован: " + id);
      }

      container.innerHTML = html;

      // Mark active before async init, so the next navigation
      // invokes cleanup even while initialization is pending.
      currentPage = module;

      // init() должен завершить загрузку данных
      // до того, как будет показана страница.
      await module.init({
        container,
        signal: controller.signal,
        ...context
      });

      if (currentVersion !== version) return;

      $("mainContent").scrollTop = 0;

      showContent();

    } catch (error) {
      if (currentVersion !== version) return;

      if (error.name === "AbortError") return;

      console.error("Page loader error:", error);

      container.replaceChildren();

      const errorBox = document.createElement("section");
      errorBox.className = "page-error";

      const title = document.createElement("h2");
      title.textContent = "Не удалось загрузить страницу";

      const description = document.createElement("p");
      description.textContent = error.message;

      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-primary";
      retry.textContent = "Повторить";

      retry.addEventListener("click", () => {
        load(id, context);
      });

      errorBox.append(title, description, retry);
      container.appendChild(errorBox);

      showContent();
    }
  }

  window.AdminPageLoader = Object.freeze({
    register,
    load
  });
})();
