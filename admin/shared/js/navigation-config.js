
// IZAKAZ v0.3.0 — Navigation Configuration

(function () {
  "use strict";

  const menu = [
    {
      id: "dashboard",
      title: "Главная",
      subtitle: "Панель управления",
      icon: "⌂",
      enabled: true
    },
    {
      id: "restaurants",
      title: "Рестораны",
      subtitle: "Управление ресторанами",
      icon: "▣",
      enabled: true
    },
    {
      id: "employees",
      title: "Сотрудники",
      subtitle: "Управление сотрудниками",
      icon: "♙",
      enabled: true
    },
    {
      id: "products",
      title: "Товары",
      subtitle: "Управление товарами",
      icon: "▦",
      enabled: true
    },
    {
      id: "schedules",
      title: "График поставок",
      subtitle: "Управление графиком поставок",
      icon: "▤",
      enabled: true
    },
    {
      id: "requests",
      title: "Заявки",
      subtitle: "Заявки от ресторанов",
      icon: "☷",
      enabled: true
    },
    {
      id: "audit",
      title: "История действий",
      subtitle: "Журнал изменений",
      icon: "◷",
      enabled: true
    },
    {
      id: "settings",
      title: "Настройки",
      subtitle: "Параметры системы",
      icon: "⚙",
      enabled: true
    }
  ];

  const defaultPage = "dashboard";

  function getPage(id) {
    return menu.find(page => page.id === id) || null;
  }

  function getPath(id, extension) {
    const page = getPage(id);

    if (!page) {
      throw new Error("Страница не найдена: " + id);
    }

    const base = `pages/${page.id}/${page.id}`;

    return `${base}.${extension}`;
  }

  window.AdminNavigation = Object.freeze({
    menu,
    defaultPage,
    getPage,
    getPath
  });
})();
