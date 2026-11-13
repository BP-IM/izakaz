
import { withSupabase } from "npm:@supabase/server@1";

// =============================================
// IZAKAZ v0.3.0
// DELETE EMPLOYEE + AUDIT LOG
// =============================================

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
        // 2. VALIDATE REQUEST
        // =====================================

        let body: Record<string, unknown>;

        try {
          body = await request.json();

          if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
          ) {
            throw new Error("Invalid request");
          }
        } catch {
          return respond(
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

        if (!UUID_PATTERN.test(userId)) {
          return respond(
            {
              success: false,
              error: "Некорректный ID сотрудника"
            },
            400
          );
        }

        // Never delete the caller.
        if (userId === adminId) {
          return respond(
            {
              success: false,
              error: "Нельзя удалить собственный аккаунт"
            },
            403
          );
        }

        // =====================================
        // 3. VERIFY EMPLOYEE ROLE
        // =====================================

        const {
          data: employee,
          error: employeeError
        } = await ctx.supabase
          .from("restaurant_members")
          .select(
            "user_id, restaurant_id, role, is_active"
          )
          .eq("user_id", userId)
          .single();

        if (
          employeeError ||
          !employee ||
          employee.role !== "restaurant"
        ) {
          return respond(
            {
              success: false,
              error: "Сотрудник ресторана не найден"
            },
            404
          );
        }

        // =====================================
        // 4. READ EMPLOYEE NAME
        // =====================================

        const {
          data: profile,
          error: profileError
        } = await ctx.supabase
          .from("profiles")
          .select("full_name")
          .eq("id", userId)
          .single();

        if (profileError || !profile) {
          return respond(
            {
              success: false,
              error: "Профиль сотрудника не найден"
            },
            404
          );
        }

        const employeeSnapshot = {
          full_name: profile.full_name,
          restaurant_id: employee.restaurant_id,
          role: employee.role,
          is_active: employee.is_active
        };

        // =====================================
        // 5. DELETE AUTH ACCOUNT
        // =====================================

        // Hard delete. Existing ON DELETE CASCADE
        // references will remove profile and membership.

        const {
          error: deleteError
        } = await ctx.supabaseAdmin.auth.admin
          .deleteUser(userId, false);

        if (deleteError) {
          console.error(
            "Employee deletion failed:",
            {
              actor_id: adminId,
              target_user_id: userId,
              error: deleteError.message
            }
          );

          return respond(
            {
              success: false,
              error: "Не удалось удалить сотрудника. Проверьте связанные данные."
            },
            500
          );
        }

        // =====================================
        // 6. AUDIT LOG
        // =====================================

        // Account deletion already succeeded.
        // The audit record must preserve IDs and
        // a non-sensitive employee snapshot.

        let auditLogged = false;

        try {
          const {
            error: auditError
          } = await ctx.supabaseAdmin
            .from("audit_logs")
            .insert({
              actor_id: adminId,
              target_user_id: userId,
              action: "employee_deleted",
              restaurant_id: employee.restaurant_id,
              old_data: employeeSnapshot,
              new_data: null
            });

          if (auditError) {
            console.error(
              "AUDIT FAILURE: employee_deleted",
              {
                actor_id: adminId,
                target_user_id: userId,
                error: auditError.message
              }
            );
          } else {
            auditLogged = true;
          }

        } catch (error) {
          console.error(
            "AUDIT EXCEPTION: employee_deleted",
            {
              actor_id: adminId,
              target_user_id: userId,
              error: error instanceof Error
                ? error.message
                : "Unknown error"
            }
          );
        }

        // =====================================
        // 7. SUCCESS
        // =====================================

        console.info(
          "Employee deleted:",
          {
            actor_id: adminId,
            target_user_id: userId,
            audit_logged: auditLogged
          }
        );

        return respond({
          success: true,
          user_id: userId,
          audit_logged: auditLogged,
          message: "Сотрудник успешно удален"
        });

      } catch (error) {
        console.error(
          "Delete employee:",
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
