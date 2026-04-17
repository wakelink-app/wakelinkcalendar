// @ts-nocheck
// deno-lint-ignore-file no-explicit-any
// Deletes expired streams rows and their storage objects. Invoke on a schedule with service role.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const auth = req.headers.get('Authorization') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!serviceKey || auth !== `Bearer ${serviceKey}`) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!supabaseUrl) {
    return new Response(JSON.stringify({ error: 'Missing SUPABASE_URL' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const now = new Date().toISOString();
  let deleted = 0;

  for (let i = 0; i < 20; i++) {
    const { data: batch, error: selErr } = await admin
      .from('streams')
      .select('id, media_path, thumb_path')
      .lt('expires_at', now)
      .limit(100);

    if (selErr) {
      console.error('[purge-expired-streams] select', selErr);
      return new Response(JSON.stringify({ error: selErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!batch?.length) break;

    for (const row of batch) {
      const paths = [row.media_path, row.thumb_path].filter(Boolean);
      if (paths.length) {
        const { error: rmErr } = await admin.storage.from('streams').remove(paths);
        if (rmErr) console.warn('[purge-expired-streams] storage remove', rmErr.message, paths);
      }
      const { error: delErr } = await admin.from('streams').delete().eq('id', row.id);
      if (delErr) {
        console.error('[purge-expired-streams] delete row', delErr);
      } else {
        deleted++;
      }
    }
  }

  return new Response(JSON.stringify({ ok: true, deleted }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
