// IZAKAZ v0.3.0 — Auth Service

(function () {
  "use strict";

  const db = window.izakazDB;

  if (!db) {
    throw new Error("Supabase клиенті табылмады");
  }

  const ROOT = new URL(
    document.currentScript
      ? "../../"
      : "/",
    document.currentScript?.src || location.href
  );

  function appUrl(path) {
    return new URL(path, ROOT).href;
  }

  async function login(email, password) {
    const { data, error } =
      await db.auth.signInWithPassword({
        email: email.trim(),
        password
      });

    if (error) {
      throw new Error("Неверный email или пароль");
    }

    try {
      const access = await getAccess();

      if (!access) {
        await db.auth.signOut();
        throw new Error(
          "У вас нет доступа к системе. Обратитесь к администратору."
        );
      }

      return access;
    } catch (error) {
      await db.auth.signOut();
      throw error;
    }
  }

  async function getAccess() {
    const { data: userData, error: userError } =
      await db.auth.getUser();

    if (userError || !userData.user) {
      return null;
    }

    const user = userData.user;

    const { data: membership, error: memberError } =
      await db
        .from("restaurant_members")
        .select("role, restaurant_id, is_active")
        .eq("user_id", user.id)
        .maybeSingle();

    if (memberError) {
      throw new Error(
        "Ошибка проверки доступа: " + memberError.message
      );
    }

    if (!membership || !membership.is_active) {
      return null;
    }

    const { data: profile, error: profileError } =
      await db
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();

    if (profileError) {
      throw new Error(
        "Ошибка загрузки профиля: " + profileError.message
      );
    }

    if (membership.role === "admin") {
      return {
        user,
        role: "admin",
        fullName: profile?.full_name || user.email,
        restaurant: null
      };
    }

    if (
      membership.role !== "restaurant" ||
      !membership.restaurant_id
    ) {
      return null;
    }

    const { data: restaurant, error: restaurantError } =
      await db
        .from("restaurants")
        .select("id, code, name, is_active")
        .eq("id", membership.restaurant_id)
        .maybeSingle();

    if (restaurantError) {
      throw new Error(
        "Ошибка загрузки ресторана: " +
        restaurantError.message
      );
    }

    if (!restaurant || !restaurant.is_active) {
      return null;
    }

    return {
      user,
      role: "restaurant",
      fullName: profile?.full_name || user.email,
      restaurant
    };
  }

  function redirectByRole(access) {
    if (access.role === "admin") {
      window.location.replace(appUrl("admin/"));
    } else if (access.role === "restaurant") {
      window.location.replace(appUrl("restaurant/"));
    }
  }

  async function logout() {
    const { error } = await db.auth.signOut();

    if (error) {
      throw error;
    }

    window.location.replace(appUrl("index.html"));
  }

  async function protectPage(requiredRole) {
    const access = await getAccess();

    if (!access) {
      window.location.replace(appUrl("index.html"));
      return null;
    }

    if (access.role !== requiredRole) {
      redirectByRole(access);
      return null;
    }

    return access;
  }

  window.izakazAuth = {
    login,
    logout,
    getAccess,
    redirectByRole,
    protectPage,
    appUrl
  };
})();