const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

function yangonDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Yangon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value || "";

  return `${get("year")}-${get("month")}-${get("day")}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseSecret = Deno.env.get("FIVE_STAR_SECRET_KEY");
    const footballKey = Deno.env.get("APIFOOTBALL_KEY");

    if (!supabaseUrl || !supabaseSecret || !footballKey) {
      return json({ error: "Server configuration မပြည့်စုံပါ။" }, 500);
    }

    const date = yangonDate();
    const dbHeaders = {
      apikey: supabaseSecret,
      Authorization: `Bearer ${supabaseSecret}`,
      "Content-Type": "application/json",
    };

    const cacheUrl =
      `${supabaseUrl}/rest/v1/home_live_scores_cache` +
      `?cache_date=eq.${date}&select=data,fetched_at&limit=1`;

    const cacheRes = await fetch(cacheUrl, {
      headers: dbHeaders,
    });

    if (!cacheRes.ok) {
      console.error("Cache read failed:", await cacheRes.text());
      return json({ error: "Live Scores Cache ကို ဖတ်မရပါ။ SQL Migration Run လုပ်ပါ။" }, 500);
    }

    const cachedRows = await cacheRes.json();

    if (cachedRows.length) {
      const fetchedAt = new Date(cachedRows[0].fetched_at).getTime();
      const age = Date.now() - fetchedAt;

      if (Number.isFinite(age) && age >= 0 && age < 30 * 60 * 1000) {
        return json({
          success: true,
          date,
          timezone: "Asia/Yangon",
          cached: true,
          matches: cachedRows[0].data,
        });
      }
    }

    const apiUrl =
      `https://v3.football.api-sports.io/fixtures` +
      `?date=${date}&timezone=Asia%2FYangon`;

    const apiRes = await fetch(apiUrl, {
      headers: {
        "x-apisports-key": footballKey,
      },
      signal: AbortSignal.timeout(20000),
    });

    const apiData = await apiRes.json();

    if (!apiRes.ok || apiData.errors && Object.keys(apiData.errors).length) {
      console.error("API-Football error:", apiData.errors || apiRes.status);
      return json({ error: "Football Scores ရယူမရပါ။ API Key နှင့် Plan ကို စစ်ဆေးပါ။" }, 502);
    }

    if (!Array.isArray(apiData.response)) {
      return json({ error: "Football API မှ အချက်အလက်ပုံစံ မမှန်ပါ။" }, 502);
    }

    const matches = apiData.response;

    const saveRes = await fetch(
      `${supabaseUrl}/rest/v1/home_live_scores_cache?on_conflict=cache_date`,
      {
        method: "POST",
        headers: {
          ...dbHeaders,
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          cache_date: date,
          data: matches,
          fetched_at: new Date().toISOString(),
        }),
      },
    );

    if (!saveRes.ok) {
      console.error("Cache save failed:", await saveRes.text());
    }

    return json({
      success: true,
      date,
      timezone: "Asia/Yangon",
      cached: false,
      matches,
    });
  } catch (error) {
    console.error("Home Live Scores error:", error);
    return json({ error: "Live Scores Server ချိတ်ဆက်မှု မအောင်မြင်ပါ။" }, 500);
  }
});
