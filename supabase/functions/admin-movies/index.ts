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

function getYoutubeId(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;

  try {
    const u = new URL(value.trim());
    if (u.protocol !== "https:") return null;

    const host = u.hostname.toLowerCase();
    let id = "";

    if (host === "youtu.be") {
      id = u.pathname.split("/").filter(Boolean)[0] || "";
    } else if (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com"
    ) {
      if (u.pathname === "/watch") {
        id = u.searchParams.get("v") || "";
      } else {
        const match = u.pathname.match(
          /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/
        );
        id = match?.[1] || "";
      }
    } else {
      return null;
    }

    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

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

    if (!adminRes.ok) {
      return json({ error: "Admin စစ်ဆေးမှု မအောင်မြင်ပါ။" }, 500);
    }

    const admins = await adminRes.json();
    if (!admins.length) {
      return json({ error: "Admin ခွင့်ပြုချက် မရှိပါ။" }, 403);
    }

    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");

      if (!(file instanceof File)) {
        return json({ error: "ပုံဖိုင် မတွေ့ပါ။" }, 400);
      }

      const extensions: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
      };

      const extension = extensions[file.type];
      if (!extension) {
        return json({ error: "JPG, PNG သို့မဟုတ် WEBP ပုံသာ တင်နိုင်ပါသည်။" }, 400);
      }

      if (file.size < 1 || file.size > 5 * 1024 * 1024) {
        return json({ error: "ပုံအရွယ်အစား 5MB ထက် မကျော်ရပါ။" }, 400);
      }

      const objectName = `${crypto.randomUUID()}.${extension}`;
      const uploadRes = await fetch(
        `${url}/storage/v1/object/movie-covers/${objectName}`,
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
        console.error("Movie cover upload failed:", await uploadRes.text());
        return json({ error: "Movie Cover ပုံတင်မရပါ။ Bucket ကို စစ်ဆေးပါ။" }, 500);
      }

      return json({
        success: true,
        cover_url: `${url}/storage/v1/object/public/movie-covers/${objectName}`,
      });
    }

    const body = await req.json();
    const action = body.action;

    if (action === "list") {
      const r = await fetch(
        `${url}/rest/v1/movies?select=id,title,youtube_url,youtube_video_id,cover_url,description,sort_order,is_active,is_published,created_at,updated_at&order=sort_order.asc,created_at.desc&limit=500`,
        { headers: dbHeaders },
      );

      const data = await r.json();
      return r.ok
        ? json({ movies: data })
        : json({ error: "Movie စာရင်း မရပါ။" }, 500);
    }

    if (action === "create" || action === "update") {
      const title = String(body.title || "").trim();
      const youtubeUrl = String(body.youtube_url || "").trim();
      const youtubeId = getYoutubeId(youtubeUrl);

      if (!title || title.length > 150) {
        return json({ error: "Movie ခေါင်းစဉ် မမှန်ပါ။" }, 400);
      }

      if (!youtubeId) {
        return json({ error: "YouTube Link မှန်ကန်စွာ ထည့်ပါ။" }, 400);
      }

      const cover = body.cover_url == null ? null : String(body.cover_url).trim();

      if (cover) {
        try {
          const c = new URL(cover);
          if (!["http:", "https:"].includes(c.protocol) || cover.length > 2000) {
            throw new Error();
          }
        } catch {
          return json({ error: "Cover Image URL မမှန်ပါ။" }, 400);
        }
      }

      const sortOrder = Number(body.sort_order);
      const payload = {
        title,
        youtube_url: youtubeUrl,
        youtube_video_id: youtubeId,
        cover_url: cover,
        description: String(body.description || "").slice(0, 2000),
        sort_order: Number.isInteger(sortOrder) ? sortOrder : 0,
        is_active: body.is_active !== false,
        is_published: body.is_active !== false,
        updated_at: new Date().toISOString(),
      };

      if (action === "create") {
        const r = await fetch(`${url}/rest/v1/movies`, {
          method: "POST",
          headers: { ...dbHeaders, Prefer: "return=representation" },
          body: JSON.stringify(payload),
        });

        const data = await r.json();
        return r.ok
          ? json({ success: true, movie: data[0] })
          : json({ error: "Movie ထည့်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      }

      if (typeof body.id !== "string") {
        return json({ error: "Movie ID မမှန်ပါ။" }, 400);
      }

      const r = await fetch(
        `${url}/rest/v1/movies?id=eq.${encodeURIComponent(body.id)}`,
        {
          method: "PATCH",
          headers: { ...dbHeaders, Prefer: "return=representation" },
          body: JSON.stringify(payload),
        },
      );

      const data = await r.json();
      if (!r.ok) {
        return json({ error: "Movie ပြင်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      }
      if (!data.length) return json({ error: "Movie မတွေ့ပါ။" }, 404);

      return json({ success: true, movie: data[0] });
    }

    if (action === "delete") {
      if (typeof body.id !== "string") {
        return json({ error: "Movie ID မမှန်ပါ။" }, 400);
      }

      const r = await fetch(
        `${url}/rest/v1/movies?id=eq.${encodeURIComponent(body.id)}`,
        {
          method: "DELETE",
          headers: { ...dbHeaders, Prefer: "return=representation" },
        },
      );

      const data = await r.json();
      if (!r.ok) {
        return json({ error: "Movie ဖျက်၍ မရပါ။ " + JSON.stringify(data) }, 500);
      }
      if (!data.length) return json({ error: "Movie မတွေ့ပါ။" }, 404);

      return json({ success: true });
    }

    return json({ error: "လုပ်ဆောင်ချက် မသိပါ။" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Server error ဖြစ်နေပါသည်။" }, 500);
  }
});
