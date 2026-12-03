// AllTestsPassed Publisher — Cloudflare Worker backend
// Holds the TikTok client secret and proxies the few TikTok API calls the publisher page needs.
//
// Environment variables (Cloudflare → Worker → Settings → Variables and Secrets):
//   CLIENT_KEY     (text)    TikTok app Client key
//   CLIENT_SECRET  (secret)  TikTok app Client secret
//   REDIRECT_URI   (text)    https://mldts.github.io/alltestspassed/callback/
//   ALLOWED_ORIGIN (text)    https://mldts.github.io

const TT = 'https://open.tiktokapis.com';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://mldts.github.io',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin && origin !== (env.ALLOWED_ORIGIN || 'https://mldts.github.io')) {
      return json({ error: 'origin_not_allowed' }, 403, cors);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const auth = request.headers.get('Authorization') || '';

    try {
      if (path === '/' ) return json({ ok: true, service: 'AllTestsPassed Publisher API' }, 200, cors);

      // Public config for the page (client key is not secret)
      if (path === '/config') {
        return json({ client_key: env.CLIENT_KEY, redirect_uri: env.REDIRECT_URI }, 200, cors);
      }

      // Exchange authorization code for tokens
      if (path === '/token' && request.method === 'POST') {
        const { code } = await request.json();
        if (!code) return json({ error: 'missing_code' }, 400, cors);
        const body = new URLSearchParams({
          client_key: env.CLIENT_KEY,
          client_secret: env.CLIENT_SECRET,
          code,
          grant_type: 'authorization_code',
          redirect_uri: env.REDIRECT_URI,
        });
        return passthrough(await fetch(`${TT}/v2/oauth/token/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        }), cors);
      }

      // Refresh an access token
      if (path === '/refresh' && request.method === 'POST') {
        const { refresh_token } = await request.json();
        const body = new URLSearchParams({
          client_key: env.CLIENT_KEY,
          client_secret: env.CLIENT_SECRET,
          grant_type: 'refresh_token',
          refresh_token,
        });
        return passthrough(await fetch(`${TT}/v2/oauth/token/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        }), cors);
      }

      // Revoke access (disconnect)
      if (path === '/revoke' && request.method === 'POST') {
        const { token } = await request.json();
        const body = new URLSearchParams({
          client_key: env.CLIENT_KEY,
          client_secret: env.CLIENT_SECRET,
          token,
        });
        return passthrough(await fetch(`${TT}/v2/oauth/revoke/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        }), cors);
      }

      if (!auth.startsWith('Bearer ')) return json({ error: 'missing_token' }, 401, cors);

      // Connected user's basic profile
      if (path === '/user') {
        return passthrough(await fetch(
          `${TT}/v2/user/info/?fields=open_id,avatar_url,display_name,username`,
          { headers: { Authorization: auth } }), cors);
      }

      // Creator info (privacy options, interaction settings, posting limits)
      if (path === '/creator-info' && request.method === 'POST') {
        return passthrough(await fetch(`${TT}/v2/post/publish/creator_info/query/`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8' },
        }), cors);
      }

      // Publish a photo carousel (PULL_FROM_URL from the verified site prefix)
      if (path === '/publish/photo' && request.method === 'POST') {
        const p = await request.json();
        const payload = {
          media_type: 'PHOTO',
          post_mode: 'DIRECT_POST',
          post_info: {
            title: (p.title || '').slice(0, 90),
            description: (p.description || '').slice(0, 4000),
            privacy_level: p.privacy_level,
            disable_comment: !!p.disable_comment,
            auto_add_music: true,
            brand_content_toggle: !!p.brand_content_toggle,
            brand_organic_toggle: !!p.brand_organic_toggle,
          },
          source_info: {
            source: 'PULL_FROM_URL',
            photo_cover_index: 0,
            photo_images: p.photo_images,
          },
        };
        return passthrough(await fetch(`${TT}/v2/post/publish/content/init/`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify(payload),
        }), cors);
      }

      // Publish a video (PULL_FROM_URL from the verified site prefix)
      if (path === '/publish/video' && request.method === 'POST') {
        const p = await request.json();
        const payload = {
          post_info: {
            title: (p.title || '').slice(0, 2200),
            privacy_level: p.privacy_level,
            disable_comment: !!p.disable_comment,
            disable_duet: !!p.disable_duet,
            disable_stitch: !!p.disable_stitch,
            brand_content_toggle: !!p.brand_content_toggle,
            brand_organic_toggle: !!p.brand_organic_toggle,
          },
          source_info: { source: 'PULL_FROM_URL', video_url: p.video_url },
        };
        return passthrough(await fetch(`${TT}/v2/post/publish/video/init/`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify(payload),
        }), cors);
      }

      // Check publish status
      if (path === '/status' && request.method === 'POST') {
        const { publish_id } = await request.json();
        return passthrough(await fetch(`${TT}/v2/post/publish/status/fetch/`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({ publish_id }),
        }), cors);
      }

      return json({ error: 'not_found' }, 404, cors);
    } catch (e) {
      return json({ error: 'worker_error', message: String(e && e.message || e) }, 500, cors);
    }
  },
};

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=UTF-8' },
  });
}

async function passthrough(res, cors) {
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=UTF-8' },
  });
}
