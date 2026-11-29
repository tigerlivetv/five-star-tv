const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return reply({ error: "POST request သာ လက်ခံပါသည်။" }, 405);
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const secret = Deno.env.get("FIVE_STAR_SECRET_KEY");

    if (!url || !secret) {
      return reply({ error: "Server configuration မပြည့်စုံပါ။" }, 500);
    }

    const body = await req.json();
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const deviceId = typeof body.deviceId === "string"
      ? body.deviceId.trim()
      : "";

    if (!token || token.length > 500 || !deviceId || deviceId.length > 200) {
      return reply({ error: "Session အချက်အလက် မမှန်ပါ။" }, 400);
    }

    const tokenHash = await sha256(token);
    const deviceHash = await sha256(deviceId);

    const query = new URLSearchParams({
      select: "plan_months,activated_at,expires_at,device_hash,disabled_at",
      session_token_hash: `eq.${tokenHash}`,
      limit: "1",
    });

    const result = await fetch(
      `${url}/rest/v1/access_codes?${query}`,
      {
        headers: {
          apikey: secret,
          "Content-Type": "application/json",
        },
      },
    );

    if (!result.ok) {
      const errorText = await result.text();
      console.error("verify-session database error:", result.status, errorText);
      return reply({ error: "Session စစ်ဆေးရာတွင် Database အမှားရှိနေပါသည်။" }, 500);
    }

    const rows = await result.json();

    if (!Array.isArray(rows) || rows.length === 0) {
      return reply({ valid: false, error: "Session မမှန်ပါ။" }, 401);
    }

    const record = rows[0];

    if (record.disabled_at) {
      return reply({ valid: false, error: "ဤ Access Code ကို ပိတ်ထားပါသည်။" }, 403);
    }

    if (!record.device_hash || record.device_hash !== deviceHash) {
      return reply({ valid: false, error: "ဤ Device အတွက် Session မမှန်ပါ။" }, 403);
    }

    if (
      !record.activated_at ||
      !record.expires_at ||
      new Date(record.expires_at).getTime() <= Date.now()
    ) {
      return reply({ valid: false, error: "Session သက်တမ်းကုန်ဆုံးပါပြီ။" }, 403);
    }

    const remainingDays = Math.max(
      0,
      Math.ceil(
        (new Date(record.expires_at).getTime() - Date.now()) / 86400000,
      ),
    );

    return reply({
      valid: true,
      activated_at: record.activated_at,
      expires_at: record.expires_at,
      plan_months: Number(record.plan_months),
      remaining_days: remainingDays,
    });
  } catch {
    return reply({ error: "Session စစ်ဆေးရာတွင် အမှားရှိနေပါသည်။" }, 500);
  }
});
