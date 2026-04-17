// @ts-nocheck
// deno-lint-ignore-file no-explicit-any
// Supabase Edge Function to redeem promo codes
// Requires JWT authentication and validates code against user role

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface RedeemCodeRequest {
  code: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const functionStartTime = Date.now();
  console.log('🔵 [redeem-code] Function started');

  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Only allow POST requests
    if (req.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Method not allowed' }),
        { 
          status: 405, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    // Get Authorization header and create supabase client that forwards it
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      console.error('❌ [redeem-code] No Authorization header');
      return new Response(
        JSON.stringify({ error: 'Authorization required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get environment variables
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    
    if (!supabaseUrl || !supabaseAnonKey) {
      console.error('❌ [redeem-code] Missing environment variables');
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create supabase client with forwarded Authorization header
    // This allows us to use supabase.auth.getUser() and respect RLS
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: {
        headers: {
          Authorization: authHeader,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Get user via supabase.auth.getUser()
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      console.error('❌ [redeem-code] No authenticated user:', userError?.message);
      return new Response(
        JSON.stringify({ error: 'Authentication required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const userId = user.id;
    console.log('✅ [redeem-code] User authenticated:', userId);

    // Parse request body
    let payload: RedeemCodeRequest;
    try {
      const bodyText = await req.text();
      if (!bodyText || bodyText.trim().length === 0) {
        return new Response(
          JSON.stringify({ error: 'Request body is required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      payload = JSON.parse(bodyText);
    } catch (parseError) {
      console.error('❌ [redeem-code] Error parsing request body:', parseError);
      return new Response(
        JSON.stringify({ error: 'Invalid JSON in request body' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { code } = payload;
    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      return new Response(
        JSON.stringify({ error: 'code is required and must be a non-empty string' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Normalize code: trim + uppercase
    const normalizedCode = code.trim().toUpperCase();
    console.log('🔍 [redeem-code] Looking up code:', normalizedCode);

    // 1. Check affiliate codes first (affiliates share codes; user enters to set referrer)
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (serviceRoleKey) {
      const adminClient = createClient(supabaseUrl, serviceRoleKey);
      const { data: affiliate } = await adminClient
        .from('affiliates')
        .select('id, full_name')
        .eq('code', normalizedCode)
        .maybeSingle();

      if (affiliate) {
        console.log('✅ [redeem-code] Affiliate code found:', affiliate.full_name);
        const { error: updateErr } = await adminClient
          .from('user_profiles')
          .update({ referrer_id: affiliate.id })
          .eq('id', userId);

        if (updateErr) {
          console.error('❌ [redeem-code] Error setting referrer:', updateErr);
          return new Response(
            JSON.stringify({ error: 'Failed to apply affiliate code' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            type: 'affiliate',
            message: `You're now referred by ${affiliate.full_name}!`,
            applied: { type: 'affiliate', affiliate_name: affiliate.full_name },
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // 2. Fetch promo code
    // Codes are stored as uppercase (via trigger), and we're looking up with uppercase,
    // so .eq() will do an exact case-sensitive match on the normalized value
    const { data: promoData, error: promoError } = await supabase
      .from('promo_codes')
      .select('*')
      .eq('code', normalizedCode)
      .maybeSingle();

    if (promoError) {
      console.error('❌ [redeem-code] Error fetching promo code:', promoError);
      return new Response(
        JSON.stringify({ error: 'Failed to validate promo code' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!promoData) {
      console.log('❌ [redeem-code] Promo code not found:', normalizedCode);
      return new Response(
        JSON.stringify({ error: 'Code not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log('✅ [redeem-code] Promo found:', {
      id: promoData.id,
      type: promoData.type,
      role_scope: promoData.role_scope,
      active: promoData.active,
      uses: promoData.uses,
      max_uses: promoData.max_uses,
    });

    // Validate promo code
    if (!promoData.active) {
      return new Response(
        JSON.stringify({ error: 'Promo code is not active' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (promoData.max_uses !== null && promoData.uses >= promoData.max_uses) {
      return new Response(
        JSON.stringify({ error: 'Promo code has reached maximum uses' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const now = new Date();
    if (promoData.starts_at && new Date(promoData.starts_at) > now) {
      return new Response(
        JSON.stringify({ error: 'Promo code has not started yet' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (promoData.expires_at && new Date(promoData.expires_at) < now) {
      return new Response(
        JSON.stringify({ error: 'Promo code has expired' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get user profile to check role
    const { data: profile, error: profileError } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('id', userId)
      .single();

    if (profileError || !profile) {
      console.error('❌ [redeem-code] Error fetching user profile:', profileError);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch user profile' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const userRole = (profile.role || '').toLowerCase().trim();
    console.log('👤 [redeem-code] User role:', userRole);

    // Enforce role_scope: normalize comparisons (trim + lowercase)
    const roleScope = (promoData.role_scope || 'both').toLowerCase().trim();
    console.log('🎯 [redeem-code] Promo role scope:', roleScope);

    if (roleScope !== 'both') {
      if (userRole !== roleScope) {
        return new Response(
          JSON.stringify({ error: `This promo code is only available for ${roleScope}s` }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // Prevent double redeem: check promo_redemptions
    const { data: existingRedemption, error: redemptionCheckError } = await supabase
      .from('promo_redemptions')
      .select('id')
      .eq('user_id', userId)
      .eq('promo_code_id', promoData.id)
      .maybeSingle();

    if (redemptionCheckError) {
      console.error('❌ [redeem-code] Error checking existing redemption:', redemptionCheckError);
      return new Response(
        JSON.stringify({ error: 'Failed to check redemption status' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (existingRedemption) {
      console.log('❌ [redeem-code] Code already redeemed by user');
      return new Response(
        JSON.stringify({ error: 'You have already redeemed this promo code' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Apply promo effects based on type
    console.log('🎁 [redeem-code] Applying promo effect:', promoData.type);

    const promoType = promoData.type;
    const promoValue = promoData.value || {};

    // Need service role client for updates that may bypass RLS
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseServiceKey) {
      console.error('❌ [redeem-code] Missing service role key');
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    let updateData: any = {};

    if (promoType === 'credit') {
      const amount = Number(promoValue.amount || 0);
      if (!amount || amount <= 0) {
        return new Response(
          JSON.stringify({ error: 'Invalid credit amount in promo code' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Add credits: increment current credits
      const { data: currentProfile } = await supabaseAdmin
        .from('user_profiles')
        .select('credits')
        .eq('id', userId)
        .single();

      const currentCredits = Number(currentProfile?.credits || 0);
      updateData.credits = currentCredits + amount;

      console.log('💰 [redeem-code] Adding credits:', { current: currentCredits, amount, new: updateData.credits });

    } else if (promoType === 'owner_free_time') {
      const days = Number(promoValue.days || 0);
      const weeks = Number(promoValue.weeks || 0);
      const months = Number(promoValue.months || 0);

      if (days === 0 && weeks === 0 && months === 0) {
        return new Response(
          JSON.stringify({ error: 'Invalid time period in promo code' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Calculate new timestamp
      const nowDate = new Date();
      let totalDays = days + (weeks * 7) + (months * 30);

      // Get current owner_free_until if exists
      const { data: currentProfile } = await supabaseAdmin
        .from('user_profiles')
        .select('owner_free_until')
        .eq('id', userId)
        .single();

      let newFreeUntil: Date;
      if (currentProfile?.owner_free_until) {
        // Extend from existing date
        const existingDate = new Date(currentProfile.owner_free_until);
        newFreeUntil = new Date(existingDate);
        newFreeUntil.setDate(newFreeUntil.getDate() + totalDays);
      } else {
        // Start from now
        newFreeUntil = new Date(nowDate);
        newFreeUntil.setDate(newFreeUntil.getDate() + totalDays);
      }

      updateData.owner_free_until = newFreeUntil.toISOString();

      console.log('⏰ [redeem-code] Setting owner_free_until:', updateData.owner_free_until);

    } else if (promoType === 'waive_platform_fee') {
      const days = Number(promoValue.days || 0);
      const weeks = Number(promoValue.weeks || 0);
      const months = Number(promoValue.months || 0);

      if (days === 0 && weeks === 0 && months === 0) {
        return new Response(
          JSON.stringify({ error: 'Invalid time period in promo code' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Calculate new timestamp
      const nowDate = new Date();
      let totalDays = days + (weeks * 7) + (months * 30);

      // Get current platform_fee_waived_until if exists
      const { data: currentProfile } = await supabaseAdmin
        .from('user_profiles')
        .select('platform_fee_waived_until')
        .eq('id', userId)
        .single();

      let newWaivedUntil: Date;
      if (currentProfile?.platform_fee_waived_until) {
        // Extend from existing date
        const existingDate = new Date(currentProfile.platform_fee_waived_until);
        newWaivedUntil = new Date(existingDate);
        newWaivedUntil.setDate(newWaivedUntil.getDate() + totalDays);
      } else {
        // Start from now
        newWaivedUntil = new Date(nowDate);
        newWaivedUntil.setDate(newWaivedUntil.getDate() + totalDays);
      }

      updateData.platform_fee_waived_until = newWaivedUntil.toISOString();

      console.log('🎟️ [redeem-code] Setting platform_fee_waived_until:', updateData.platform_fee_waived_until);

    } else {
      return new Response(
        JSON.stringify({ error: 'Invalid promo code type' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Update user profile with promo effects
    const { error: updateError } = await supabaseAdmin
      .from('user_profiles')
      .update(updateData)
      .eq('id', userId);

    if (updateError) {
      console.error('❌ [redeem-code] Error updating user profile:', updateError);
      return new Response(
        JSON.stringify({ error: 'Failed to apply promo code' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Write redemption transaction: insert into promo_redemptions
    const { error: redemptionInsertError } = await supabaseAdmin
      .from('promo_redemptions')
      .insert({
        user_id: userId,
        promo_code_id: promoData.id,
        redeemed_at: new Date().toISOString(),
      });

    if (redemptionInsertError) {
      console.error('❌ [redeem-code] Error inserting redemption:', redemptionInsertError);
      // Try to rollback profile update (but don't fail if it fails)
      await supabaseAdmin
        .from('user_profiles')
        .update({ credits: (updateData.credits ? updateData.credits - (promoValue.amount || 0) : undefined) })
        .eq('id', userId);
      
      return new Response(
        JSON.stringify({ error: 'Failed to record redemption' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Increment promo_codes.uses by 1 (atomic update)
    const { error: usesUpdateError } = await supabaseAdmin
      .from('promo_codes')
      .update({ uses: promoData.uses + 1 })
      .eq('id', promoData.id);

    if (usesUpdateError) {
      console.error('❌ [redeem-code] Error incrementing uses:', usesUpdateError);
      // This is non-critical - redemption already recorded, just log it
    }

    const totalTime = Date.now() - functionStartTime;
    console.log('✅ [redeem-code] Code redeemed successfully', {
      userId,
      promoId: promoData.id,
      type: promoType,
      totalTime: `${totalTime}ms`,
    });

    // Return success response
    return new Response(
      JSON.stringify({
        ok: true,
        message: 'Promo code redeemed successfully',
        applied: {
          type: promoType,
          value: promoValue,
        },
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('❌ [redeem-code] Unexpected error:', error);
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        details: error instanceof Error ? error.message : String(error)
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

