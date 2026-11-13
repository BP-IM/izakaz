
// IZAKAZ v0.3.0 — Admin Application

document.addEventListener("DOMContentLoaded", async () => {
  "use strict";

  const auth = window.izakazAuth;
  const navigation = window.AdminNavigation;
  const loader = window.AdminPageLoader;
  const ui = window.AdminUI;

  const $ = id => document.getElementById(id);

  let access = null;

  const isMobile = () => window.innerWidth <= 850;

  function buildMenu() {
    const menu = $("sidebarMenu");
    menu.replaceChildren();

    for (const page of navigation.menu) {
      const button = document.createElement("button");

      button.type = "button";
      button.className = "nav-item";
      button.dataset.page = page.id;
      button.title = page.title;
      button.disabled = !page.enabled;

      const icon = document.createElement("span");
      icon.className = "nav-icon";
      icon.textContent = page.icon;

      const text = document.createElement("span");
      text.className = "nav-text";
      text.textContent = page.title;

      button.append(icon, text);

      button.addEventListener("click", () => {
        if (!page.enabled) return;

        closeMobileMenu();
        navigate(page.id);
      });

      menu.appendChild(button);
    }
  }

  function updateHeader(pageId) {
    const page = navigation.getPage(pageId);

    if (!page) return;

    $("headerTitle").textContent = page.title;
    $("headerSubtitle").textContent = page.subtitle;

    document.title = `${page.title} — IZAKAZ Admin`;

    document.querySelectorAll(".nav-item").forEach(item => {
      const active = item.dataset.page === pageId;

      item.classList.toggle("active", active);

      if (active) {
        item.setAttribute("aria-current", "page");
      } else {
        item.removeAttribute("aria-current");
      }
    });
  }

  function getCurrentRoute() {
    const requested = location.hash.replace(/^#/, "");

    const page = navigation.getPage(requested);

    if (page && page.enabled) {
      return requested;
    }

    return navigation.defaultPage;
  }

  function navigate(pageId) {
    const page = navigation.getPage(pageId);

    if (!page || !page.enabled) return;

    if (location.hash === `#${pageId}`) {
      openPage(pageId);
    } else {
      location.hash = pageId;
    }
  }

  async function openPage(pageId) {
    updateHeader(pageId);

    await loader.load(pageId, {
      access,
      db: window.izakazDB,
      ui,
      navigate
    });
  }

  function setCollapsed(collapsed) {
    document.body.classList.toggle(
      "sidebar-collapsed",
      collapsed
    );

    $("sidebarToggle").setAttribute(
      "aria-expanded",
      String(!collapsed)
    );

    try {
      localStorage.setItem(
        "izakaz-admin-sidebar-collapsed",
        String(collapsed)
      );
    } catch (_) {}
  }

  function closeMobileMenu() {
    $("sidebar").classList.remove("mobile-open");
    $("sidebarOverlay").hidden = true;

    if (isMobile()) {
      $("sidebarToggle").setAttribute(
        "aria-expanded",
        "false"
      );
    }
  }

  function toggleSidebar() {
    if (isMobile()) {
      const open = $("sidebar")
        .classList.toggle("mobile-open");

      $("sidebarOverlay").hidden = !open;
      $("sidebarToggle").setAttribute(
        "aria-expanded",
        String(open)
      );

      return;
    }

    const collapsed = document.body.classList.contains(
      "sidebar-collapsed"
    );

    setCollapsed(!collapsed);
  }

  $("sidebarToggle").addEventListener(
    "click",
    toggleSidebar
  );

  $("sidebarOverlay").addEventListener(
    "click",
    closeMobileMenu
  );

  window.addEventListener("hashchange", () => {
    if (!access) return;

    const route = getCurrentRoute();

    if (location.hash !== `#${route}`) {
      history.replaceState(null, "", `#${route}`);
    }

    closeMobileMenu();
    openPage(route);
  });

  $("logoutBtn").addEventListener("click", async () => {
    try {
      await auth.logout();
    } catch (error) {
      ui.toast("Ошибка выхода: " + error.message);
    }
  });

  try {
    access = await auth.protectPage("admin");

    if (!access) return;

    $("userName").textContent = access.fullName;

    $("userAvatar").textContent =
      access.fullName.trim().charAt(0).toUpperCase() || "A";

    buildMenu();

    try {
      if (
        localStorage.getItem(
          "izakaz-admin-sidebar-collapsed"
        ) === "true"
      ) {
        setCollapsed(true);
      }
    } catch (_) {}

    $("adminApp").hidden = false;

    const firstPage = getCurrentRoute();

    if (location.hash !== `#${firstPage}`) {
      history.replaceState(null, "", `#${firstPage}`);
    }

    await openPage(firstPage);

  } catch (error) {
    console.error("Admin initialization:", error);

    alert(
      "Ошибка запуска Admin Panel: " + error.message
    );
  }
});
