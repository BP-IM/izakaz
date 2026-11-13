
import { withSupabase } from "npm:@supabase/server@1";

// =============================================
// IZAKAZ v0.3.0
// UPDATE EMPLOYEE PASSWORD + AUDIT LOG
// =============================================

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reply(
  data: Record<string, unknown>,
  status = 200
): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}

export default {
  fetch: withSupabase(
    { auth: "user" },
    async (request, ctx) => {

      if (request.method !== "POST") {
        return reply(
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
          return reply(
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
          admin?.role !== "admin" ||
          admin.is_active !== true
        ) {
          return reply(
            {
              success: false,
              error: "Доступ запрещен"
            },
            403
          );
        }

        // =====================================
        // 2. READ REQUEST
        // =====================================

        let body: Record<string, unknown>;

        try {
          body = await request.json();

          if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
          ) {
            throw new Error("Invalid body");
          }
        } catch {
          return reply(
            {
              success: false,
              error: "Некорректный запрос"
            },
            400
          );
        }

        const userId =
          typeof body.user_id === "string"
            ? body.user_id.trim()
            : "";

        const password =
          typeof body.password === "string"
            ? body.password
            : "";

        // =====================================
        // 3. VALIDATION
        // =====================================

        if (!UUID_RE.test(userId)) {
          return reply(
            {
              success: false,
              error: "Некорректный ID"
            },
            400
          );
        }

        if (
          password.length < 6 ||
          password.length > 128
        ) {
          return reply(
            {
              success: false,
              error: "Пароль должен содержать от 6 до 128 символов"
            },
            400
          );
        }

        if (userId === adminId) {
          return reply(
            {
              success: false,
              error: "Нельзя изменить пароль администратора здесь"
            },
            403
          );
        }

        // =====================================
        // 4. VERIFY TARGET EMPLOYEE
        // =====================================

        const {
          data: employee,
          error: employeeError
        } = await ctx.supabase
          .from("restaurant_members")
          .select("user_id, role, restaurant_id")
          .eq("user_id", userId)
          .single();

        if (
          employeeError ||
          !employee ||
          employee.role !== "restaurant"
        ) {
          return reply(
            {
              success: false,
              error: "Сотрудник ресторана не найден"
            },
            404
          );
        }

        // =====================================
        // 5. UPDATE PASSWORD
        // =====================================

        // Privileged Auth operation.
        // The password never enters public tables.

        const {
          error: updateError
        } = await ctx.supabaseAdmin.auth.admin
          .updateUserById(userId, {
            password
          });

        if (updateError) {
          console.error(
            "Password update failed:",
            updateError.message
          );

          return reply(
            {
              success: false,
              error: "Не удалось изменить пароль"
            },
            500
          );
        }

        // =====================================
        // 6. AUDIT: PASSWORD CHANGED
        // =====================================

        // Password has already been changed in Auth.
        // If audit insertion fails, preserve the
        // successful result and report audit status.

        let auditLogged = false;

        try {
          const {
            error: auditError
          } = await ctx.supabaseAdmin
            .from("audit_logs")
            .insert({
              actor_id: adminId,
              target_user_id: userId,
              action: "password_changed",
              restaurant_id: employee.restaurant_id,
              old_data: null,
              new_data: {
                password_changed: true
              }
            });

          if (auditError) {
            console.error(
              "AUDIT FAILURE: password_changed",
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
            "AUDIT EXCEPTION: password_changed",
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
        // 7. SUCCESS
        // =====================================

        console.info(
          "Employee password updated:",
          {
            actor_id: adminId,
            target_user_id: userId,
            audit_logged: auditLogged
          }
        );

        return reply({
          success: true,
          audit_logged: auditLogged,
          message: "Пароль успешно изменен"
        });

      } catch (error) {
        console.error(
          "Update employee password:",
          error instanceof Error
            ? error.message
            : "Unknown error"
        );

        return reply(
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
