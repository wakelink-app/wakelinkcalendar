/**
 * GET /api/oauth/google-calendar-callback — Google Calendar OAuth return (https redirect_uri).
 * PKCE token exchange runs in the app; this route only bridges the browser back to the app.
 * No npm dependencies.
 */

function pickQuery(req, key) {
  const q = req.query;
  if (q && typeof q[key] === 'string') return q[key];
  if (q && Array.isArray(q[key]) && q[key][0] != null) return String(q[key][0]);
  const raw = typeof req.url === 'string' ? req.url : '';
  const idx = raw.indexOf('?');
  if (idx < 0) return undefined;
  try {
    const sp = new URLSearchParams(raw.slice(idx + 1));
    return sp.get(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export default function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.setHeader('Content-Type', 'text/plain');
    res.end('Method Not Allowed');
    return;
  }

  const code = pickQuery(req, 'code');
  const state = pickQuery(req, 'state');
  const error = pickQuery(req, 'error');

  console.log('[google-calendar-oauth-callback]', {
    url: req.url,
    hasCode: Boolean(code),
    hasState: Boolean(state),
    hasError: Boolean(error),
  });

  const raw = typeof req.url === 'string' ? req.url : '';
  const qIndex = raw.indexOf('?');
  const search = qIndex >= 0 ? raw.slice(qIndex) : '';
  const hasOAuthReturn = Boolean(code || error || search.includes('code=') || search.includes('error='));

  if (!hasOAuthReturn) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Calendar authorization complete');
    return;
  }

  const deepLink = `wakelink://google-calendar-sync${search}`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Return to Wakelink</title>
</head>
<body style="font-family:system-ui,sans-serif;padding:1.25rem;background:#0a1628;color:#e8f4ff;">
  <p>Calendar authorization complete. Opening the app…</p>
  <p style="font-size:0.9rem;opacity:0.85">If nothing happens, tap: <a id="open" style="color:#5ee7df">Open Wakelink</a></p>
  <script>
    (function () {
      var d = ${JSON.stringify(deepLink)};
      var a = document.getElementById('open');
      if (a) a.setAttribute('href', d);
      location.replace(d);
    })();
  </script>
</body>
</html>`;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(html);
}
