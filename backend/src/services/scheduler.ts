import { getDb, releaseExpiredSeatLocks } from '../db/database.js';
import { getSettingNumber, getSettingString } from './settings.js';
import { formatShortDate, sendSms } from './sms.js';

let timer: NodeJS.Timeout | null = null;

export async function runReminderSweep(): Promise<{ releasedLocks: number; remindersSent: number }> {
  const releasedLocks = releaseExpiredSeatLocks();
  const db = getDb();
  const checkinMin = getSettingNumber('checkin_minutes_before', 45);
  const nowMs = Date.now();
  const windowEnd = new Date(nowMs + 60 * 60_000).toISOString();
  const windowStart = new Date(nowMs).toISOString();

  const dueTickets = db
    .prepare(
      `SELECT tk.id, tk.pnr_code, tk.passenger_phone, tk.seat_number,
              tr.departure_at, r.origin_city, r.destination_city, r.pickup_point,
              v.plate_number, u.full_name AS driver_name, u.phone AS driver_phone
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       WHERE tk.status = 'CONFIRMED'
         AND tk.reminder_sent_at IS NULL
         AND tr.status IN ('scheduled', 'boarding', 'delayed')
         AND tr.departure_at BETWEEN ? AND ?`,
    )
    .all(windowStart, windowEnd) as Array<{
    id: string;
    pnr_code: string;
    passenger_phone: string;
    seat_number: number;
    departure_at: string;
    origin_city: string;
    destination_city: string;
    pickup_point: string;
    plate_number: string;
    driver_name: string;
    driver_phone: string;
  }>;

  let remindersSent = 0;
  for (const tk of dueTickets) {
    await sendSms({
      toPhone: tk.passenger_phone,
      template: 'DEPARTURE_REMINDER',
      relatedTicketId: tk.id,
      message: `${getSettingString('app_name', 'CAFAAS')} Xasuusin: Safarkaaga ${tk.origin_city} -> ${tk.destination_city} (${tk.pnr_code}, Kursi #${tk.seat_number}) wuxuu dhaqaaqayaa ${formatShortDate(tk.departure_at)}. Goobta: ${tk.pickup_point}. Gaariga: ${tk.plate_number}, Darawal: ${tk.driver_name} ${tk.driver_phone}. Fadlan is-diyaari ${checkinMin} daqiiqo ka hor!`,
    });
    db.prepare('UPDATE tickets SET reminder_sent_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      tk.id,
    );
    remindersSent++;
  }

  return { releasedLocks, remindersSent };
}

export function startScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    runReminderSweep().catch((err) => {
      console.error('[CAFAAS Scheduler]', err);
    });
  }, 60_000);
  timer.unref();
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
