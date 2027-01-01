import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = ':memory:';
process.env.PAYMENT_MODE = 'sandbox';
process.env.SMS_MODE = 'sandbox';

let server: Server;
let baseUrl: string;
let adminToken: string;
let passengerToken: string;
let driver1Token: string;

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, data: json };
}

before(async () => {
  // Dynamic import so process.env.DATABASE_PATH = ':memory:' is applied before config.ts evaluates
  const { createApp } = await import('../src/server.js');
  const { resetDbForTests } = await import('../src/db/database.js');
  const { seedDatabase } = await import('../src/db/seed.js');

  resetDbForTests();
  seedDatabase();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '+252610000001', password: 'CafaasAdmin2026!' }),
  });
  assert.equal(adminLogin.status, 200);
  adminToken = String(adminLogin.data.token);

  const paxLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '+252615123456', password: 'Passenger2026!' }),
  });
  assert.equal(paxLogin.status, 200);
  passengerToken = String(paxLogin.data.token);

  const d1Login = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '+252615111222', password: 'Driver2026!' }),
  });
  assert.equal(d1Login.status, 200);
  driver1Token = String(d1Login.data.token);

  // Switch first tests to instant sandbox mode; dedicated test below exercises ussd_direct + incoming SMS!
  await api('/api/admin/settings/payment_flow_mode', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ value: 'sandbox' }),
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('CAFAAS API End-to-End', () => {
  it('serves health, public config with CAFAAS brand and default 20% penalty', async () => {
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.service, 'CAFAAS API');

    const pingRes = await fetch(`${baseUrl}/api/ping`);
    assert.equal(pingRes.status, 200);
    assert.equal(await pingRes.text(), 'ok');

    const cfg = await api('/api/config');
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.appName, 'CAFAAS');
    const rebook = cfg.data.rebooking as Record<string, unknown>;
    assert.equal(rebook.noShowPenaltyPercent, 20);
    assert.equal(rebook.addonEnabled, true);
  });

  it('supports driver self-registration + contact CAFAAS + Admin approval flow', async () => {
    // Unverified direct registration is blocked while require_registration_otp is enabled
    const blockedDirect = await api('/api/auth/driver-register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Cali Yuusuf Geelle',
        phone: '+252618001122',
        password: 'NewDriver2026!',
        nationalId: 'SO-99881',
        licenseNo: 'DL-MOG-9988',
        city: 'Muqdisho',
      }),
    });
    assert.equal(blockedDirect.status, 403);
    assert.equal(blockedDirect.data.code, 'OTP_VERIFICATION_REQUIRED');

    // Step 1: Request OTP for driver registration (no user created yet!)
    const reqOtp = await api('/api/auth/register/request-otp', {
      method: 'POST',
      body: JSON.stringify({
        role: 'driver',
        channel: 'whatsapp',
        fullName: 'Cali Yuusuf Geelle',
        phone: '+252618001122',
        password: 'NewDriver2026!',
        nationalId: 'SO-99881',
        licenseNo: 'DL-MOG-9988',
        city: 'Muqdisho',
        experienceYears: 5,
        plateNumber: 'SO-TEST-99',
        vehicleType: 'Hiace',
        makeModel: 'Toyota Hiace 2021',
        totalSeats: 14,
        contactMessage: 'Waxaan rabaa inaan ku biiro CAFAAS.',
      }),
    });
    assert.equal(reqOtp.status, 200);
    const regId = String(reqOtp.data.registrationId);
    const otpCode = String(reqOtp.data.sandboxOtp);
    assert.equal(otpCode.length, 6);

    // Before OTP verification, login MUST fail (account does not exist yet!)
    const loginBefore = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252618001122', password: 'NewDriver2026!' }),
    });
    assert.equal(loginBefore.status, 401);

    // Step 2: Verify OTP -> creates verified driver + vehicle atomically
    const reg = await api('/api/auth/register/verify', {
      method: 'POST',
      body: JSON.stringify({ registrationId: regId, code: otpCode }),
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.status, 'pending');
    const newDriverToken = String(reg.data.token);
    const driverId = String(reg.data.driverId);

    // Pending driver cannot publish trips yet
    const routesRes = await api('/api/trips/routes');
    const route = (routesRes.data.routes as Array<{ id: string }>)[0];
    const meRes = await api('/api/driver/me', {
      headers: { Authorization: `Bearer ${newDriverToken}` },
    });
    const vehicle = (meRes.data.vehicles as Array<{ id: string }>)[0];
    const blockedTrip = await api('/api/trips', {
      method: 'POST',
      headers: { Authorization: `Bearer ${newDriverToken}` },
      body: JSON.stringify({
        vehicleId: vehicle.id,
        routeId: route.id,
        departureAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
        priceUsd: 15,
      }),
    });
    assert.equal(blockedTrip.status, 403);

    // Admin approves driver
    const approve = await api(`/api/admin/drivers/${driverId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'approved', adminNotes: 'La xaqiijiyay.' }),
    });
    assert.equal(approve.status, 200);

    // Now approved driver can publish trip
    const createdTrip = await api('/api/trips', {
      method: 'POST',
      headers: { Authorization: `Bearer ${newDriverToken}` },
      body: JSON.stringify({
        vehicleId: vehicle.id,
        routeId: route.id,
        departureAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
        priceUsd: 15,
      }),
    });
    assert.equal(createdTrip.status, 201);
  });

  it('prevents double-booking and grants 0% penalty rebook when Badalaad Hore add-on is bought', async () => {
    const tripsRes = await api('/api/trips?origin=Muqdisho&destination=Baydhabo');
    const trips = tripsRes.data.trips as Array<{ id: string; price_usd: number }>;
    assert.ok(trips.length >= 2);
    const trip1 = trips[0];
    const trip2 = trips[1];

    // Book seat 1 WITH rebooking add-on + automatic EVC Plus payment
    const book1 = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        tripId: trip1.id,
        seatNumber: 1,
        passengerName: 'Aamina Cabdullaahi',
        passengerPhone: '+252615123456',
        rebookingAddonSelected: true,
        autoPayProvider: 'EVC_PLUS',
        paymentPhone: '+252615123456',
      }),
    });
    assert.equal(book1.status, 201);
    const tk1 = book1.data.ticket as {
      id: string;
      status: string;
      rebooking_addon_selected: number;
      rebooking_addon_fee_usd: number;
      total_price_usd: number;
      base_fare_usd: number;
    };
    assert.equal(tk1.status, 'CONFIRMED');
    assert.equal(tk1.rebooking_addon_selected, 1);
    assert.equal(tk1.total_price_usd, tk1.base_fare_usd + tk1.rebooking_addon_fee_usd);

    // Double booking same seat fails with 409
    const dup = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        tripId: trip1.id,
        seatNumber: 1,
        passengerName: 'Qof Kale',
        passengerPhone: '+252615222333',
        rebookingAddonSelected: false,
      }),
    });
    assert.equal(dup.status, 409);

    // Also book seat 2 WITHOUT rebooking add-on + automatic ZAAD payment
    const book2 = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        tripId: trip1.id,
        seatNumber: 2,
        passengerName: 'Aamina Lamaad',
        passengerPhone: '+252615123456',
        rebookingAddonSelected: false,
        autoPayProvider: 'ZAAD',
        paymentPhone: '+252634123456',
      }),
    });
    assert.equal(book2.status, 201);
    const tk2 = book2.data.ticket as { id: string; status: string; base_fare_usd: number };
    assert.equal(tk2.status, 'CONFIRMED');

    // Close boarding -> both missed passengers become REBOOK_ELIGIBLE
    const closeRes = await api(`/api/trips/${trip1.id}/close-boarding`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${driver1Token}` },
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.missedCount, 2);

    // Quote for tk1 (WITH add-on) => 0% penalty!
    const q1 = await api(`/api/tickets/${tk1.id}/rebook-quote?newTripId=${trip2.id}`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(q1.status, 200);
    const quote1 = q1.data.quote as { penaltyPercent: number; penaltyUsd: number; creditUsd: number };
    assert.equal(quote1.penaltyPercent, 0);
    assert.equal(quote1.penaltyUsd, 0);
    assert.equal(quote1.creditUsd, tk1.base_fare_usd);

    // Quote for tk2 (WITHOUT add-on) => 20% penalty!
    const q2 = await api(`/api/tickets/${tk2.id}/rebook-quote?newTripId=${trip2.id}`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(q2.status, 200);
    const quote2 = q2.data.quote as { penaltyPercent: number; penaltyUsd: number; creditUsd: number };
    assert.equal(quote2.penaltyPercent, 20);
    assert.equal(quote2.penaltyUsd, Math.round(tk2.base_fare_usd * 0.2 * 100) / 100);

    // Admin dynamically changes penalty to 15% -> quote updates immediately!
    const upd = await api('/api/admin/settings/no_show_penalty_percent', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ value: 15 }),
    });
    assert.equal(upd.status, 200);

    const q2After = await api(`/api/tickets/${tk2.id}/rebook-quote?newTripId=${trip2.id}`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    const quote2After = q2After.data.quote as { penaltyPercent: number };
    assert.equal(quote2After.penaltyPercent, 15);

    // Restore default 20% penalty and transfer tk1 to trip2 seat 3
    await api('/api/admin/settings/no_show_penalty_percent', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ value: 20 }),
    });

    const rebook1 = await api(`/api/tickets/${tk1.id}/rebook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        newTripId: trip2.id,
        newSeatNumber: 3,
      }),
    });
    assert.equal(rebook1.status, 201);
    const newTk1 = rebook1.data.newTicket as { status: string; seat_number: number };
    assert.equal(newTk1.status, 'CONFIRMED');
    assert.equal(newTk1.seat_number, 3);

    // Verify SMS logs captured booking + missed-trip + rebooking + driver approval SMS
    const smsRes = await api('/api/admin/sms-logs', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(smsRes.status, 200);
    const logs = smsRes.data.logs as Array<{ template: string }>;
    const templates = new Set(logs.map((l) => l.template));
    assert.ok(templates.has('TICKET_CONFIRMED'));
    assert.ok(templates.has('MISSED_TRIP_REBOOK'));
    assert.ok(templates.has('TICKET_REBOOKED'));
    assert.ok(templates.has('DRIVER_STATUS_CHANGED'));
  });

  it('handles OTP login and driver-fault cancellation with 0% penalty', async () => {
    const otpReq = await api('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252617445566' }),
    });
    assert.equal(otpReq.status, 200);
    const code = String(otpReq.data.sandboxOtp);
    assert.equal(code.length, 6);

    const otpVerify = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        phone: '+252617445566',
        code,
        fullName: 'Faarax Warsame',
      }),
    });
    assert.equal(otpVerify.status, 200);
    const otpToken = String(otpVerify.data.token);

    // Book a Hargeysa -> Berbera ticket without add-on
    const hrgTrips = await api('/api/trips?origin=Hargeysa&destination=Berbera');
    const trip = (hrgTrips.data.trips as Array<{ id: string; price_usd: number }>)[0];
    const booked = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${otpToken}` },
      body: JSON.stringify({
        tripId: trip.id,
        seatNumber: 1,
        passengerName: 'Faarax Warsame',
        passengerPhone: '+252617445566',
        rebookingAddonSelected: false,
        autoPayProvider: 'SAHAL',
        paymentPhone: '+252907445566',
      }),
    });
    assert.equal(booked.status, 201);
    const tkId = String((booked.data.ticket as { id: string }).id);

    // Admin cancels trip (driver fault) => 0% penalty even without add-on!
    const cancel = await api(`/api/trips/${trip.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reason: 'Gaarigu wuu xumaaday' }),
    });
    assert.equal(cancel.status, 200);

    const quoteRes = await api(`/api/tickets/${tkId}/rebook-quote`, {
      headers: { Authorization: `Bearer ${otpToken}` },
    });
    const q = quoteRes.data.quote as { reason: string; penaltyPercent: number; creditUsd: number };
    assert.equal(q.reason, 'driver_fault');
    assert.equal(q.penaltyPercent, 0);
    assert.equal(q.creditUsd, trip.price_usd);
  });

  it('builds exact multi-carrier USSD PIN prompts (Hormuud *712*, Somnet *812*) and auto-confirms via receipt SMS', async () => {
    // Enable ussd_direct
    await api('/api/admin/settings/payment_flow_mode', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ value: 'ussd_direct' }),
    });

    const tripsRes = await api('/api/trips?origin=Garowe&destination=Gaalkacyo');
    const trip = (tripsRes.data.trips as Array<{ id: string; price_usd: number }>)[0];

    // 1) Hormuud EVC Plus => *712*619232487*amount#
    const book = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        tripId: trip.id,
        seatNumber: 2,
        passengerName: 'Aamina Cabdullaahi',
        passengerPhone: '+252615123456',
        rebookingAddonSelected: true,
        autoPayProvider: 'EVC_PLUS',
        paymentPhone: '+252615123456',
      }),
    });
    assert.equal(book.status, 201);
    const tk = book.data.ticket as { id: string; status: string; total_price_usd: number };
    const payWrap = book.data.payment as {
      payment: { id: string; status: string; ussd_code: string };
      launch: { flowMode: string; ussdCode: string; dialUri: string; receiverPhone: string };
    };
    const expectedAmt = Number.isInteger(tk.total_price_usd)
      ? String(tk.total_price_usd)
      : tk.total_price_usd.toFixed(2).replace(/0$/, '');

    assert.equal(tk.status, 'PENDING_PAYMENT');
    assert.equal(payWrap.launch.flowMode, 'ussd_direct');
    assert.equal(payWrap.launch.ussdCode, `*712*619232487*${expectedAmt}#`);
    assert.equal(payWrap.launch.dialUri, `tel:*712*619232487*${expectedAmt}%23`);

    // 2) Somnet => *812*619232487*amount#
    const bookSomnet = await api('/api/tickets/book', {
      method: 'POST',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        tripId: trip.id,
        seatNumber: 3,
        passengerName: 'Cali Somnet',
        passengerPhone: '+252682223344',
        rebookingAddonSelected: false,
        autoPayProvider: 'SOMNET',
        paymentPhone: '+252682223344',
      }),
    });
    assert.equal(bookSomnet.status, 201);
    const paySomnet = bookSomnet.data.payment as {
      launch: { ussdCode: string; dialUri: string };
    };
    assert.equal(paySomnet.launch.ussdCode, `*812*619232487*${trip.price_usd}#`);
    assert.equal(paySomnet.launch.dialUri, `tel:*812*619232487*${trip.price_usd}%23`);

    // Simulate incoming EVC Plus confirmation SMS arriving on the CAFAAS receiver SIM (619232487)
    const smsWebhook = await api('/api/payments/incoming-sms', {
      method: 'POST',
      body: JSON.stringify({
        sender: 'EVCPlus',
        body: `[-EVCPlus-] Waxaad $${expectedAmt} ka heshay 615123456 Taariikh: 30/12/2026.`,
      }),
    });
    assert.equal(smsWebhook.status, 200);
    assert.equal(smsWebhook.data.matched, true);
    assert.equal(smsWebhook.data.ticketStatus, 'CONFIRMED');

    // Polling endpoint now returns CONFIRMED automatically!
    const statusRes = await api(`/api/payments/${payWrap.payment.id}/status`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.ticketStatus, 'CONFIRMED');
  });

  it('persists newly registered passenger credentials, profile updates, and password changes', async () => {
    // Unverified legacy /api/auth/register MUST be rejected while OTP verification is mandatory
    const unverifiedBlocked = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Mohamed Test User',
        phone: '+252689266188',
        email: 'mohamed.test@cafaas.so',
        password: 'OldPassword123!',
      }),
    });
    assert.equal(unverifiedBlocked.status, 403);
    assert.equal(unverifiedBlocked.data.code, 'OTP_VERIFICATION_REQUIRED');

    // Step 1: request OTP via Email
    const reqEmail = await api('/api/auth/register/request-otp', {
      method: 'POST',
      body: JSON.stringify({
        role: 'passenger',
        channel: 'email',
        fullName: 'Mohamed Test User',
        phone: '+252689266188',
        email: 'mohamed.test@cafaas.so',
        password: 'OldPassword123!',
      }),
    });
    assert.equal(reqEmail.status, 200);
    assert.equal(reqEmail.data.channel, 'email');
    const regId = String(reqEmail.data.registrationId);

    // Resend switching channel from email -> sms works cleanly
    const resendSms = await api('/api/auth/register/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ registrationId: regId, channel: 'sms' }),
    });
    assert.equal(resendSms.status, 200);
    assert.equal(resendSms.data.channel, 'sms');
    const smsOtp = String(resendSms.data.sandboxOtp);

    // Wrong OTP fails and does NOT create account
    const wrongVerify = await api('/api/auth/register/verify', {
      method: 'POST',
      body: JSON.stringify({ registrationId: regId, code: '000000' }),
    });
    assert.equal(wrongVerify.status, 400);

    const noUserYet = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252689266188', password: 'OldPassword123!' }),
    });
    assert.equal(noUserYet.status, 401);

    // Correct OTP verifies & creates account
    const reg = await api('/api/auth/register/verify', {
      method: 'POST',
      body: JSON.stringify({ registrationId: regId, code: smsOtp }),
    });
    assert.equal(reg.status, 201);
    assert.equal((reg.data.user as { phoneVerified: boolean }).phoneVerified, true);
    const token = String(reg.data.token);

    // Log in again with the saved phone & password
    const login1 = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252689266188', password: 'OldPassword123!' }),
    });
    assert.equal(login1.status, 200);

    // Update profile
    const upd = await api('/api/auth/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fullName: 'Mohamed Cabdullaahi', email: 'm.cabdi@cafaas.so' }),
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.fullName, 'Mohamed Cabdullaahi');

    // Change password
    const chg = await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        currentPassword: 'OldPassword123!',
        newPassword: 'NewPassword456!',
      }),
    });
    assert.equal(chg.status, 200);

    // Old password fails, new password succeeds
    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252689266188', password: 'OldPassword123!' }),
    });
    assert.equal(badLogin.status, 401);
    const goodLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252689266188', password: 'NewPassword456!' }),
    });
    assert.equal(goodLogin.status, 200);
    assert.equal((goodLogin.data.user as { fullName: string }).fullName, 'Mohamed Cabdullaahi');
  });

  it('gives admin full user creation, user password reset, own password change, and APK download config', async () => {
    const boot = await api('/api/admin/bootstrap', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(boot.status, 200);
    assert.equal((boot.data.me as { id: string }).id, 'u-admin-001');
    assert.ok(Array.isArray(boot.data.settings) && (boot.data.settings as unknown[]).length > 10);

    const cfg = await api('/api/config');
    assert.equal(cfg.status, 200);
    assert.ok(String(cfg.data.passengerApkUrl).includes('CAFAAS-Passenger.apk'));
    assert.ok(String(cfg.data.driverApkUrl).includes('CAFAAS-Driver.apk'));

    const created = await api('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: 'Xasan Test',
        phone: '+252618889900',
        password: 'InitialPass1!',
        role: 'passenger',
        creditBalance: 5,
      }),
    });
    assert.equal(created.status, 201);
    const uid = String((created.data.user as { id: string }).id);

    const reset = await api(`/api/admin/users/${uid}/reset-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ newPassword: 'AdminResetPass2!', notifySms: true }),
    });
    assert.equal(reset.status, 200);

    const failOld = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252618889900', password: 'InitialPass1!' }),
    });
    assert.equal(failOld.status, 401);

    const okNew = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252618889900', password: 'AdminResetPass2!' }),
    });
    assert.equal(okNew.status, 200);

    // Admin deletes the temp user
    const deletedToken = String(okNew.data.token);
    const del = await api(`/api/admin/users/${uid}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(del.status, 200);

    // Deleted user's stale JWT returns 401 so clients auto-logout cleanly
    const staleMe = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${deletedToken}` },
    });
    assert.equal(staleMe.status, 401);

    // Admin changes own password and changes it back
    const adminChg = await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        currentPassword: 'CafaasAdmin2026!',
        newPassword: 'TempAdminPass99!',
      }),
    });
    assert.equal(adminChg.status, 200);

    const adminLoginNew = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252610000001', password: 'TempAdminPass99!' }),
    });
    assert.equal(adminLoginNew.status, 200);

    await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLoginNew.data.token}` },
      body: JSON.stringify({
        currentPassword: 'TempAdminPass99!',
        newPassword: 'CafaasAdmin2026!',
      }),
    });
  });

  it('queues WhatsApp OTP from +252619232487, supports forgot/reset password, and scrubs OTP on mark-sent', async () => {
    const forgot = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', channel: 'whatsapp' }),
    });
    assert.equal(forgot.status, 200);
    assert.equal(forgot.data.channel, 'whatsapp');
    assert.equal(forgot.data.senderPhone, '+252619232487');
    assert.equal(forgot.data.deliveryMode, 'admin_queue');
    const code = String(forgot.data.sandboxOtp);
    assert.equal(code.length, 6);

    // Admin fetches WhatsApp outbox queue and sees the pending wa.me link with OTP
    const outbox = await api('/api/admin/whatsapp/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(outbox.status, 200);
    assert.equal(outbox.data.senderPhone, '+252619232487');
    assert.ok(Number(outbox.data.pendingCount) >= 1);
    const items = outbox.data.items as Array<{
      id: string;
      status: string;
      wa_link: string;
      message: string;
      from_phone: string;
    }>;
    const pendingItem = items.find((i) => i.status === 'PENDING' && i.message.includes(code));
    assert.ok(pendingItem);
    assert.equal(pendingItem.from_phone, '+252619232487');
    assert.ok(pendingItem.wa_link.startsWith('https://wa.me/252615123456?text='));

    // Admin marks sent -> OTP code is scrubbed from stored message & wa_link cleared
    const mark = await api(`/api/admin/whatsapp/outbox/${pendingItem.id}/mark-sent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(mark.status, 200);

    const outboxAfter = await api('/api/admin/whatsapp/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const scrubbed = (outboxAfter.data.items as Array<{ id: string; status: string; message: string; wa_link: string | null }>).find(
      (i) => i.id === pendingItem.id,
    );
    assert.ok(scrubbed);
    assert.equal(scrubbed.status, 'SENT');
    assert.equal(scrubbed.wa_link, null);
    assert.equal(scrubbed.message.includes(code), false);

    // User resets password with the verified OTP
    const reset = await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        phone: '+252615123456',
        code,
        newPassword: 'ResetViaWhatsApp99!',
      }),
    });
    assert.equal(reset.status, 200);

    const badOld = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', password: 'Passenger2026!' }),
    });
    assert.equal(badOld.status, 401);

    const okNew = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', password: 'ResetViaWhatsApp99!' }),
    });
    assert.equal(okNew.status, 200);

    // Restore original demo passenger password
    await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${okNew.data.token}` },
      body: JSON.stringify({
        currentPassword: 'ResetViaWhatsApp99!',
        newPassword: 'Passenger2026!',
      }),
    });

    // Verify gateway status flags, test endpoint, and live support_whatsapp config sync
    const waTest = await api('/api/admin/whatsapp/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ toPhone: '+252619232487' }),
    });
    assert.equal(waTest.status, 200);
    assert.equal(waTest.data.status, 'PENDING');
    assert.equal(outboxAfter.data.ultramsgConfigured, false);
    assert.equal(outboxAfter.data.greenApiConfigured, false);
    assert.equal(outboxAfter.data.evolutionConfigured, false);

    const updSupport = await api('/api/admin/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ settings: { support_whatsapp: '+252617778899' } }),
    });
    assert.equal(updSupport.status, 200);
    const liveCfg = await api('/api/config');
    assert.equal(liveCfg.data.supportWhatsapp, '+252617778899');
    await api('/api/admin/settings/support_whatsapp', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ value: '+252619232487' }),
    });
  });

  it('queues Email OTP, supports forgot/reset password via email, scrubs OTP on mark-sent, and marks failed', async () => {
    // Ensure demo passenger has a known email on file
    const meRes = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(meRes.status, 200);
    await api('/api/auth/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({ email: 'aamina.pax@cafaas.so' }),
    });

    // Request forgot-password OTP via Email using the email identifier directly
    const forgotEmail = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'aamina.pax@cafaas.so', channel: 'email' }),
    });
    assert.equal(forgotEmail.status, 200);
    assert.equal(forgotEmail.data.channel, 'email');
    assert.equal(forgotEmail.data.deliveryMode, 'admin_queue');
    assert.equal(forgotEmail.data.maskedEmail, 'aa***@cafaas.so');
    const code = String(forgotEmail.data.sandboxOtp);
    assert.equal(code.length, 6);

    // Admin fetches email outbox and sees pending item containing OTP
    const outbox = await api('/api/admin/email/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(outbox.status, 200);
    assert.ok(Number(outbox.data.pendingCount) >= 1);
    const items = outbox.data.items as Array<{
      id: string;
      status: string;
      to_email: string;
      text_body: string;
      html_body: string;
    }>;
    const pending = items.find((i) => i.status === 'PENDING' && i.to_email === 'aamina.pax@cafaas.so');
    assert.ok(pending);
    assert.ok(pending.text_body.includes(code));
    assert.ok(pending.html_body.includes(code));
    assert.ok(pending.html_body.includes('/brand/cafaas_icon.jpg'));

    // Mark sent -> scrubs OTP from both text_body and html_body
    const mark = await api(`/api/admin/email/outbox/${pending.id}/mark-sent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ externalId: 'local-smtp-123' }),
    });
    assert.equal(mark.status, 200);

    const outboxAfter = await api('/api/admin/email/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const scrubbed = (outboxAfter.data.items as Array<{ id: string; status: string; text_body: string; html_body: string }>).find(
      (i) => i.id === pending.id,
    );
    assert.ok(scrubbed);
    assert.equal(scrubbed.status, 'SENT');
    assert.equal(scrubbed.text_body.includes(code), false);
    assert.equal(scrubbed.html_body.includes(code), false);

    // Reset password using email identifier
    const reset = await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'aamina.pax@cafaas.so',
        code,
        newPassword: 'ResetViaEmail99!',
      }),
    });
    assert.equal(reset.status, 200);

    const okLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', password: 'ResetViaEmail99!' }),
    });
    assert.equal(okLogin.status, 200);

    // Restore demo passenger password
    await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${okLogin.data.token}` },
      body: JSON.stringify({
        currentPassword: 'ResetViaEmail99!',
        newPassword: 'Passenger2026!',
      }),
    });

    // Test endpoint & mark-failed on Email and WhatsApp outboxes
    const emailTest = await api('/api/admin/email/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ toEmail: 'test.admin@cafaas.so' }),
    });
    assert.equal(emailTest.status, 200);
    assert.equal(emailTest.data.status, 'PENDING');

    const eQueue = await api('/api/admin/email/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const testEmailItem = (eQueue.data.items as Array<{ id: string; status: string; to_email: string }>).find(
      (i) => i.status === 'PENDING' && i.to_email === 'test.admin@cafaas.so',
    );
    assert.ok(testEmailItem);
    const failEmail = await api(`/api/admin/email/outbox/${testEmailItem.id}/mark-failed`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ errorMessage: 'Simulated SMTP auth error' }),
    });
    assert.equal(failEmail.status, 200);

    const waQueue = await api('/api/admin/whatsapp/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const pendingWa = (waQueue.data.items as Array<{ id: string; status: string }>).find((i) => i.status === 'PENDING');
    assert.ok(pendingWa);
    const failWa = await api(`/api/admin/whatsapp/outbox/${pendingWa.id}/mark-failed`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ errorMessage: 'Number not on WhatsApp' }),
    });
    assert.equal(failWa.status, 200);

    // Verify real-time SSE stream pushes otp_queued immediately when forgot-password is requested
    const abortCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/admin/otp-stream`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      signal: abortCtrl.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') ?? '').includes('text/event-stream'));
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const firstChunk = decoder.decode((await reader.read()).value);
    assert.ok(firstChunk.includes('event: connected'));
    const trig = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', channel: 'whatsapp' }),
    });
    assert.equal(trig.status, 200);
    const secondChunk = decoder.decode((await reader.read()).value);
    assert.ok(secondChunk.includes('event: otp_queued'));
    abortCtrl.abort();

    // Verify embedded 24/7 Cloud WhatsApp endpoints & mode switching work safely
    const embStatus = await api('/api/admin/whatsapp/embedded/status', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(embStatus.status, 200);
    assert.equal(embStatus.data.connected, false);
    assert.equal(embStatus.data.state, 'stopped');

    const switchRes = await api('/api/admin/whatsapp/embedded/set-mode', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'embedded_qr' }),
    });
    assert.equal(switchRes.status, 200);
    assert.equal(switchRes.data.mode, 'embedded_qr');

    // When embedded QR is not paired yet, OTP safely stays PENDING instead of failing
    const embForgot = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', channel: 'whatsapp' }),
    });
    assert.equal(embForgot.status, 200);
    assert.equal(embForgot.data.deliveryMode, 'embedded_qr');

    await api('/api/admin/whatsapp/embedded/set-mode', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'admin_queue' }),
    });

    // Verify email webhookConfigured flag is exposed cleanly in outbox metadata
    const emMetaRes = await api('/api/admin/email/outbox', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(emMetaRes.status, 200);
    assert.equal(emMetaRes.data.webhookConfigured, false);

    // Verify encrypted in-panel email config save never exposes secret passwords
    const saveCfg = await api('/api/admin/email/config', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        mode: 'smtp',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpUser: 'demo@gmail.com',
        smtpPass: 'abcd efgh ijkl mnop',
        fromEmail: 'CAFAAS',
      }),
    });
    assert.equal(saveCfg.status, 200);
    assert.equal(saveCfg.data.config.hasSmtpPass, true);
    assert.equal(saveCfg.data.config.smtpPass, undefined);
    assert.equal(saveCfg.data.config.fromEmail, 'CAFAAS <demo@gmail.com>');

    const pubCfg = await api('/api/config');
    assert.equal(JSON.stringify(pubCfg.data).includes('abcdefghijklmnop'), false);
    const allSettings = await api('/api/admin/settings', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(JSON.stringify(allSettings.data).includes('abcdefghijklmnop'), false);

    // Restore admin_queue mode
    await api('/api/admin/email/config', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'admin_queue', clearSmtpPass: true }),
    });
  });

  it('queues SIM Card SMS Gateway jobs, pushes SSE events, verifies gateway key auth, scrubs OTP on ack, and supports retry/cancel', async () => {
    // Switch SMS mode to sim_gateway and generate a fresh gateway key
    const cfgSave = await api('/api/admin/sms/config', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        mode: 'sim_gateway',
        simSlot: 1,
        delaySeconds: 2,
        maxPerMinute: 20,
        regenerateGatewayKey: true,
      }),
    });
    assert.equal(cfgSave.status, 200);
    const gwKey = String(cfgSave.data.newGatewayKey ?? '');
    assert.ok(gwKey.startsWith('cafaas_sms_'));
    assert.equal(cfgSave.data.config.mode, 'sim_gateway');
    assert.equal(cfgSave.data.config.simSlot, 1);
    assert.equal(cfgSave.data.config.simGatewayConfigured, true);

    // Never leak gateway key via GET /api/admin/sms/config, /api/config, or /api/admin/settings
    const cfgGet = await api('/api/admin/sms/config', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(cfgGet.status, 200);
    assert.equal(JSON.stringify(cfgGet.data).includes(gwKey), false);
    const pubCfg = await api('/api/config');
    assert.equal(JSON.stringify(pubCfg.data).includes(gwKey), false);
    const allSettings = await api('/api/admin/settings', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(JSON.stringify(allSettings.data).includes(gwKey), false);

    // Bad or missing gateway key returns 401
    const badPing = await api('/api/sms-gateway/ping');
    assert.equal(badPing.status, 401);
    const wrongPing = await api('/api/sms-gateway/ping', {
      headers: { 'X-Gateway-Key': 'wrong_key_12345' },
    });
    assert.equal(wrongPing.status, 401);

    // Valid heartbeat updates deviceOnline=true and device metadata
    const hb = await api('/api/sms-gateway/heartbeat', {
      method: 'POST',
      headers: { 'X-Gateway-Key': gwKey },
      body: JSON.stringify({
        deviceName: 'Samsung A14 SIM',
        battery: 88,
        charging: true,
        simInfo: 'SIM1: Hormuud | SIM2: Somnet',
        simSlot: 1,
      }),
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.data.ok, true);

    const statusNow = await api('/api/admin/sms/config', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(statusNow.data.deviceOnline, true);
    assert.equal(statusNow.data.device.deviceName, 'Samsung A14 SIM');
    assert.equal(statusNow.data.device.battery, 88);

    // Open SSE stream on /api/sms-gateway/stream and confirm instant sms_queued push
    const abortCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/sms-gateway/stream`, {
      headers: { 'X-Gateway-Key': gwKey },
      signal: abortCtrl.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') ?? '').includes('text/event-stream'));
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    const connectedChunk = decoder.decode((await reader.read()).value);
    assert.ok(connectedChunk.includes('event: connected'));

    // Queue manual SMS -> PENDING + triggers sms_queued event
    const sendRes = await api('/api/admin/sms/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        toPhone: '+252615998877',
        message: 'CAFAAS: Tijaabo SMS sim card ah!',
        simSlot: 2,
      }),
    });
    assert.equal(sendRes.status, 201);
    const smsId = String(sendRes.data.log.id);
    assert.equal(sendRes.data.log.status, 'PENDING');
    assert.equal(sendRes.data.log.provider_mode, 'sim_gateway');
    assert.equal(sendRes.data.log.sim_slot, 2);

    const queuedChunk = decoder.decode((await reader.read()).value);
    assert.ok(queuedChunk.includes('event: sms_queued'));
    assert.ok(queuedChunk.includes(smsId));
    abortCtrl.abort();

    // Phone fetches pending queue
    const pendingRes = await api('/api/sms-gateway/pending', {
      headers: { 'X-Gateway-Key': gwKey },
    });
    assert.equal(pendingRes.status, 200);
    const found = (pendingRes.data.items as Array<{ id: string; sim_slot: number; to_phone: string }>).find(
      (i) => i.id === smsId,
    );
    assert.ok(found);
    assert.equal(found.sim_slot, 2);
    assert.equal(found.to_phone, '+252615998877');

    // Phone reports FAILED -> admin retries -> phone acks SENT
    const failAck = await api(`/api/sms-gateway/ack/${smsId}`, {
      method: 'POST',
      headers: { 'X-Gateway-Key': gwKey },
      body: JSON.stringify({ ok: false, errorMessage: 'RESULT_ERROR_NO_SERVICE' }),
    });
    assert.equal(failAck.status, 200);

    const retryRes = await api(`/api/admin/sms/outbox/${smsId}/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(retryRes.status, 200);

    const okAck = await api(`/api/sms-gateway/ack/${smsId}`, {
      method: 'POST',
      headers: { 'X-Gateway-Key': gwKey },
      body: JSON.stringify({ ok: true, externalId: 'SIM-TEST-001', simSlot: 2 }),
    });
    assert.equal(okAck.status, 200);

    // Verify OTP scrubbing when OTP template is acknowledged via sendSms + ack
    const { sendSms } = await import('../src/services/sms.js');
    const otpSent = await sendSms({
      toPhone: '+252615000111',
      template: 'OTP_LOGIN',
      message: 'CAFAAS: Koodkaaga OTP waa 482913. Ha la wadaagin qofna.',
    });
    assert.equal(otpSent.status, 'PENDING');
    await api(`/api/sms-gateway/ack/${otpSent.id}`, {
      method: 'POST',
      headers: { 'X-Gateway-Key': gwKey },
      body: JSON.stringify({ status: 'SENT' }),
    });
    const logsRes = await api('/api/admin/sms-logs', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const scrubbedOtp = (logsRes.data.logs as Array<{ id: string; status: string; message: string }>).find(
      (l) => l.id === otpSent.id,
    );
    assert.ok(scrubbedOtp);
    assert.equal(scrubbedOtp.status, 'SENT');
    assert.equal(scrubbedOtp.message.includes('482913'), false);

    // Verify cancel on a queued test SMS
    const testSms = await api('/api/admin/sms/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ toPhone: '+252615111222' }),
    });
    assert.equal(testSms.status, 200);
    assert.equal(testSms.data.status, 'PENDING');
    const cancelRes = await api(`/api/admin/sms/outbox/${testSms.data.log.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(cancelRes.status, 200);

    // Verify overview includes pendingSms metric
    const ov = await api('/api/admin/overview', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ov.status, 200);
    assert.equal(typeof ov.data.metrics.pendingSms, 'number');

    // Verify strict 3-step Forgot Password via SMS channel (sim_gateway queues PENDING!)
    const fSms = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', channel: 'sms' }),
    });
    assert.equal(fSms.status, 200);
    assert.equal(fSms.data.channel, 'sms');
    assert.equal(fSms.data.deliveryMode, 'sim_gateway');
    const smsResetCode = String(fSms.data.sandboxOtp);

    const pendingSmsCheck = await api('/api/sms-gateway/pending', {
      headers: { 'X-Gateway-Key': gwKey },
    });
    assert.ok(
      (pendingSmsCheck.data.items as Array<{ template: string; to_phone: string }>).some(
        (i) => i.template === 'FORGOT_PASSWORD_OTP' && i.to_phone === '+252615123456',
      ),
    );

    // Step 2: verify-reset-otp returns short-lived resetToken (NOT usable as login token!)
    const vr = await api('/api/auth/verify-reset-otp', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', code: smsResetCode }),
    });
    assert.equal(vr.status, 200);
    const resetToken = String(vr.data.resetToken);
    assert.ok(resetToken.length > 20);

    const abusedAsLogin = await api('/api/auth/me', {
      headers: { Authorization: `Bearer ${resetToken}` },
    });
    assert.equal(abusedAsLogin.status, 401);

    // Step 3: reset-password using resetToken (no code re-entry required!)
    const rp = await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ resetToken, newPassword: 'ResetViaSms99!' }),
    });
    assert.equal(rp.status, 200);
    const loginAfterSmsReset = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '+252615123456', password: 'ResetViaSms99!' }),
    });
    assert.equal(loginAfterSmsReset.status, 200);

    // Restore demo passenger password
    await api('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginAfterSmsReset.data.token}` },
      body: JSON.stringify({
        currentPassword: 'ResetViaSms99!',
        newPassword: 'Passenger2026!',
      }),
    });

    // Verify public config exposes registrationOtpRequired & smsOtpEnabled
    const livePubCfg = await api('/api/config');
    assert.equal(livePubCfg.data.registrationOtpRequired, true);
    assert.equal(livePubCfg.data.smsOtpEnabled, true);

    // Restore sandbox mode
    await api('/api/admin/sms/config', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ mode: 'sandbox' }),
    });
  });
});
