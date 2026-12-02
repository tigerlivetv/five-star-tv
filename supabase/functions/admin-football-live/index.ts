const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const validUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 3000) return null;
  try {
    const u = new URL(value.trim());
    return ["https:", "http:"].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const secret = Deno.env.get("FIVE_STAR_SECRET_KEY")!;
    const auth = req.headers.get("Authorization") || "";
    const apiKey = req.headers.get("apikey") || "";

    if (!auth.startsWith("Bearer ") || !apiKey) {
      return json({ error: "Admin login လုပ်ပါ။" }, 401);
    }

    const userRes = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: apiKey, Authorization: auth },
    });
    if (!userRes.ok) {
      return json({ error: "Login သက်တမ်းကုန်သွားပါပြီ။" }, 401);
    }

    const user = await userRes.json();
    const dbHeaders = {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    };

    const adminRes = await fetch(
      `${url}/rest/v1/admin_users?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`,
      { headers: dbHeaders },
    );
    if (!adminRes.ok) return json({ error: "Admin စစ်ဆေးမှု မအောင်မြင်ပါ။" }, 500);
    const admins = await adminRes.json();
    if (!admins.length) return json({ error: "Admin ခွင့်ပြုချက် မရှိပါ။" }, 403);

    // Team logo upload
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");

      if (!(file instanceof File)) return json({ error: "ပုံဖိုင် မတွေ့ပါ။" }, 400);

      const extensions: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
      };
      const extension = extensions[file.type];
      if (!extension) return json({ error: "JPG, PNG သို့မဟုတ် WEBP ပုံသာ တင်နိုင်ပါသည်။" }, 400);
      if (file.size < 1 || file.size > 5 * 1024 * 1024) {
        return json({ error: "ပုံအရွယ်အစား 5MB ထက် မကျော်ရပါ။" }, 400);
      }

      const objectName = `${crypto.randomUUID()}.${extension}`;
      const uploadRes = await fetch(
        `${url}/storage/v1/object/football-logos/${objectName}`,
        {
          method: "POST",
          headers: {
            apikey: secret,
            Authorization: `Bearer ${secret}`,
            "Content-Type": file.type,
            "cache-control": "3600",
            "x-upsert": "false",
          },
          body: file,
        },
      );

      if (!uploadRes.ok) {
        console.error("Football logo upload failed:", await uploadRes.text());
        return json({ error: "အသင်း Logo တင်မရပါ။ Storage Bucket ကို စစ်ဆေးပါ။" }, 500);
      }

      return json({
        success: true,
        logo_url: `${url}/storage/v1/object/public/football-logos/${objectName}`,
      });
    }

    const body = await req.json();
    const action = body.action;

    // Stream list
    if (action === "list_streams") {
      const r = await fetch(
        `${url}/rest/v1/football_streams?select=*&order=sort_order.asc,created_at.desc&limit=100`,
        { headers: dbHeaders },
      );
      const data = await r.json();
      return r.ok ? json({ streams: data }) : json({ error: "Stream စာရင်း မရပါ။" }, 500);
    }

    // Create or update stream
    if (action === "save_stream") {
      const label = String(body.label || "").trim();
      const streamUrl = validUrl(body.stream_url);
      const streamType = String(body.stream_type || "hls");
      const allowedTypes = ["hls", "mp4", "flv", "embed"];

      if (!label || label.length > 120) return json({ error: "Stream အမည် မမှန်ပါ။" }, 400);
      if (!streamUrl) return json({ error: "Stream URL မမှန်ပါ။" }, 400);
      if (!allowedTypes.includes(streamType)) return json({ error: "Stream အမျိုးအစား မမှန်ပါ။" }, 400);

      const sortOrder = Number(body.sort_order);
      const payload = {
        label,
        stream_url: streamUrl,
        stream_type: streamType,
        sort_order: Number.isInteger(sortOrder) ? sortOrder : 0,
        updated_at: new Date().toISOString(),
      };

      if (body.is_active === true) {
        const deactivate = await fetch(
          `${url}/rest/v1/football_streams?is_active=eq.true`,
          {
            method: "PATCH",
            headers: { ...dbHeaders, Prefer: "return=minimal" },
            body: JSON.stringify({ is_active: false, updated_at: new Date().toISOString() }),
          },
        );
        if (!deactivate.ok) return json({ error: "လက်ရှိ Stream ကို ပိတ်မရပါ။" }, 500);
      }
      Object.assign(payload, { is_active: body.is_active === true });

      if (body.id) {
        if (typeof body.id !== "string") return json({ error: "Stream ID မမှန်ပါ။" }, 400);
        const r = await fetch(
          `${url}/rest/v1/football_streams?id=eq.${encodeURIComponent(body.id)}`,
          {
            method: "PATCH",
            headers: { ...dbHeaders, Prefer: "return=representation" },
            body: JSON.stringify(payload),
          },
        );
        const data = await r.json();
        if (!r.ok) return json({ error: "Stream ပြင်၍ မရပါ။ " + JSON.stringify(data) }, 500);
        if (!data.length) return json({ error: "Stream မတွေ့ပါ။" }, 404);
        return json({ success: true, stream: data[0] });
      }

      const r = await fetch(`${url}/rest/v1/football_streams`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
      const data = await r.json();
      return r.ok
        ? json({ success: true, stream: data[0] })
        : json({ error: "Stream ထည့်၍ မရပါ။ " + JSON.stringify(data) }, 500);
    }

    if (action === "delete_stream") {
      if (typeof body.id !== "string") return json({ error: "Stream ID မမှန်ပါ။" }, 400);
      const r = await fetch(
        `${url}/rest/v1/football_streams?id=eq.${encodeURIComponent(body.id)}`,
        { method: "DELETE", headers: { ...dbHeaders, Prefer: "return=representation" } },
      );
      const data = await r.json();
      if (!r.ok) return json({ error: "Stream ဖျက်၍ မရပါ။" }, 500);
      if (!data.length) return json({ error: "Stream မတွေ့ပါ။" }, 404);
      return json({ success: true });
    }

    // Match list
    if (action === "list_matches") {
      const r = await fetch(
        `${url}/rest/v1/football_matches?select=*&order=kickoff_at.asc,sort_order.asc&limit=500`,
        { headers: dbHeaders },
      );
      const data = await r.json();
      return r.ok ? json({ matches: data }) : json({ error: "ပွဲစဉ်စာရင်း မရပါ။" }, 500);
    }

    // Create or update match
    if (action === "save_match") {
      const homeTeam = String(body.home_team || "").trim();
      const awayTeam = String(body.away_team || "").trim();
      const competition = String(body.competition || "").trim();
      const kickoff = new Date(body.kickoff_at);
      const status = String(body.status || "scheduled");

      if (!homeTeam || homeTeam.length > 100 || !awayTeam || awayTeam.length > 100) {
        return json({ error: "အသင်းအမည်များ မှန်ကန်စွာ ထည့်ပါ။" }, 400);
      }
      if (competition.length > 150 || !Number.isFinite(kickoff.getTime())) {
        return json({ error: "ပြိုင်ပွဲအမည် သို့မဟုတ် ပွဲချိန် မမှန်ပါ။" }, 400);
      }
      if (!["scheduled", "live", "finished"].includes(status)) {
        return json({ error: "ပွဲအခြေအနေ မမှန်ပါ။" }, 400);
      }

      const logoHome = body.home_logo_url ? validUrl(body.home_logo_url) : null;
      const logoAway = body.away_logo_url ? validUrl(body.away_logo_url) : null;
      if ((body.home_logo_url && !logoHome) || (body.away_logo_url && !logoAway)) {
        return json({ error: "အသင်း Logo URL မမှန်ပါ။" }, 400);
      }

      const sdUrl = body.sd_url ? validUrl(body.sd_url) : null;
      const hdUrl = body.hd_url ? validUrl(body.hd_url) : null;
      const lowUrl = body.low_url ? validUrl(body.low_url) : null;

      if ((body.sd_url && !sdUrl) || (body.hd_url && !hdUrl) ||
          (body.low_url && !lowUrl)) {
        return json({ error: "SD / HD / Low Link URL မမှန်ပါ။" }, 400);
      }

      const score = (v: unknown) =>
        v === null || v === undefined || v === "" ? null :
        Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : -1;
      const homeScore = score(body.home_score);
      const awayScore = score(body.away_score);
      if (homeScore === -1 || awayScore === -1) return json({ error: "Score မမှန်ပါ။" }, 400);

      const sortOrder = Number(body.sort_order);
      const payload = {
        competition,
        home_team: homeTeam,
        away_team: awayTeam,
        home_logo_url: logoHome,
        away_logo_url: logoAway,
        sd_url: sdUrl,
        hd_url: hdUrl,
        low_url: lowUrl,
        kickoff_at: kickoff.toISOString(),
        status,
        home_score: homeScore,
        away_score: awayScore,
        sort_order: Number.isInteger(sortOrder) ? sortOrder : 0,
        is_published: body.is_published !== false,
        updated_at: new Date().toISOString(),
      };

      const isUpdate = typeof body.id === "string";
      const endpoint = isUpdate
        ? `${url}/rest/v1/football_matches?id=eq.${encodeURIComponent(body.id)}`
        : `${url}/rest/v1/football_matches`;

      const r = await fetch(endpoint, {
        method: isUpdate ? "PATCH" : "POST",
        headers: { ...dbHeaders, Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
      const data = await r.json();
      if (!r.ok) return json({ error: "ပွဲစဉ် သိမ်း၍ မရပါ။ " + JSON.stringify(data) }, 500);
      if (isUpdate && !data.length) return json({ error: "ပွဲစဉ် မတွေ့ပါ။" }, 404);
      return json({ success: true, match: data[0] });
    }

    if (action === "delete_match") {
      if (typeof body.id !== "string") return json({ error: "ပွဲစဉ် ID မမှန်ပါ။" }, 400);
      const r = await fetch(
        `${url}/rest/v1/football_matches?id=eq.${encodeURIComponent(body.id)}`,
        { method: "DELETE", headers: { ...dbHeaders, Prefer: "return=representation" } },
      );
      const data = await r.json();
      if (!r.ok) return json({ error: "ပွဲစဉ် ဖျက်၍ မရပါ။" }, 500);
      if (!data.length) return json({ error: "ပွဲစဉ် မတွေ့ပါ။" }, 404);
      return json({ success: true });
    }


    if (action === "get_ticker") {
      const r = await fetch(
        `${url}/rest/v1/football_player_ticker?id=eq.1&select=*`,
        { headers: dbHeaders },
      );
      const data = await r.json();
      if (!r.ok) return json({ error: "Ticker ရယူ၍ မရပါ။" }, 500);
      return json({ success: true, ticker: data[0] || null });
    }

    if (action === "save_ticker") {
      const message = String(body.message || "").trim();
      if (message.length > 500) {
        return json({ error: "စာသား 500 characters ထက် မကျော်ရပါ။" }, 400);
      }

      const payload = {
        id: 1,
        message,
        is_active: body.is_active !== false,
        updated_at: new Date().toISOString(),
      };

      const r = await fetch(
        `${url}/rest/v1/football_player_ticker?on_conflict=id`,
        {
          method: "POST",
          headers: {
            ...dbHeaders,
            Prefer: "resolution=merge-duplicates,return=representation",
          },
          body: JSON.stringify(payload),
        },
      );
      const data = await r.json();
      if (!r.ok) {
        return json({ error: "Ticker သိမ်း၍ မရပါ။ " + JSON.stringify(data) }, 500);
      }
      return json({ success: true, ticker: data[0] || null });
    }

    return json({ error: "လုပ်ဆောင်ချက် မသိပါ။" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Server error ဖြစ်နေပါသည်။" }, 500);
  }
});
