import { createClient } from "npm:@supabase/supabase-js@2.119.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MIN_VIDEO_DURATION_SECONDS = 60;
const MAX_UPLOADS_PER_24_HOURS = 2;
const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
};

function getR2Config(): R2Config {
  const config: R2Config = {
    accountId: Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "",
    accessKeyId: Deno.env.get("CLOUDFLARE_R2_ACCESS_KEY_ID") ?? "",
    secretAccessKey: Deno.env.get("CLOUDFLARE_R2_SECRET_ACCESS_KEY") ?? "",
    bucketName: Deno.env.get("CLOUDFLARE_R2_BUCKET_NAME") ?? "",
    publicUrl: Deno.env.get("CLOUDFLARE_R2_PUBLIC_URL") ?? "",
  };
  const missing = (Object.keys(config) as Array<keyof R2Config>).filter(
    (key) => !config[key],
  );
  if (missing.length) {
    throw new Error(
      `R2 is not configured. Missing secrets: ${missing.join(", ")}`,
    );
  }
  return config;
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function hmac(key: Uint8Array, value: string): Promise<Uint8Array> {
  const importedKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", importedKey, new TextEncoder().encode(value)),
  );
}

async function signingKey(secret: string, date: string): Promise<Uint8Array> {
  const dateKey = await hmac(
    new TextEncoder().encode(`AWS4${secret}`),
    date,
  );
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function signingDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function objectPath(bucketName: string, key: string): string {
  return `/${awsEncode(bucketName)}/${key.split("/").map(awsEncode).join("/")}`;
}

function queryString(entries: Array<[string, string]>): string {
  return entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${awsEncode(name)}=${awsEncode(value)}`)
    .join("&");
}

async function makePresignedPut(config: R2Config, key: string): Promise<string> {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const { amzDate, dateStamp } = signingDate(new Date());
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const parameters: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", "600"],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const canonicalQuery = queryString(parameters);
  const canonicalRequest = [
    "PUT",
    objectPath(config.bucketName, key),
    canonicalQuery,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    hex(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(canonicalRequest),
        ),
      ),
    ),
  ].join("\n");
  const signature = hex(
    await hmac(await signingKey(config.secretAccessKey, dateStamp), stringToSign),
  );
  return `https://${host}${objectPath(config.bucketName, key)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

interface PrepareBody {
  title: string;
  durationSeconds: number;
  fileSizeBytes: number;
  mimeType: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return json({ error: "Authentication required" }, 401);
    }
    const token = authHeader.replace("Bearer ", "");

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      return json({ error: "Server is not configured" }, 500);
    }

    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return json({ error: "Invalid or expired session" }, 401);
    }
    const userId = userData.user.id;

    let body: PrepareBody;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid request body" }, 400);
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length < 2 || title.length > 120) {
      return json({ error: "Title must be between 2 and 120 characters." }, 400);
    }
    const durationSeconds = Number(body.durationSeconds);
    const fileSizeBytes = Number(body.fileSizeBytes);
    const mimeType = String(body.mimeType ?? "").toLowerCase();

    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_VIDEO_BYTES) {
      return json({ error: "File must be 25 MB or smaller." }, 400);
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_VIDEO_DURATION_SECONDS) {
      return json({ error: `Video must be at least ${MIN_VIDEO_DURATION_SECONDS} seconds (1 minute) long.` }, 400);
    }
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return json({ error: "Only MP4, MOV, or WebM video files are allowed." }, 400);
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("username")
      .eq("id", userId)
      .maybeSingle();
    if (profileError || !profile) {
      return json({ error: "Creator profile not found. Please complete sign-up first." }, 404);
    }

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await admin
      .from("videos")
      .select("id", { count: "exact", head: true })
      .eq("creator_id", userId)
      .gte("created_at", twentyFourHoursAgo);
    if (countError) {
      return json({ error: "Could not verify upload limit. Try again." }, 500);
    }
    if ((count ?? 0) >= MAX_UPLOADS_PER_24_HOURS) {
      return json({ error: "You can upload at most 2 videos every 24 hours. Try again later." }, 429);
    }

    const config = getR2Config();
    const extension = mimeType === "video/quicktime"
      ? "mov"
      : mimeType === "video/webm"
        ? "webm"
        : "mp4";
    const key = `loop/${userId}/${crypto.randomUUID()}.${extension}`;
    const uploadUrl = await makePresignedPut(config, key);

    const { data: video, error: insertError } = await admin
      .from("videos")
      .insert({
        creator_id: userId,
        creator_username: profile.username,
        title,
        duration_seconds: Math.ceil(durationSeconds),
        file_size_bytes: Math.round(fileSizeBytes),
        tier: "monetized",
        status: "draft",
        cover_key: key,
      })
      .select("id")
      .maybeSingle();
    if (insertError || !video) {
      return json({ error: insertError?.message ?? "Could not prepare upload." }, 500);
    }

    return json({ uploadUrl, videoId: video.id, objectKey: key, publicUrl: `${config.publicUrl.replace(/\/+$/, "")}/${key.split("/").map(awsEncode).join("/")}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error";
    return json({ error: message }, 500);
  }
});
