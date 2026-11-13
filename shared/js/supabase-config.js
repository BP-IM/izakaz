// IZAKAZ v0.3.0 — Supabase Configuration

(function () {
  "use strict";

  const SUPABASE_URL =
    "https://ierpjduoxbhfpzoxsvwi.supabase.co";

  const SUPABASE_KEY =
    "sb_publishable_RUCnZgnZEsScLnhgGs2nZA_XPuRPPMQ";

  if (!window.supabase?.createClient) {
    throw new Error("Supabase SDK не загружен");
  }

  window.izakazDB = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY,
    {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      }
    }
  );
})();