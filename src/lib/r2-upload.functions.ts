import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MAX_VIDEO_BYTES, MIN_VIDEO_DURATION_SECONDS } from "@/lib/video-rules";

const uploadInput = z.object({
  title: z.string().trim().min(2).max(120),
  durationSeconds: z.number().finite().min(MIN_VIDEO_DURATION_SECONDS).max(7200),
  fileSizeBytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
  mimeType: z.literal("video/mp4"),
});

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
};

function validateR2Config(config: R2Config): R2Config {
  if (Object.values(config).some((value) => !value)) {
    throw new Error("Cloudflare R2 is not connected yet. Add the five R2 settings to enable uploads.");
  }
  return config;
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

function objectPath(bucketName: string, key: string): string {
  return `/${awsEncode(bucketName)}/${key.split("/").map(awsEncode).join("/")}`;
}

function queryString(entries: Array<[string, string]>): string {
  return entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${awsEncode(name)}=${awsEncode(value)}`)
    .join("&");
}

function signingDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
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
    hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalRequest)))),
  ].join("\n");
  const signature = hex(await hmac(await signingKey(config.secretAccessKey, dateStamp), stringToSign));
  return `https://${host}${objectPath(config.bucketName, key)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function headObject(config: R2Config, key: string): Promise<Response> {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const { amzDate, dateStamp } = signingDate(new Date());
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const path = objectPath(config.bucketName, key);
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "HEAD",
    path,
    "",
    `host:${host}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\nx-amz-date:${amzDate}\n`,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalRequest)))),
  ].join("\n");
  const signature = hex(await hmac(await signingKey(config.secretAccessKey, dateStamp), stringToSign));
  return fetch(`https://${host}${path}`, {
    method: "HEAD",
    headers: {
      "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
      "x-amz-date": amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  });
}

export const prepareR2Upload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => uploadInput.parse(input))
  .handler(async ({ data, context }) => {
    const config = validateR2Config({
      accountId: process.env["CLOUDFLARE_ACCOUNT_ID"] ?? "",
      accessKeyId: process.env["CLOUDFLARE_R2_ACCESS_KEY_ID"] ?? "",
      secretAccessKey: process.env["CLOUDFLARE_R2_SECRET_ACCESS_KEY"] ?? "",
      bucketName: process.env["CLOUDFLARE_R2_BUCKET_NAME"] ?? "",
      publicUrl: process.env["CLOUDFLARE_R2_PUBLIC_URL"] ?? "",
    });
    const { data: profile, error: profileError } = await context.supabase
      .from("profiles")
      .select("username")
      .eq("id", context.userId)
      .single();
    if (profileError || !profile) throw new Error("Your creator profile could not be found.");

    const key = `loop/${context.userId}/${crypto.randomUUID()}.mp4`;
    const uploadUrl = await makePresignedPut(config, key);
    const { data: video, error } = await context.supabase
      .from("videos")
      .insert({
        creator_id: context.userId,
        creator_username: profile.username,
        title: data.title,
        duration_seconds: Math.ceil(data.durationSeconds),
        file_size_bytes: data.fileSizeBytes,
        tier: "monetized",
        status: "draft",
        cover_key: key,
      })
      .select("id")
      .single();
    if (error || !video) {
      throw new Error(error?.message ?? "Upload could not be prepared. Check your daily upload limit.");
    }
    return { uploadUrl, videoId: video.id };
  });

export const finalizeR2Upload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ videoId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const config = validateR2Config({
      accountId: process.env["CLOUDFLARE_ACCOUNT_ID"] ?? "",
      accessKeyId: process.env["CLOUDFLARE_R2_ACCESS_KEY_ID"] ?? "",
      secretAccessKey: process.env["CLOUDFLARE_R2_SECRET_ACCESS_KEY"] ?? "",
      bucketName: process.env["CLOUDFLARE_R2_BUCKET_NAME"] ?? "",
      publicUrl: process.env["CLOUDFLARE_R2_PUBLIC_URL"] ?? "",
    });
    const { data: video, error: videoError } = await context.supabase
      .from("videos")
      .select("id, cover_key, file_size_bytes")
      .eq("id", data.videoId)
      .eq("creator_id", context.userId)
      .eq("status", "draft")
      .single();
    if (videoError || !video?.cover_key) throw new Error("The pending upload could not be found.");

    const objectResponse = await headObject(config, video.cover_key);
    if (!objectResponse.ok) throw new Error("The uploaded MP4 could not be confirmed in storage.");
    const actualSize = Number(objectResponse.headers.get("content-length"));
    const contentType = objectResponse.headers.get("content-type") ?? "";
    if (!Number.isFinite(actualSize) || actualSize !== video.file_size_bytes || actualSize > MAX_VIDEO_BYTES) {
      throw new Error("The uploaded file size does not match the allowed 25 MB limit.");
    }
    if (!contentType.toLowerCase().includes("video/mp4")) {
      throw new Error("Only MP4 video uploads can be published.");
    }

    const publicUrl = `${config.publicUrl.replace(/\/+$/, "")}/${video.cover_key
      .split("/")
      .map(awsEncode)
      .join("/")}`;
    const { error } = await context.supabase
      .from("videos")
      .update({ playback_url: publicUrl, status: "published" })
      .eq("id", video.id)
      .eq("creator_id", context.userId);
    if (error) throw new Error("The uploaded MP4 is ready, but the video could not be published.");
    return { playbackUrl: publicUrl };
  });