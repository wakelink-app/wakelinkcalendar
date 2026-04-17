import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson, readJsonBody } from '../../lib/http.mjs';
import { getSupabaseAdmin, getUserFromBearer } from '../../lib/supabaseAdmin.mjs';
import {
  createZohoAppointment,
  formatZohoBookingTime,
  getValidAccessTokenForOwner,
  truncateErr,
} from '../../lib/zohoBookings.mjs';

/**
 * POST /api/zoho/sync-booking
 * Body: { booking_id: string (uuid) }
 * Called after local instant-book confirmation; never rolls back the Wakelink booking.
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/sync-booking');
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
    return;
  }

  const supabase = getSupabaseAdmin();

  try {
    const { user, error: authErr } = await getUserFromBearer(req);
    if (!user?.id) {
      sendJson(res, 401, { ok: false, error: authErr || 'unauthorized' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid_json' });
      return;
    }
    const bookingId = typeof body.booking_id === 'string' ? body.booking_id.trim() : '';
    if (!bookingId) {
      sendJson(res, 400, { ok: false, error: 'missing_booking_id' });
      return;
    }

    const { data: booking, error: bErr } = await supabase
      .from('bookings')
      .select(
        'id, renter_id, owner_id, listing_id, start_time, end_time, status, zoho_booking_id, zoho_sync_status, renter_name'
      )
      .eq('id', bookingId)
      .maybeSingle();

    if (bErr || !booking) {
      sendJson(res, 404, { ok: false, error: 'booking_not_found' });
      return;
    }

    if (String(booking.renter_id) !== String(user.id)) {
      sendJson(res, 403, { ok: false, error: 'forbidden' });
      return;
    }

    if (String(booking.status) !== 'confirmed') {
      sendJson(res, 400, { ok: false, error: 'booking_not_confirmed' });
      return;
    }

    if (booking.zoho_booking_id) {
      sendJson(res, 200, { ok: true, skipped: true, reason: 'already_synced' });
      return;
    }

    const { data: listing, error: lErr } = await supabase
      .from('owner_listings')
      .select('id, owner_id, name, zoho_service_id, zoho_resource_id, zoho_resource_name')
      .eq('id', booking.listing_id)
      .maybeSingle();

    if (lErr || !listing) {
      await supabase
        .from('bookings')
        .update({
          zoho_sync_status: 'skipped',
          zoho_sync_error: truncateErr('listing_not_found'),
          updated_at: new Date().toISOString(),
        })
        .eq('id', bookingId);
      sendJson(res, 200, { ok: true, skipped: true, reason: 'listing_not_found' });
      return;
    }

    if (!listing.zoho_resource_id || !listing.zoho_service_id) {
      await supabase
        .from('bookings')
        .update({
          zoho_sync_status: 'skipped',
          zoho_sync_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', bookingId);
      sendJson(res, 200, { ok: true, skipped: true, reason: 'no_zoho_mapping' });
      return;
    }

    const ownerId = listing.owner_id;
    if (!ownerId || String(ownerId) !== String(booking.owner_id)) {
      await supabase
        .from('bookings')
        .update({
          zoho_sync_status: 'failed',
          zoho_sync_error: truncateErr('owner_listing_mismatch'),
          updated_at: new Date().toISOString(),
        })
        .eq('id', bookingId);
      sendJson(res, 200, { ok: false, skipped: false, error: 'owner_mismatch' });
      return;
    }

    let accessToken;
    let apiDomain;
    try {
      ({ accessToken, apiDomain } = await getValidAccessTokenForOwner(ownerId));
    } catch (e) {
      if (e?.code === 'not_connected') {
        await supabase
          .from('bookings')
          .update({
            zoho_sync_status: 'skipped',
            zoho_sync_error: truncateErr('owner_zoho_not_connected'),
            updated_at: new Date().toISOString(),
          })
          .eq('id', bookingId);
        sendJson(res, 200, { ok: true, skipped: true, reason: 'owner_zoho_not_connected' });
        return;
      }
      throw e;
    }

    const { data: ownerProfile } = await supabase
      .from('user_profiles')
      .select('schedule_timezone, email, full_name, phone_number')
      .eq('id', ownerId)
      .maybeSingle();

    const tz = ownerProfile?.schedule_timezone || 'America/New_York';
    const fromTime = formatZohoBookingTime(booking.start_time, tz);
    const toTime = formatZohoBookingTime(booking.end_time, tz);

    const { data: renterProfile } = await supabase
      .from('user_profiles')
      .select('email, full_name, phone_number')
      .eq('id', user.id)
      .maybeSingle();

    const renterEmail =
      renterProfile?.email || (typeof user.email === 'string' ? user.email : '') || 'noreply@wakelink.app';
    const customerDetails = {
      name: renterProfile?.full_name || booking.renter_name || 'Wakelink renter',
      email: renterEmail,
      phone_number: renterProfile?.phone_number || '0000000000',
    };

    const notes = `Wakelink booking ${bookingId} · ${listing.name || 'Jet ski'}`;

    const zohoRes = await createZohoAppointment({
      accessToken,
      apiDomain,
      serviceId: listing.zoho_service_id,
      resourceId: listing.zoho_resource_id,
      fromTime,
      toTime,
      timeZone: tz,
      customerDetails,
      notes,
    });

    const zStatus = zohoRes.json?.response?.status;
    const ret = zohoRes.json?.response?.returnvalue;
    const bookingRef =
      ret?.booking_id != null ? String(ret.booking_id) : ret?.appointment_id != null ? String(ret.appointment_id) : null;

    if (!zohoRes.ok || zStatus !== 'success' || !bookingRef) {
      const msg =
        zohoRes.json?.response?.logMessage?.join?.('; ') ||
        zohoRes.json?.message ||
        JSON.stringify(zohoRes.json).slice(0, 400);
      await supabase
        .from('bookings')
        .update({
          zoho_sync_status: 'failed',
          zoho_sync_error: truncateErr(msg || `http_${zohoRes.status}`),
          updated_at: new Date().toISOString(),
        })
        .eq('id', bookingId);
      sendJson(res, 200, {
        ok: false,
        synced: false,
        zoho_sync_status: 'failed',
        detail: truncateErr(msg),
      });
      return;
    }

    await supabase
      .from('bookings')
      .update({
        zoho_booking_id: bookingRef,
        zoho_sync_status: 'synced',
        zoho_sync_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', bookingId);

    sendJson(res, 200, {
      ok: true,
      synced: true,
      zoho_booking_id: bookingRef,
      resource_name: listing.zoho_resource_name || null,
    });
  } catch (e) {
    console.error('[zoho/sync-booking]', e);
    sendJson(res, 500, { ok: false, error: truncateErr(e?.message || String(e)) });
  }
}
