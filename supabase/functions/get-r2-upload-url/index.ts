import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MIN_VIDEO_DURATION_SECONDS = 90;

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: Uint8Array, value: string): Promise<Uint8Array> {
  const importedKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", importedKey, new TextEncoder().encode(value)));
}

async function signingKey(secret: string, date: string): Promise<Uint8Array> {
  const dateKey = await hmac(new TextEncoder().encode(`AWS4${secret}`), date);
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

async function makePresignedPut(config: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}, key: string): Promise<string> {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const path = `/${awsEncode(config.bucketName)}/${key.split("/").map(awsEncode).join("/")}`;
  const canonicalQuery = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", "600"],
    ["X-Amz-SignedHeaders", "host"],
  ]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${awsEncode(name)}=${awsEncode(value)}`)
    .join("&");
  const canonicalRequest = [
    "PUT",
    path,
    canonicalQuery,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalRequest)))),
  ].join("\n");
  const signature = hex(await hmac(await signingKey(config.secretAccessKey, dateStamp), stringToSign));
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Sign in to upload videos." }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: "Sign in to upload videos." }, 401);
    const userId = userData.user.id;

    const payload = await req.json().catch(() => null);

    if (payload?.action === "finalize") {
      const videoId = typeof payload?.videoId === "string" ? payload.videoId : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(videoId)) {
        return json({ error: "The pending upload could not be found." }, 400);
      }

      const config = {
        accountId: Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "",
        accessKeyId: Deno.env.get("CLOUDFLARE_R2_ACCESS_KEY_ID") ?? "",
        secretAccessKey: Deno.env.get("CLOUDFLARE_R2_SECRET_ACCESS_KEY") ?? "",
        bucketName: Deno.env.get("CLOUDFLARE_R2_BUCKET_NAME") ?? "",
        publicUrl: Deno.env.get("CLOUDFLARE_R2_PUBLIC_URL") ?? "",
      };
      if (Object.values(config).some((value) => !value)) {
        return json({ error: "Cloudflare R2 is not connected yet." }, 503);
      }

      const { data: video, error: videoError } = await supabase
        .from("videos")
        .select("id, cover_key, file_size_bytes")
        .eq("id", videoId)
        .eq("creator_id", userId)
        .eq("status", "draft")
        .single();
      if (videoError || !video?.cover_key) return json({ error: "The pending upload could not be found." }, 404);

      const host = `${config.accountId}.r2.cloudflarestorage.com`;
      const objectPath = `/${awsEncode(config.bucketName)}/${video.cover_key.split("/").map(awsEncode).join("/")}`;
      const headResponse = await fetch(`https://${host}${objectPath}`, { method: "HEAD" });
      if (!headResponse.ok) return json({ error: "The uploaded MP4 could not be confirmed in storage." }, 400);

      const actualSize = Number(headResponse.headers.get("content-length"));
      const contentType = headResponse.headers.get("content-type") ?? "";
      if (!Number.isFinite(actualSize) || actualSize !== video.file_size_bytes || actualSize > MAX_VIDEO_BYTES) {
        return json({ error: "The uploaded file size does not match the allowed 25 MB limit." }, 400);
      }
      if (!contentType.toLowerCase().includes("video/mp4")) {
        return json({ error: "Only MP4 video uploads can be published." }, 400);
      }

      const publicUrl = `${config.publicUrl.replace(/\/+$/, "")}/${video.cover_key
        .split("/")
        .map(awsEncode)
        .join("/")}`;
      const { error: updateError } = await supabase
        .from("videos")
        .update({ playback_url: publicUrl, status: "published" })
        .eq("id", video.id)
        .eq("creator_id", userId);
      if (updateError) {
        return json({ error: "The uploaded MP4 is ready, but the video could not be published." }, 500);
      }
      return json({ ok: true, playbackUrl: publicUrl });
    }

    const title = typeof payload?.title === "string" ? payload.title.trim() : "";
    const durationSeconds = Number(payload?.durationSeconds);
    const fileSizeBytes = Number(payload?.fileSizeBytes);
    const mimeType = payload?.mimeType === "video/quicktime" ? "video/quicktime" : "video/mp4";

    if (title.length < 2 || title.length > 120) return json({ error: "Add a video title (2-120 characters)." }, 400);
    if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_VIDEO_DURATION_SECONDS || durationSeconds > 7200) {
      return json({ error: "Videos must be at least 90 seconds long." }, 400);
    }
    if (!Number.isInteger(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_VIDEO_BYTES) {
      return json({ error: "Video files must be MP4 and at most 25 MB." }, 400);
    }
    if (mimeType !== "video/mp4") return json({ error: "Only MP4 video files are allowed." }, 400);

    const config = {
      accountId: Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "",
      accessKeyId: Deno.env.get("CLOUDFLARE_R2_ACCESS_KEY_ID") ?? "",
      secretAccessKey: Deno.env.get("CLOUDFLARE_R2_SECRET_ACCESS_KEY") ?? "",
      bucketName: Deno.env.get("CLOUDFLARE_R2_BUCKET_NAME") ?? "",
      publicUrl: Deno.env.get("CLOUDFLARE_R2_PUBLIC_URL") ?? "",
    };
    if (Object.values(config).some((value) => !value)) {
      return json({ error: "Cloudflare R2 is not connected yet. Add the five R2 settings to enable uploads." }, 503);
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("username")
      .eq("id", userId)
      .single();
    if (profileError || !profile) return json({ error: "Your creator profile could not be found." }, 400);

    const key = `loop/${userId}/${crypto.randomUUID()}.mp4`;
    const uploadUrl = await makePresignedPut(config, key);

    const { data: video, error: insertError } = await supabase
      .from("videos")
      .insert({
        creator_id: userId,
        creator_username: profile.username,
        title,
        duration_seconds: Math.ceil(durationSeconds),
        file_size_bytes: fileSizeBytes,
        tier: "monetized",
        status: "draft",
        cover_key: key,
      })
      .select("id")
      .single();
    if (insertError || !video) {
      return json({ error: insertError?.message ?? "Upload could not be prepared. Check your daily upload limit." }, 400);
    }

    return json({ uploadUrl, videoId: video.id });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unexpected server error." }, 500);
  }
});
