// @ts-nocheck
// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface UpdatePasswordRequest {
  email: string;
  newPassword: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // Only handle POST requests
  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed. Use POST.' }),
      {
        status: 405,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }

  // Log request details for debugging
  const contentType = req.headers.get('content-type') || '';
  console.log('📥 Incoming request:', {
    method: req.method,
    url: req.url,
    contentType: contentType,
    allHeaders: Object.fromEntries(req.headers.entries()),
  });

  try {
    // Get request body - read as text first, then parse JSON
    let body: UpdatePasswordRequest;
    try {
      // Read body as text - this is the most reliable method
      const bodyText = await req.text();
      
      console.log('📥 Raw body text received:', {
        length: bodyText.length,
        preview: bodyText.substring(0, 200),
        isEmpty: bodyText.trim().length === 0,
        isNull: bodyText === null,
        isUndefined: bodyText === undefined,
        type: typeof bodyText
      });
      
      // Check if body is empty
      if (!bodyText || bodyText.trim().length === 0) {
        console.error('❌ Request body is empty. Content-Type:', contentType);
        return new Response(
          JSON.stringify({ error: 'Missing parameters' }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      
      // Parse JSON from text
      body = JSON.parse(bodyText);
      
      // Log what we received (without sensitive data)
      console.log('📥 Parsed request body:', { 
        hasBody: !!body,
        hasEmail: !!body?.email,
        hasNewPassword: !!body?.newPassword,
        emailLength: body?.email?.length || 0,
        passwordLength: body?.newPassword?.length || 0,
        emailPreview: body?.email ? body.email.substring(0, 10) + '...' : 'missing'
      });
    } catch (parseError: any) {
      console.error('❌ Error parsing request body:', {
        error: parseError?.message || parseError,
        errorName: parseError?.name,
        errorStack: parseError?.stack
      });
      
      // Check if it's because body is empty or invalid JSON
      if (parseError?.message?.includes('Unexpected end of JSON input') || 
          parseError?.message?.includes('JSON') ||
          parseError?.name === 'SyntaxError') {
        return new Response(
          JSON.stringify({ error: 'Missing parameters' }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      
      return new Response(
        JSON.stringify({ error: 'Invalid request body. Expected JSON with email and newPassword.' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }
    
    // Validate body exists and has required fields
    if (!body || typeof body !== 'object') {
      console.error('❌ Body is not a valid object:', body);
      return new Response(
        JSON.stringify({ error: 'Missing parameters' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const { email, newPassword } = body;

    // Validate required fields
    if (!email || typeof email !== 'string' || email.trim().length === 0) {
      return new Response(
        JSON.stringify({ error: 'Email is required and must be a non-empty string' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length === 0) {
      return new Response(
        JSON.stringify({ error: 'newPassword is required and must be a non-empty string' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    if (newPassword.length < 6) {
      return new Response(
        JSON.stringify({ error: 'Password must be at least 6 characters' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // Get environment variables
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // Create admin client with service role key
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Find user by email using admin API
    // Note: listUsers() doesn't support filtering by email, so we need to list and filter
    // For better performance with large user bases, consider implementing pagination
    const trimmedEmail = email.toLowerCase().trim();
    
    let user: any = null;
    let page = 1;
    const perPage = 1000; // Supabase default is 50, but we can request up to 1000
    
    // Try to find user - iterate through pages if needed
    while (!user && page <= 10) { // Limit to 10 pages (10k users) to prevent infinite loops
      const { data: usersData, error: userError } = await supabaseAdmin.auth.admin.listUsers({
        page,
        perPage,
      });

      if (userError) {
        console.error('Error listing users:', userError);
        return new Response(
          JSON.stringify({ error: 'Failed to find user' }),
          {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }

      if (!usersData || !usersData.users || usersData.users.length === 0) {
        // No more users to check
        break;
      }

      // Find user by email (case-insensitive)
      user = usersData.users.find((u: any) => 
        u.email?.toLowerCase() === trimmedEmail
      );

      // If we found the user or there are fewer users than perPage, we're done
      if (user || usersData.users.length < perPage) {
        break;
      }

      page++;
    }

    if (!user) {
      return new Response(
        JSON.stringify({ error: 'User not found' }),
        {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // Update user password using admin API
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
      user.id,
      { password: newPassword.trim() }
    );

    if (updateError) {
      console.error('Error updating password:', updateError);
      return new Response(
        JSON.stringify({ error: updateError.message || 'Failed to update password' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Password updated successfully' }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (error: unknown) {
    console.error('Error in update-password function:', error);
    const errorMessage = error instanceof Error ? error.message : 'Internal server error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
