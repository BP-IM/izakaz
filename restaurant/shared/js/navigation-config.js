
/* IZAKAZ v0.3.0 — Restaurant Navigation */

(function () {
  "use strict";

  const menu = [
    {
      id: "dashboard",
      title: "Главная",
      subtitle: "Панель ресторана",
      icon: "⌂",
      enabled: true
    },
    {
      id: "orders",
      title: "Заказы",
      subtitle: "Модуль заказов",
      icon: "▤",
      enabled: true
    },
    {
      id: "deliveries",
      title: "Поставки",
      subtitle: "Модуль поставок",
      icon: "▣",
      enabled: true
    },
    {
      id: "inventory",
      title: "Инвентаризация",
      subtitle: "Модуль инвентаризации",
      icon: "▦",
      enabled: true
    },
    {
      id: "requests",
      title: "Заявки",
      subtitle: "Модуль заявок",
      icon: "☷",
      enabled: true
    },
    {
      id: "settings",
      title: "Настройки",
      subtitle: "Параметры ресторана",
      icon: "⚙",
      enabled: true
    }
  ];

  function getPage(id) {
    return menu.find(page => page.id === id) || null;
  }

  function getPath(id, ext) {
    return `pages/${id}/${id}.${ext}`;
  }

  window.RestaurantNavigation = Object.freeze({
    menu,
    defaultPage: "dashboard",
    getPage,
    getPath
  });
})();
