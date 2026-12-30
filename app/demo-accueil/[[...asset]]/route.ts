import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { demoHtml, demoCss, demoJs } from "../demo-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOT = "/demo-accueil";
const COOKIE = "fc_home_demo_v1";
const TTL = 8 * 60 * 60;
const LOGIN_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const DEMO_CSP = "default-src 'none'; img-src https://www.fastcash-geneve.ch https://fastcash-geneve.ch https://res.cloudinary.com data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-ancestors 'none'";

function secret(): string | null {
  const value = process.env.FASTCASH_DEMO_PASSWORD;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function equal(a: string, b: string): boolean {
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  return timingSafeEqual(digest(a), digest(b));
}

function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update("fastcash-demo-v1:" + payload).digest("base64url");
}

function authenticated(request: Request, key: string): boolean {
  const cookie = (request.headers.get("cookie") || "").split(";")
    .map((item) => item.trim()).filter((item) => item.startsWith(COOKIE + "="));
  if (cookie.length !== 1) return false;
  const token = cookie[0].slice(COOKIE.length + 1);
  const match = /^(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const expiry = Number(match[1]);
  const now = Math.floor(Date.now() / 1000);
  return expiry > now && expiry <= now + TTL &&
    equal(match[3], sign(match[1] + "." + match[2], key));
}

function response(body: string | null, status: number, type = "text/plain; charset=utf-8", extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      "CDN-Cache-Control": "no-store",
      "Vercel-CDN-Cache-Control": "no-store",
      "Vary": "Cookie",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet, noimageindex",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      ...extra,
    },
  });
}

function login(failed = false): Response {
  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Acc&egrave;s priv&eacute; | FAST CASH</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:#11100e;color:#f8f2e7;font:16px/1.5 system-ui,sans-serif;padding:24px}main{width:min(100%,440px);padding:36px;border:1px solid #6c5830;background:#1a1814;border-radius:20px;box-shadow:0 24px 80px #0007}.brand{font-weight:900;letter-spacing:.13em;color:#d4af37;font-size:23px;margin:0 0 25px}h1{font-size:27px;line-height:1.15;margin:0 0 12px}p{color:#d3cabb;margin:0 0 24px}label{display:block;color:#f6e5bb;font-weight:600;margin-bottom:8px}input,button{width:100%;font:inherit;border-radius:9px;padding:13px 15px}input{background:#12110f;color:#fff;border:1px solid #8a7952;margin-bottom:16px}button{border:0;background:#dfbd5a;color:#16130d;font-weight:800;cursor:pointer}input:focus-visible,button:focus-visible{outline:2px solid #ffe4a0;outline-offset:3px}.error{color:#ffb5a9;margin:0 0 16px}.note{font-size:13px;color:#c4b9a2;margin:20px 0 0}
</style></head><body><main><div class="brand">FAST CASH</div><h1>Aper&ccedil;u de la nouvelle page d'accueil</h1><p>Espace de pr&eacute;sentation priv&eacute;. Saisissez votre mot de passe pour comparer les trois dispositions.</p>
${failed ? '<p class="error" role="alert">Mot de passe incorrect.</p>' : ''}
<form method="post" action="/demo-accueil"><label for="password">Mot de passe</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required><button type="submit">Acc&eacute;der &agrave; la d&eacute;monstration</button></form>
<p class="note">D&eacute;monstration uniquement. Aucun achat ni changement du site public.</p></main></body></html>`;
  return response(html, failed ? 401 : 200, "text/html; charset=utf-8", { "Content-Security-Policy": LOGIN_CSP, "Referrer-Policy": "same-origin" });
}

type Context = { params: Promise<{ asset?: string[] }> };

async function assetName(context: Context): Promise<string | null> {
  const { asset } = await context.params;
  return !asset || asset.length === 0 ? "" : asset.length === 1 ? asset[0] : null;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  const key = secret();
  if (!key) return response("Not found", 404);
  const asset = await assetName(context);
  if (asset !== "" && asset !== "style.css" && asset !== "preview.js") return response("Not found", 404);
  if (!authenticated(request, key)) {
    return asset === "" ? login() : response("Unauthorized", 401);
  }
  if (asset === "style.css") return response(demoCss, 200, "text/css; charset=utf-8");
  if (asset === "preview.js") return response(demoJs, 200, "text/javascript; charset=utf-8");
  return response(demoHtml, 200, "text/html; charset=utf-8", { "Content-Security-Policy": DEMO_CSP });
}

export async function HEAD(request: Request, context: Context): Promise<Response> {
  const result = await GET(request, context);
  return new Response(null, { status: result.status, headers: result.headers });
}

// Limit the request body even when Content-Length is missing.
async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 2048) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const key = secret();
  if (!key || await assetName(context) !== "") return response("Not found", 404);
  const url = new URL(request.url);
  // Reject cross-origin submissions; the form posts to the same origin.
  const origin = request.headers.get("origin");
  const allowedOrigins = new Set([
    "https://www.fastcash-geneve.ch",
    "https://fastcash-geneve.ch",
  ]);

  if (process.env.NODE_ENV !== "production") {
    allowedOrigins.add("http://localhost:3001");
    allowedOrigins.add("http://127.0.0.1:3001");
  }

  if (!origin || !allowedOrigins.has(origin)) {
    return response("Forbidden", 403);
  }
  const form = await readForm(request);
  if (!form || form.getAll("password").length !== 1) return response("Invalid request", 400);
  const password = form.get("password") || "";
  if (!equal(password, key)) return login(true);
  const expiry = Math.floor(Date.now() / 1000) + TTL;
  const payload = expiry + "." + randomBytes(16).toString("base64url");
  const token = payload + "." + sign(payload, key);
  const secure = process.env.NODE_ENV === "production" || url.protocol === "https:" ? "; Secure" : "";
  return response(null, 303, "text/plain; charset=utf-8", {
    "Location": ROOT,
    "Set-Cookie": COOKIE + "=" + token + "; Path=" + ROOT + "; Max-Age=" + TTL + "; HttpOnly; SameSite=Strict" + secure,
  });
}
