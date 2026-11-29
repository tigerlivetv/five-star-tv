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

const validEmbed = (value: unknown, type: string): boolean => {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;

    if (type === "okru") {
      return (u.hostname === "ok.ru" || u.hostname === "www.ok.ru") &&
        /^\/videoembed\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
    }

    if (type === "telegram") {
      return u.hostname === "t.me" &&
        /^\/[A-Za-z0-9_]{5,32}\/[1-9][0-9]*\/?$/.test(u.pathname) &&
        !u.search && !u.hash;
    }

    return false;
  } catch {
    return false;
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
    if (!userRes.ok) return json({ error: "Login သက်တမ်းကုန်သွားပါပြီ။" }, 401);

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

    // Gallery image upload: only authenticated admins reach this point.
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");

      if (!(file instanceof File)) {
        return json({ error: "ပုံဖိုင် မတွေ့ပါ။" }, 400);
      }

      const mimeTypes: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
      };

      const extension = mimeTypes[file.type];
      if (!extension) {
        return json({ error: "JPG, PNG သို့မဟုတ် WEBP ပုံသာ တင်နိုင်ပါသည်။" }, 400);
      }

      if (file.size < 1 || file.size > 5 * 1024 * 1024) {
        return json({ error: "ပုံအရွယ်အစား 5MB ထက် မကျော်ရပါ။" }, 400);
      }

      const objectName = `${crypto.randomUUID()}.${extension}`;
      const uploadRes = await fetch(
        `${url}/storage/v1/object/video-covers/${objectName}`,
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
        const detail = await uploadRes.text();
        console.error("Storage upload failed:", detail);
        return json({ error: "Storage ထဲ ပုံတင်မရပါ။ Bucket ကို စစ်ဆေးပါ။" }, 500);
      }

      const coverUrl =
        `${url}/storage/v1/object/public/video-covers/${objectName}`;

      return json({ success: true, cover_url: coverUrl });
    }

    const body = await req.json();
    const action = body.action;

    if (action === "list") {
      const r = await fetch(
        `${url}/rest/v1/videos?select=id,title,episode_number,category,okru_video_id,video_type,description,sort_order,is_published,is_active,cover_url,ok_embed_url,created_at,updated_at&order=sort_order.asc,created_at.desc&limit=500`,
        { headers: dbHeaders },
      );
      const data = await r.json();
      return r.ok ? json({ videos: data }) : json({ error: "Video စာရင်း မရပါ။" }, 500);
    }

    if (action === "create" || action === "update") {
      const title = String(body.title || "").trim();
      const category = String(body.category || "အထွေထွေ").trim();
      const embed = String(body.ok_embed_url || "").trim();
      const videoType = String(body.video_type || "okru");
      const videoId = videoType === "okru"
        ? embed.match(/^https:\/\/(?:www\.)?ok\.ru\/videoembed\/([A-Za-z0-9_-]+)\/?(?:\?[^\s#]*)?$/)?.[1] || null
        : null;

      if (!title || title.length > 150) return json({ error: "Video ခေါင်းစဉ် မမှန်ပါ။" }, 400);
      if (category.length > 80) return json({ error: "အမျိုးအစား အလွန်ရှည်နေပါသည်။" }, 400);
      if (!validEmbed(embed, videoType) || (videoType === "okru" && !videoId)) {
        return json({ error: "Video Link မှန်ကန်စွာ ထည့်ပါ။ OK.ru သို့မဟုတ် Public Telegram Post Link ကို အသုံးပြုပါ။" }, 400);
      }

      const cover = body.cover_url == null ? null : String(body.cover_url).trim();
      if (cover) {
        try {
          const c = new URL(cover);
          if (!["http:", "https:"].includes(c.protocol) || cover.length > 2000) throw new Error();
        } catch {
          return json({ error: "Cover Image URL မမှန်ပါ။" }, 400);
        }
      }

      const payload = {
        title,
        category: category || "အထွေထွေ",
        episode_number: body.episode_number == null || body.episode_number === "" ? null : Number(body.episode_number),
        okru_video_id: videoId,
        video_type: videoType,
        ok_embed_url: embed,
        cover_url: cover,
        description: String(body.description || "").slice(0, 2000),
        sort_order: Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : 0,
        is_active: body.is_active !== false,
        is_published: body.is_active !== false,
        updated_at: new Date().toISOString(),
      };

      if (payload.episode_number !== null &&
          (!Number.isInteger(payload.episode_number) || payload.episode_number < 0)) {
        return json({ error: "Episode နံပါတ် မမှန်ပါ။" }, 400);
      }

      if (action === "create") {
        const r = await fetch(`${url}/rest/v1/videos`, {
          method: "POST",
          headers: { ...dbHeaders, Prefer: "return=representation" },
          body: JSON.stringify(payload),
        });
        const data = await r.json();
        return r.ok ? json({ success: true, video: data[0] }) :
          json({ error: "Video ထည့်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      }

      if (typeof body.id !== "string") return json({ error: "Video ID မမှန်ပါ။" }, 400);
      const r = await fetch(
        `${url}/rest/v1/videos?id=eq.${encodeURIComponent(body.id)}`,
        {
          method: "PATCH",
          headers: { ...dbHeaders, Prefer: "return=representation" },
          body: JSON.stringify(payload),
        },
      );
      const data = await r.json();
      if (!r.ok) return json({ error: "Video ပြင်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      if (!data.length) return json({ error: "Video မတွေ့ပါ။" }, 404);
      return json({ success: true, video: data[0] });
    }

    if (action === "delete") {
      if (typeof body.id !== "string") return json({ error: "Video ID မမှန်ပါ။" }, 400);
      const r = await fetch(
        `${url}/rest/v1/videos?id=eq.${encodeURIComponent(body.id)}`,
        {
          method: "DELETE",
          headers: { ...dbHeaders, Prefer: "return=representation" },
        },
      );
      const data = await r.json();
      if (!r.ok) return json({ error: "Video ဖျက်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      if (!data.length) return json({ error: "Video မတွေ့ပါ။" }, 404);
      return json({ success: true });
    }

    return json({ error: "လုပ်ဆောင်ချက် မသိပါ။" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Server error ဖြစ်နေပါသည်။" }, 500);
  }
});
