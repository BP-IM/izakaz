
/* IZAKAZ v0.3.0 — Restaurant Application Shell */

document.addEventListener("DOMContentLoaded", async () => {
  "use strict";

  const $ = id => document.getElementById(id);

  const auth = window.izakazAuth;
  const nav = window.RestaurantNavigation;
  const loader = window.RestaurantPageLoader;
  const ui = window.RestaurantUI;

  let access = null;

  const mobile = () => window.innerWidth <= 850;

  function closeMenu() {
    $("sidebar").classList.remove("mobile-open");
    $("sidebarOverlay").hidden = true;

    if (mobile()) {
      $("sidebarToggle").setAttribute(
        "aria-expanded",
        "false"
      );
    }
  }

  function route() {
    const id = location.hash.slice(1);

    return nav.getPage(id)?.enabled
      ? id
      : nav.defaultPage;
  }

  async function open(id) {
    const page = nav.getPage(id);
    if (!page) return;

    $("headerTitle").textContent = page.title;
    $("headerSubtitle").textContent = page.subtitle;

    document.title =
      `${page.title} — IZAKAZ Restaurant`;

    document.querySelectorAll(".nav-item").forEach(button => {
      const selected = button.dataset.page === id;

      button.classList.toggle("active", selected);

      if (selected) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    });

    await loader.load(id, {
      access,
      db: window.izakazDB,
      ui,
      navigate
    });
  }

  function navigate(id) {
    if (!nav.getPage(id)?.enabled) return;

    closeMenu();

    if (location.hash === "#" + id) {
      open(id);
    } else {
      location.hash = id;
    }
  }

  function menu() {
    const target = $("sidebarMenu");
    target.replaceChildren();

    for (const page of nav.menu) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nav-item";
      btn.dataset.page = page.id;
      btn.disabled = !page.enabled;
      btn.title = page.title;

      const icon = document.createElement("span");
      icon.className = "nav-icon";
      icon.textContent = page.icon;

      const label = document.createElement("span");
      label.className = "nav-text";
      label.textContent = page.title;

      btn.append(icon, label);

      btn.addEventListener(
        "click",
        () => navigate(page.id)
      );

      target.append(btn);
    }
  }

  $("sidebarToggle").addEventListener("click", () => {
    if (mobile()) {
      const isOpen = $("sidebar")
        .classList.toggle("mobile-open");

      $("sidebarOverlay").hidden = !isOpen;

      $("sidebarToggle").setAttribute(
        "aria-expanded",
        String(isOpen)
      );
    } else {
      const collapsed = document.body
        .classList.toggle("sidebar-collapsed");

      $("sidebarToggle").setAttribute(
        "aria-expanded",
        String(!collapsed)
      );

      try {
        localStorage.setItem(
          "izakaz-restaurant-sidebar-collapsed",
          String(collapsed)
        );
      } catch (_) {}
    }
  });

  $("sidebarOverlay").addEventListener(
    "click",
    closeMenu
  );

  $("logoutBtn").addEventListener("click", async () => {
    const btn = $("logoutBtn");
    btn.disabled = true;

    try {
      await auth.logout();
    } catch (error) {
      btn.disabled = false;

      ui.toast(
        "Не удалось выйти: " + error.message,
        "error"
      );
    }
  });

  window.addEventListener("hashchange", () => {
    if (!access) return;

    const id = route();

    if (location.hash !== "#" + id) {
      history.replaceState(null, "", "#" + id);
    }

    closeMenu();
    open(id);
  });

  try {
    if (!ui) {
      throw new Error(
        "RestaurantUI не загружен. Проверьте index.html."
      );
    }

    access = await auth.protectPage("restaurant");
    if (!access) return;

    $("userName").textContent = access.fullName;

    $("userAvatar").textContent =
      access.fullName.trim().charAt(0).toUpperCase()
      || "R";

    $("userRestaurant").textContent =
      access.restaurant.name;

    menu();

    try {
      if (
        localStorage.getItem(
          "izakaz-restaurant-sidebar-collapsed"
        ) === "true" &&
        !mobile()
      ) {
        document.body.classList.add(
          "sidebar-collapsed"
        );

        $("sidebarToggle").setAttribute(
          "aria-expanded",
          "false"
        );
      }
    } catch (_) {}

    $("restaurantApp").hidden = false;

    const first = route();

    if (location.hash !== "#" + first) {
      history.replaceState(null, "", "#" + first);
    }

    await open(first);

  } catch (error) {
    console.error("Restaurant startup:", error);

    $("restaurantApp").hidden = true;

    $("restaurantFatal").textContent =
      "Ошибка запуска Restaurant Panel: " +
      error.message;

    $("restaurantFatal").hidden = false;
  }
});
