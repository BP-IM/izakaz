
import { withSupabase } from "npm:@supabase/server@1";

// =============================================
// IZAKAZ v0.3.0
// CREATE EMPLOYEE + AUDIT LOG
// =============================================

type CreateEmployeeBody = {
  full_name?: unknown;
  email?: unknown;
  password?: unknown;
  restaurant_id?: unknown;
};

function respond(
  body: Record<string, unknown>,
  status = 200
): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

const EMAIL_PATTERN =
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default {
  fetch: withSupabase(
    { auth: "user" },
    async (request, ctx) => {

      if (request.method !== "POST") {
        return respond(
          {
            success: false,
            error: "Method not allowed"
          },
          405
        );
      }

      try {
        // =====================================
        // 1. VERIFY ADMIN
        // =====================================

        const adminId = ctx.userClaims?.id;

        if (!adminId) {
          return respond(
            {
              success: false,
              error: "Необходима авторизация"
            },
            401
          );
        }

        const {
          data: admin,
          error: adminError
        } = await ctx.supabase
          .from("restaurant_members")
          .select("role, is_active")
          .eq("user_id", adminId)
          .single();

        if (
          adminError ||
          !admin ||
          admin.role !== "admin" ||
          admin.is_active !== true
        ) {
          return respond(
            {
              success: false,
              error: "Доступ разрешен только администратору"
            },
            403
          );
        }

        // =====================================
        // 2. READ REQUEST
        // =====================================

        let body: CreateEmployeeBody;

        try {
          body = await request.json();

          if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
          ) {
            throw new Error("Invalid request body");
          }
        } catch {
          return respond(
            {
              success: false,
              error: "Некорректные данные запроса"
            },
            400
          );
        }

        const fullName =
          typeof body.full_name === "string"
            ? body.full_name.trim()
            : "";

        const email =
          typeof body.email === "string"
            ? body.email.trim().toLowerCase()
            : "";

        const password =
          typeof body.password === "string"
            ? body.password
            : "";

        const restaurantId =
          typeof body.restaurant_id === "string"
            ? body.restaurant_id.trim()
            : "";

        // =====================================
        // 3. VALIDATION
        // =====================================

        if (
          fullName.length < 2 ||
          fullName.length > 150
        ) {
          return respond(
            {
              success: false,
              error: "ФИО должно содержать от 2 до 150 символов"
            },
            400
          );
        }

        if (
          email.length > 254 ||
          !EMAIL_PATTERN.test(email)
        ) {
          return respond(
            {
              success: false,
              error: "Введите корректный Email"
            },
            400
          );
        }

        if (
          password.length < 6 ||
          password.length > 128
        ) {
          return respond(
            {
              success: false,
              error: "Пароль должен содержать от 6 до 128 символов"
            },
            400
          );
        }

        if (!UUID_PATTERN.test(restaurantId)) {
          return respond(
            {
              success: false,
              error: "Некорректный ID ресторана"
            },
            400
          );
        }

        // =====================================
        // 4. CHECK RESTAURANT
        // =====================================

        const {
          data: restaurant,
          error: restaurantError
        } = await ctx.supabase
          .from("restaurants")
          .select("id, name, is_active")
          .eq("id", restaurantId)
          .single();

        if (
          restaurantError ||
          !restaurant ||
          restaurant.is_active !== true
        ) {
          return respond(
            {
              success: false,
              error: "Ресторан не найден или неактивен"
            },
            400
          );
        }

        // =====================================
        // 5. CREATE AUTH ACCOUNT
        // =====================================

        const {
          data: created,
          error: createError
        } = await ctx.supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: fullName
          }
        });

        if (createError) {
          console.error(
            "Auth create failed:",
            createError.message
          );

          return respond(
            {
              success: false,
              error: createError.message
            },
            400
          );
        }

        const userId = created.user?.id;

        if (!userId) {
          console.error(
            "Auth created user but returned no user ID"
          );

          return respond(
            {
              success: false,
              error: "Не удалось получить ID нового сотрудника"
            },
            500
          );
        }

        // =====================================
        // 6. SAVE PROFILE AND MEMBERSHIP
        // =====================================

        try {
          const {
            error: profileError
          } = await ctx.supabaseAdmin
            .from("profiles")
            .upsert(
              {
                id: userId,
                full_name: fullName
              },
              {
                onConflict: "id"
              }
            );

          if (profileError) {
            throw new Error(
              "Ошибка создания профиля: " +
              profileError.message
            );
          }

          const {
            error: memberError
          } = await ctx.supabaseAdmin
            .from("restaurant_members")
            .insert({
              user_id: userId,
              restaurant_id: restaurantId,
              role: "restaurant",
              is_active: true
            });

          if (memberError) {
            throw new Error(
              "Ошибка привязки сотрудника: " +
              memberError.message
            );
          }

        } catch (error) {
          console.error(
            "Employee data save failed:",
            error
          );

          // Roll back newly created Auth user.
          // Related records use ON DELETE CASCADE.
          const {
            error: rollbackError
          } = await ctx.supabaseAdmin.auth.admin
            .deleteUser(userId);

          if (rollbackError) {
            console.error(
              "Employee rollback failed:",
              rollbackError.message
            );
          }

          return respond(
            {
              success: false,
              error: rollbackError
                ? "Регистрация не завершена. Проверьте Auth и таблицы перед повтором."
                : "Не удалось сохранить данные сотрудника"
            },
            500
          );
        }

        // =====================================
        // 7. AUDIT: EMPLOYEE CREATED
        // =====================================

        // The employee has already been created.
        // Audit failure must not trigger account rollback
        // or incorrectly claim that registration failed.

        let auditLogged = false;

        try {
          const {
            error: auditError
          } = await ctx.supabaseAdmin
            .from("audit_logs")
            .insert({
              actor_id: adminId,
              target_user_id: userId,
              action: "employee_created",
              restaurant_id: restaurantId,
              old_data: null,
              new_data: {
                full_name: fullName,
                restaurant_id: restaurantId,
                role: "restaurant",
                is_active: true
              }
            });

          if (auditError) {
            console.error(
              "AUDIT FAILURE: employee_created",
              {
                actor_id: adminId,
                target_user_id: userId,
                error: auditError.message
              }
            );
          } else {
            auditLogged = true;
          }

        } catch (auditError) {
          console.error(
            "AUDIT EXCEPTION: employee_created",
            {
              actor_id: adminId,
              target_user_id: userId,
              error: auditError instanceof Error
                ? auditError.message
                : "Unknown audit error"
            }
          );
        }

        // =====================================
        // 8. SUCCESS
        // =====================================

        console.info("Employee created:", {
          actor_id: adminId,
          target_user_id: userId,
          restaurant_id: restaurantId,
          audit_logged: auditLogged
        });

        return respond({
          success: true,
          user_id: userId,
          restaurant_id: restaurantId,
          audit_logged: auditLogged,
          message: "Сотрудник успешно создан"
        });

      } catch (error) {
        console.error(
          "Create employee unexpected error:",
          error instanceof Error
            ? error.message
            : "Unknown error"
        );

        return respond(
          {
            success: false,
            error: "Внутренняя ошибка сервера"
          },
          500
        );
      }
    }
  )
};
