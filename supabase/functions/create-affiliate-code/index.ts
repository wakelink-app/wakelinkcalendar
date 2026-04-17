// @ts-nocheck
// deno-lint-ignore-file no-explicit-any
// Supabase Edge Function: Create affiliate code for authenticated user
// User provides name; we create/update affiliate and return a unique shareable code

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface AffiliateCodeRequest {
  name?: string;
  action?: 'get' | 'delete';
}

/** Generate a unique code from name: letters (up to 6) + 4 random digits */
function generateCodeFromName(name: string): string {
  const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 6) || 'AFF';
  const digits = Math.floor(1000 + Math.random() * 9000).toString();
  return letters + digits;
}

/** Find a unique code (retry on collision) */
async function ensureUniqueCode(
  adminClient: any,
  baseName: string,
  maxRetries = 5
): Promise<string> {
  for (let i = 0; i < maxRetries; i++) {
    const code = generateCodeFromName(baseName);
    const { data: existing } = await adminClient
      .from('affiliates')
      .select('id')
      .eq('code', code)
      .maybeSingle();
    if (!existing) return code;
  }
  // Fallback: add extra random chars
  const letters = baseName.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4) || 'AFF';
  return letters + Date.now().toString().slice(-6);
}

const jsonResponse = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    console.log('[create-affiliate-code] Request received');
    if (req.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Method not allowed' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Please log in and try again' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      console.error('[create-affiliate-code] Missing env:', { hasUrl: !!supabaseUrl, hasAnon: !!supabaseAnonKey, hasService: !!serviceRoleKey });
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Session expired. Please log in again' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let payload: AffiliateCodeRequest = {};
    try {
      const bodyText = await req.text();
      if (bodyText?.trim()) {
        payload = JSON.parse(bodyText);
      }
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON in request body' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const action = payload.action || (payload.name ? undefined : 'get');
    let userEmail = user.email || null;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Fallback: get email from user_profiles if auth user has none
    if (!userEmail) {
      const { data: profile } = await adminClient
        .from('user_profiles')
        .select('email')
        .eq('id', user.id)
        .maybeSingle();
      userEmail = profile?.email || null;
    }

    /** Find existing affiliate by email (or user_id if column exists) */
    const findExistingAffiliate = async () => {
      if (userEmail) {
        const { data: byEmail } = await adminClient
          .from('affiliates')
          .select('id, code, full_name')
          .eq('email', userEmail)
          .maybeSingle();
        if (byEmail) return byEmail;
      }
      return null;
    };

    // GET: Return existing code if any
    if (action === 'get') {
      const existing = await findExistingAffiliate();
      return new Response(
        JSON.stringify({ code: existing?.code || null }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // DELETE: Clear code so user can generate a new one
    if (action === 'delete') {
      const existing = await findExistingAffiliate();
      if (!existing) {
        return new Response(
          JSON.stringify({ success: true, code: null }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      await adminClient
        .from('affiliates')
        .update({ code: null })
        .eq('id', existing.id);
      return new Response(
        JSON.stringify({ success: true, code: null }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // CREATE: Generate new code
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    if (!name || name.length < 2) {
      return new Response(
        JSON.stringify({ error: 'Name must be at least 2 characters' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const existing = await findExistingAffiliate();
    if (existing) {
      if (existing.code) {
        return new Response(
          JSON.stringify({ code: existing.code, message: 'Your existing affiliate code' }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const newCode = await ensureUniqueCode(adminClient, name);
      const { error: updateErr } = await adminClient
        .from('affiliates')
        .update({ code: newCode, full_name: name })
        .eq('id', existing.id);

      if (updateErr) {
        console.error('[create-affiliate-code] Update error:', updateErr);
        return new Response(
          JSON.stringify({ error: updateErr.message || 'Failed to generate code' }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ code: newCode, message: 'Affiliate code created' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create new affiliate
    const newCode = await ensureUniqueCode(adminClient, name);
    const { data: inserted, error: insertErr } = await adminClient
      .from('affiliates')
      .insert({
        full_name: name,
        email: userEmail,
        code: newCode,
      })
      .select('code')
      .single();

    if (insertErr) {
      console.error('[create-affiliate-code] Insert error:', insertErr);
      const errMsg = insertErr.code === '23505'
        ? 'Code already taken, try again'
        : (insertErr.message || 'Failed to create affiliate');
      return new Response(
        JSON.stringify({ error: errMsg }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ code: inserted?.code || newCode, message: 'Affiliate code created' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : (typeof err === 'string' ? err : JSON.stringify(err));
    console.error('[create-affiliate-code] Uncaught error:', err);
    return jsonResponse({ error: errMsg || 'An unexpected error occurred' });
  }
});
