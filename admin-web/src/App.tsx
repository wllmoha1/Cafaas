import React, { useEffect, useState, useCallback } from 'react';
import { ApiError, apiFetch, getToken, setToken } from './api';

type Tab =
  | 'overview'
  | 'settings'
  | 'drivers'
  | 'routes'
  | 'trips'
  | 'tickets'
  | 'users'
  | 'payments'
  | 'sms'
  | 'whatsapp'
  | 'email'
  | 'messages'
  | 'rebookings'
  | 'audit'
  | 'myaccount';

interface SettingRow {
  key: string;
  value: string;
  value_type: string;
  category: string;
  label_so: string;
  description_so: string | null;
}

const fmtMoney = (v: unknown) => `$${Number(v ?? 0).toFixed(2)}`;
const fmtDate = (iso: unknown) => {
  if (!iso) return '—';
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace('T', ' ').slice(0, 16);
};

function statusBadge(status: string) {
  const s = status.toUpperCase();
  if (['APPROVED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'SUCCEEDED', 'SENT', 'SCHEDULED', 'REPLIED'].includes(s)) {
    return <span className="badge badge-green">{status}</span>;
  }
  if (['PENDING', 'PENDING_PAYMENT', 'REBOOK_ELIGIBLE', 'BOARDING', 'DELAYED', 'OPEN'].includes(s)) {
    return <span className="badge badge-amber">{status}</span>;
  }
  if (['REJECTED', 'SUSPENDED', 'CANCELLED', 'FAILED', 'NO_SHOW'].includes(s)) {
    return <span className="badge badge-red">{status}</span>;
  }
  if (['TRANSFERRED', 'DEPARTED', 'REFUNDED'].includes(s)) {
    return <span className="badge badge-blue">{status}</span>;
  }
  return <span className="badge badge-gray">{status}</span>;
}

export default function App() {
  const [token, setTokenState] = useState<string | null>(getToken());
  const [tab, setTab] = useState<Tab>('overview');
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  // Login state
  const [loginPhone, setLoginPhone] = useState('+252610000001');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Data state
  const [overview, setOverview] = useState<Record<string, Record<string, unknown>> | null>(null);
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [settingDraft, setSettingDraft] = useState<Record<string, string>>({});
  const [drivers, setDrivers] = useState<Array<Record<string, unknown>>>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [trips, setTrips] = useState<Array<Record<string, unknown>>>([]);
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [smsLogs, setSmsLogs] = useState<Array<Record<string, unknown>>>([]);
  const [smsMeta, setSmsMeta] = useState<{
    mode: string;
    senderId: string;
    simSlot: number;
    delaySeconds: number;
    maxPerMinute: number;
    simGatewayConfigured: boolean;
    gatewayKeyPreview: string | null;
    textbeeConfigured: boolean;
    httpGatewayConfigured: boolean;
    deviceOnline: boolean;
    device: {
      deviceName: string;
      battery: number | null;
      charging: boolean;
      simInfo: string;
      simSlot: number;
      appVersion: string;
      lastSeenAt: string;
    } | null;
    stats: {
      pendingCount: number;
      sentCount: number;
      failedCount: number;
      sessionSent: number;
      sessionFailed: number;
    };
  }>({
    mode: 'sandbox',
    senderId: 'CAFAAS',
    simSlot: 0,
    delaySeconds: 3,
    maxPerMinute: 15,
    simGatewayConfigured: false,
    gatewayKeyPreview: null,
    textbeeConfigured: false,
    httpGatewayConfigured: false,
    deviceOnline: false,
    device: null,
    stats: { pendingCount: 0, sentCount: 0, failedCount: 0, sessionSent: 0, sessionFailed: 0 },
  });
  const [smsCfgForm, setSmsCfgForm] = useState({
    mode: 'sim_gateway',
    senderId: 'CAFAAS',
    simSlot: '0',
    delaySeconds: '3',
    maxPerMinute: '15',
    gatewayUrl: '',
    apiKey: '',
    hasApiKey: false,
    textbeeDeviceId: '',
    textbeeApiKey: '',
    hasTextbeeApiKey: false,
  });
  const [smsCfgSaving, setSmsCfgSaving] = useState(false);
  const [newGatewayKeyBanner, setNewGatewayKeyBanner] = useState<string | null>(null);
  const [smsTestPhone, setSmsTestPhone] = useState('+252619232487');
  const [smsTesting, setSmsTesting] = useState(false);
  const [whatsappOutbox, setWhatsappOutbox] = useState<Array<Record<string, unknown>>>([]);
  const [whatsappMeta, setWhatsappMeta] = useState<{
    mode: string;
    senderPhone: string;
    cloudApiConfigured: boolean;
    ultramsgConfigured: boolean;
    greenApiConfigured: boolean;
    evolutionConfigured: boolean;
    webhookConfigured: boolean;
  }>({
    mode: 'admin_queue',
    senderPhone: '+252619232487',
    cloudApiConfigured: false,
    ultramsgConfigured: false,
    greenApiConfigured: false,
    evolutionConfigured: false,
    webhookConfigured: false,
  });
  const [waTestPhone, setWaTestPhone] = useState('+252619232487');
  const [waTesting, setWaTesting] = useState(false);
  const [embeddedWa, setEmbeddedWa] = useState<{
    mode: string;
    state: string;
    connected: boolean;
    phone: string | null;
    qrDataUrl: string | null;
    hasSavedCreds: boolean;
    lastError: string | null;
    sentCount: number;
    failedCount: number;
    maxPerMinute: number;
    logs: Array<{ time: string; level: string; message: string }>;
  }>({
    mode: 'admin_queue',
    state: 'stopped',
    connected: false,
    phone: null,
    qrDataUrl: null,
    hasSavedCreds: false,
    lastError: null,
    sentCount: 0,
    failedCount: 0,
    maxPerMinute: 15,
    logs: [],
  });
  const [embeddedBusy, setEmbeddedBusy] = useState(false);
  const [emailOutbox, setEmailOutbox] = useState<Array<Record<string, unknown>>>([]);
  const [emailMeta, setEmailMeta] = useState<{
    mode: string;
    fromEmail: string;
    webhookConfigured?: boolean;
    resendConfigured: boolean;
    brevoConfigured: boolean;
    smtpConfigured: boolean;
  }>({
    mode: 'admin_queue',
    fromEmail: 'CAFAAS <noreply@cafaas.so>',
    webhookConfigured: false,
    resendConfigured: false,
    brevoConfigured: false,
    smtpConfigured: false,
  });
  const [emailTestAddress, setEmailTestAddress] = useState('');
  const [emailTesting, setEmailTesting] = useState(false);
  const [emailCfgSaving, setEmailCfgSaving] = useState(false);
  const [emailCfgForm, setEmailCfgForm] = useState({
    mode: 'smtp',
    fromEmail: '',
    smtpHost: 'smtp.gmail.com',
    smtpPort: '465',
    smtpUser: '',
    smtpPass: '',
    hasSmtpPass: false,
    webhookUrl: '',
    webhookSecret: '',
    hasWebhookSecret: false,
    brevoApiKey: '',
    hasBrevoApiKey: false,
    resendApiKey: '',
    hasResendApiKey: false,
  });
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [rebookLogs, setRebookLogs] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);

  // Forms / modals
  const [newRoute, setNewRoute] = useState({
    originCity: '',
    destinationCity: '',
    pickupPoint: '',
    dropoffPoint: '',
    distanceKm: '200',
    estDurationMin: '240',
    minPriceUsd: '5',
    maxPriceUsd: '50',
  });
  const [manualSms, setManualSms] = useState({ toPhone: '', message: '', simSlot: '0' });
  const [overrideModal, setOverrideModal] = useState<Record<string, unknown> | null>(null);
  const [overrideForm, setOverrideForm] = useState({ newTripId: '', newSeatNumber: '1', waivePenalty: true });
  const [tripEditModal, setTripEditModal] = useState<Record<string, unknown> | null>(null);
  const [tripEditForm, setTripEditForm] = useState({ priceUsd: '', status: 'scheduled', delayMinutes: '0', termsText: '' });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adminProfile, setAdminProfile] = useState<{ id: string; fullName: string; phone: string; email?: string | null } | null>(null);
  const [profileForm, setProfileForm] = useState({ fullName: '', email: '' });
  const [adminPwForm, setAdminPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });

  // User CRUD & Reset Password modals
  const [createUserModal, setCreateUserModal] = useState(false);
  const [createUserForm, setCreateUserForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    password: '',
    role: 'passenger',
    creditBalance: '0',
  });
  const [editUserModal, setEditUserModal] = useState<Record<string, unknown> | null>(null);
  const [editUserForm, setEditUserForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    role: 'passenger',
    creditBalance: '0',
    isActive: true,
  });
  const [resetPwUser, setResetPwUser] = useState<Record<string, unknown> | null>(null);
  const [resetPwForm, setResetPwForm] = useState({ newPassword: '', confirmPassword: '', notifySms: false });

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  const loadAll = useCallback(async () => {
    if (!token) return;
    setLoadError(null);
    try {
      const data = await apiFetch<{
        me: { id: string; fullName: string; phone: string; email?: string | null };
        overview: { metrics: Record<string, unknown>; activePolicy: Record<string, unknown> };
        settings: SettingRow[];
        drivers: Array<Record<string, unknown>>;
        routes: Array<Record<string, unknown>>;
        trips: Array<Record<string, unknown>>;
        tickets: Array<Record<string, unknown>>;
        users: Array<Record<string, unknown>>;
        payments: Array<Record<string, unknown>>;
        smsLogs: Array<Record<string, unknown>>;
        smsMeta?: typeof smsMeta;
        whatsappOutbox?: Array<Record<string, unknown>>;
        whatsappMeta?: {
          mode: string;
          senderPhone: string;
          cloudApiConfigured: boolean;
          ultramsgConfigured: boolean;
          greenApiConfigured: boolean;
          evolutionConfigured: boolean;
          webhookConfigured: boolean;
        };
        emailOutbox?: Array<Record<string, unknown>>;
        emailMeta?: {
          mode: string;
          fromEmail: string;
          webhookConfigured?: boolean;
          resendConfigured: boolean;
          brevoConfigured: boolean;
          smtpConfigured: boolean;
        };
        messages: Array<Record<string, unknown>>;
        rebookLogs: Array<Record<string, unknown>>;
        auditLogs: Array<Record<string, unknown>>;
      }>('/api/admin/bootstrap');
      setAdminProfile(data.me);
      setProfileForm({ fullName: data.me.fullName ?? '', email: data.me.email ?? '' });
      setOverview(data.overview);
      setSettings(data.settings ?? []);
      const draft: Record<string, string> = {};
      for (const s of data.settings ?? []) draft[s.key] = s.value;
      setSettingDraft(draft);
      setDrivers(data.drivers ?? []);
      setRoutes(data.routes ?? []);
      setTrips(data.trips ?? []);
      setTickets(data.tickets ?? []);
      setUsers(data.users ?? []);
      setPayments(data.payments ?? []);
      setSmsLogs(data.smsLogs ?? []);
      if (data.smsMeta) setSmsMeta(data.smsMeta);
      setWhatsappOutbox(data.whatsappOutbox ?? []);
      if (data.whatsappMeta) setWhatsappMeta(data.whatsappMeta);
      setEmailOutbox(data.emailOutbox ?? []);
      if (data.emailMeta) setEmailMeta(data.emailMeta);
      setMessages(data.messages ?? []);
      setRebookLogs(data.rebookLogs ?? []);
      setAuditLogs(data.auditLogs ?? []);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Khalad xiriirka ah';
      const status = err instanceof ApiError ? err.status : 0;
      const ml = m.toLowerCase();
      setLoadError(m);
      if (
        status === 401 ||
        status === 403 ||
        ml.includes('token') ||
        ml.includes('dhacay') ||
        ml.includes('lama helin') ||
        ml.includes('la xiray')
      ) {
        setToken(null);
        setTokenState(null);
        notify('Fadhigaagii wuu dhacay — fadlan mar kale soo gal.', true);
        return;
      }
      notify(m, true);
    }
  }, [token, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadEmbeddedWa = useCallback(async () => {
    if (!token) return;
    try {
      const st = await apiFetch<typeof embeddedWa>('/api/admin/whatsapp/embedded/status');
      setEmbeddedWa(st);
    } catch {
      // Ignore transient poll error
    }
  }, [token]);

  useEffect(() => {
    if (!token || tab !== 'whatsapp') return;
    loadEmbeddedWa();
    const id = window.setInterval(() => {
      loadEmbeddedWa();
    }, 2500);
    return () => window.clearInterval(id);
  }, [token, tab, loadEmbeddedWa]);

  const loadEmailConfig = useCallback(async () => {
    if (!token) return;
    try {
      const c = await apiFetch<{
        mode: string;
        fromEmail: string;
        smtpHost: string;
        smtpPort: number;
        smtpUser: string;
        hasSmtpPass: boolean;
        webhookUrl: string;
        hasWebhookSecret: boolean;
        hasBrevoApiKey: boolean;
        hasResendApiKey: boolean;
      }>('/api/admin/email/config');
      setEmailCfgForm((prev) => ({
        ...prev,
        mode: c.mode || 'admin_queue',
        fromEmail: c.fromEmail || '',
        smtpHost: c.smtpHost || 'smtp.gmail.com',
        smtpPort: String(c.smtpPort || 465),
        smtpUser: c.smtpUser || '',
        smtpPass: '',
        hasSmtpPass: Boolean(c.hasSmtpPass),
        webhookUrl: c.webhookUrl || '',
        webhookSecret: '',
        hasWebhookSecret: Boolean(c.hasWebhookSecret),
        brevoApiKey: '',
        hasBrevoApiKey: Boolean(c.hasBrevoApiKey),
        resendApiKey: '',
        hasResendApiKey: Boolean(c.hasResendApiKey),
      }));
    } catch {
      // Ignore transient error
    }
  }, [token]);

  useEffect(() => {
    if (!token || tab !== 'email') return;
    loadEmailConfig();
  }, [token, tab, loadEmailConfig]);

  const loadSmsConfig = useCallback(async () => {
    if (!token) return;
    try {
      const c = await apiFetch<typeof smsMeta & {
        gatewayUrl?: string;
        hasApiKey?: boolean;
        textbeeDeviceId?: string;
        hasTextbeeApiKey?: boolean;
      }>('/api/admin/sms/config');
      setSmsMeta({
        mode: c.mode,
        senderId: c.senderId,
        simSlot: c.simSlot,
        delaySeconds: c.delaySeconds,
        maxPerMinute: c.maxPerMinute,
        simGatewayConfigured: c.simGatewayConfigured,
        gatewayKeyPreview: c.gatewayKeyPreview,
        textbeeConfigured: c.textbeeConfigured,
        httpGatewayConfigured: c.httpGatewayConfigured,
        deviceOnline: c.deviceOnline,
        device: c.device,
        stats: c.stats,
      });
      setSmsCfgForm((prev) => ({
        ...prev,
        mode: c.mode || 'sandbox',
        senderId: c.senderId || 'CAFAAS',
        simSlot: String(c.simSlot ?? 0),
        delaySeconds: String(c.delaySeconds ?? 3),
        maxPerMinute: String(c.maxPerMinute ?? 15),
        gatewayUrl: c.gatewayUrl || '',
        apiKey: '',
        hasApiKey: Boolean(c.hasApiKey),
        textbeeDeviceId: c.textbeeDeviceId || '',
        textbeeApiKey: '',
        hasTextbeeApiKey: Boolean(c.hasTextbeeApiKey),
      }));
    } catch {
      // Ignore transient error
    }
  }, [token]);

  const refreshSmsLogs = useCallback(async () => {
    if (!token) return;
    try {
      const r = await apiFetch<typeof smsMeta & { logs: Array<Record<string, unknown>> }>('/api/admin/sms-logs');
      setSmsLogs(r.logs ?? []);
      setSmsMeta({
        mode: r.mode,
        senderId: r.senderId,
        simSlot: r.simSlot,
        delaySeconds: r.delaySeconds,
        maxPerMinute: r.maxPerMinute,
        simGatewayConfigured: r.simGatewayConfigured,
        gatewayKeyPreview: r.gatewayKeyPreview,
        textbeeConfigured: r.textbeeConfigured,
        httpGatewayConfigured: r.httpGatewayConfigured,
        deviceOnline: r.deviceOnline,
        device: r.device,
        stats: r.stats,
      });
    } catch {
      // Ignore transient poll error
    }
  }, [token]);

  useEffect(() => {
    if (!token || tab !== 'sms') return;
    loadSmsConfig();
    const id = window.setInterval(() => {
      refreshSmsLogs();
    }, 4000);
    return () => window.clearInterval(id);
  }, [token, tab, loadSmsConfig, refreshSmsLogs]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: { role: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone: loginPhone, password: loginPassword }),
      });
      if (res.user.role !== 'admin') {
        throw new Error('Akoonkan ma laha awoodda Maamulaha (Admin).');
      }
      setToken(res.token);
      setTokenState(res.token);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Soo galiddu way fashilantay', true);
    } finally {
      setLoginLoading(false);
    }
  }

  function logout() {
    setToken(null);
    setTokenState(null);
  }

  if (!token) {
    return (
      <div className="login-shell">
        <form className="login-card" onSubmit={handleLogin}>
          <img className="login-logo" src="/brand/cafaas_logo_horizontal.jpg" alt="CAFAAS" />
          <p className="login-sub">Xarunta Maamulka Guud ee Nidaamka CAFAAS</p>
          <div className="field">
            <label>Lambarka Taleefanka (Admin)</label>
            <input
              value={loginPhone}
              onChange={(e) => setLoginPhone(e.target.value)}
              placeholder="+252610000001"
              required
            />
          </div>
          <div className="field">
            <label>Furaha Sirta ah (Password)</label>
            <input
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Geli furaha sirta ah"
              required
            />
          </div>
          <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 12 }} disabled={loginLoading}>
            {loginLoading ? 'Waa la hubinayaa...' : 'Soo Gal Maamulka'}
          </button>
          <p style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 14 }}>
            Akoonka tijaabada: <code>+252610000001</code>
          </p>
        </form>
        {createUserModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitCreateUser}>
            <h3>Abuur Isticmaale Cusub</h3>
            <div className="field"><label>Magaca oo Buuxa</label><input required value={createUserForm.fullName} onChange={(e) => setCreateUserForm({ ...createUserForm, fullName: e.target.value })} /></div>
            <div className="field"><label>Taleefanka (+252...)</label><input required value={createUserForm.phone} onChange={(e) => setCreateUserForm({ ...createUserForm, phone: e.target.value })} /></div>
            <div className="field"><label>Email (Ikhtiyaari)</label><input type="email" value={createUserForm.email} onChange={(e) => setCreateUserForm({ ...createUserForm, email: e.target.value })} /></div>
            <div className="field"><label>Doorka (Role)</label>
              <select value={createUserForm.role} onChange={(e) => setCreateUserForm({ ...createUserForm, role: e.target.value })}>
                <option value="passenger">passenger (Rakaab)</option>
                <option value="driver">driver (Darawal)</option>
                <option value="admin">admin (Maamule)</option>
              </select>
            </div>
            <div className="field"><label>Credit Wallet ($)</label><input type="number" step="any" value={createUserForm.creditBalance} onChange={(e) => setCreateUserForm({ ...createUserForm, creditBalance: e.target.value })} /></div>
            <div className="field"><label>Furaha Sirta ah (min 6 xaraf)</label><input type="password" required minLength={6} value={createUserForm.password} onChange={(e) => setCreateUserForm({ ...createUserForm, password: e.target.value })} /></div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setCreateUserModal(false)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Abuur Isticmaalaha</button>
            </div>
          </form>
        </div>
      )}

      {editUserModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitEditUser}>
            <h3>Wax ka beddel: {String(editUserModal.full_name)}</h3>
            <div className="field"><label>Magaca</label><input required value={editUserForm.fullName} onChange={(e) => setEditUserForm({ ...editUserForm, fullName: e.target.value })} /></div>
            <div className="field"><label>Taleefanka</label><input required value={editUserForm.phone} onChange={(e) => setEditUserForm({ ...editUserForm, phone: e.target.value })} /></div>
            <div className="field"><label>Email</label><input type="email" value={editUserForm.email} onChange={(e) => setEditUserForm({ ...editUserForm, email: e.target.value })} /></div>
            <div className="field"><label>Doorka</label>
              <select value={editUserForm.role} onChange={(e) => setEditUserForm({ ...editUserForm, role: e.target.value })}>
                <option value="passenger">passenger</option>
                <option value="driver">driver</option>
                <option value="admin">admin</option>
              </select>
            </div>
            <div className="field"><label>Credit Wallet ($)</label><input type="number" step="any" value={editUserForm.creditBalance} onChange={(e) => setEditUserForm({ ...editUserForm, creditBalance: e.target.value })} /></div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={editUserForm.isActive} onChange={(e) => setEditUserForm({ ...editUserForm, isActive: e.target.checked })} />
                Akoonku wuu furan yahay (Active)
              </label>
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setEditUserModal(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Kaydi</button>
            </div>
          </form>
        </div>
      )}

      {resetPwUser && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitResetUserPassword}>
            <h3>Beddel Password: {String(resetPwUser.full_name)}</h3>
            <p style={{ fontSize: 13, color: '#64748b', marginTop: 0 }}>{String(resetPwUser.phone)} ({String(resetPwUser.role)})</p>
            <div className="field"><label>Furaha Sirta ah ee Cusub (min 6 xaraf)</label><input type="password" required minLength={6} value={resetPwForm.newPassword} onChange={(e) => setResetPwForm({ ...resetPwForm, newPassword: e.target.value })} /></div>
            <div className="field"><label>Xaqiiji Furaha Cusub</label><input type="password" required minLength={6} value={resetPwForm.confirmPassword} onChange={(e) => setResetPwForm({ ...resetPwForm, confirmPassword: e.target.value })} /></div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={resetPwForm.notifySms} onChange={(e) => setResetPwForm({ ...resetPwForm, notifySms: e.target.checked })} />
                U dir SMS ogeysiis ah isticmaalaha
              </label>
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setResetPwUser(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Beddel Password-ka</button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div>}
      </div>
    );
  }

  const metrics = overview?.metrics ?? {};
  const policy = overview?.activePolicy ?? {};

  const navItems: Array<{ id: Tab; label: string; badge?: number }> = [
    { id: 'overview', label: 'Guudmarka' },
    { id: 'settings', label: 'Settings (Xeerarka)' },
    { id: 'drivers', label: 'Darawalada', badge: Number(metrics.pendingDrivers ?? 0) || undefined },
    { id: 'routes', label: 'Waddooyinka' },
    { id: 'trips', label: 'Safarada' },
    { id: 'tickets', label: 'Tikidyada & Badalaadda', badge: Number(metrics.rebookEligibleTickets ?? 0) || undefined },
    { id: 'users', label: 'Isticmaalayaasha' },
    { id: 'payments', label: 'Lacag-bixinta' },
    { id: 'whatsapp', label: 'WhatsApp OTP', badge: Number(metrics.pendingWhatsappOtp ?? 0) || undefined },
    { id: 'email', label: 'Email OTP', badge: Number(metrics.pendingEmailOtp ?? 0) || undefined },
    { id: 'sms', label: 'SMS Outbox', badge: Number(metrics.pendingSms ?? 0) || undefined },
    { id: 'messages', label: 'Fariimaha Darawalada', badge: Number(metrics.openContactMessages ?? 0) || undefined },
    { id: 'rebookings', label: 'Taariikhda Badalaadda' },
    { id: 'audit', label: 'Audit Logs' },
    { id: 'myaccount', label: 'Akoonkayga (Admin)' },
  ];

  async function saveAllSettings() {
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: settingDraft }),
      });
      notify('Dhammaan xeerarka CAFAAS si guul ah ayaa loo cusbooneysiiyay!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad baa dhacay', true);
    }
  }

  async function updateDriverStatus(id: string, status: string) {
    const adminNotes = window.prompt('Faallo/fariin darawalka loo dirayo (ikhtiyaari):', '') ?? undefined;
    try {
      await apiFetch(`/api/admin/drivers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, adminNotes }),
      });
      notify(`Darawalka xaaladdiisa waa loo beddelay: ${status}`);
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function addRoute(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/routes', {
        method: 'POST',
        body: JSON.stringify({
          ...newRoute,
          distanceKm: Number(newRoute.distanceKm),
          estDurationMin: Number(newRoute.estDurationMin),
          minPriceUsd: Number(newRoute.minPriceUsd),
          maxPriceUsd: Number(newRoute.maxPriceUsd),
        }),
      });
      setNewRoute({ originCity: '', destinationCity: '', pickupPoint: '', dropoffPoint: '', distanceKm: '200', estDurationMin: '240', minPriceUsd: '5', maxPriceUsd: '50' });
      notify('Waddo cusub waa la daray!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function sendAdminSms(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message?: string }>('/api/admin/sms/send', {
        method: 'POST',
        body: JSON.stringify({
          toPhone: manualSms.toPhone,
          message: manualSms.message,
          simSlot: Number(manualSms.simSlot) || 0,
        }),
      });
      setManualSms((prev) => ({ ...prev, toPhone: '', message: '' }));
      notify(res.message || 'SMS-ka waa la diray!');
      refreshSmsLogs();
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function doOverrideRebook(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideModal) return;
    try {
      await apiFetch(`/api/admin/tickets/${overrideModal.id}/override-rebook`, {
        method: 'POST',
        body: JSON.stringify({
          newTripId: overrideForm.newTripId,
          newSeatNumber: Number(overrideForm.newSeatNumber),
          waivePenalty: overrideForm.waivePenalty,
        }),
      });
      setOverrideModal(null);
      notify('Tikidka si guul ah ayaa loogu wareejiyay gaariga cusub!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function saveTripEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!tripEditModal) return;
    try {
      await apiFetch(`/api/admin/trips/${tripEditModal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          priceUsd: Number(tripEditForm.priceUsd),
          status: tripEditForm.status,
          delayMinutes: Number(tripEditForm.delayMinutes),
          termsText: tripEditForm.termsText,
        }),
      });
      setTripEditModal(null);
      notify('Safarka waa la cusbooneysiiyay!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  const groupedSettings = settings.reduce<Record<string, SettingRow[]>>((acc, s) => {
    (acc[s.category] ??= []).push(s);
    return acc;
  }, {});

  const categoryLabels: Record<string, string> = {
    apps: 'Apps-ka Android & Link-yada Soo Dejinta (APK)',
    rebooking: 'Xeerarka Badalaadda & Ganaaxa (default 20%)',
    booking: 'Iibsiga Tikidka, Komishanka & Xamuulka',
    payments: 'Nidaamka Lacag-bixinta Otomaatigga ah',
    sms: 'Nidaamka SMS-ka',
    whatsapp: 'WhatsApp OTP (+252619232487)',
    email: 'Email OTP (Desktop SMTP / Resend / Brevo)',
    terms: 'Shuruudaha Tikidka',
    brand: 'Xogta CAFAAS & Xiriirka',
    custom: 'Xeerar Gaar ah',
  };

  async function submitCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          ...createUserForm,
          creditBalance: Number(createUserForm.creditBalance || 0),
        }),
      });
      setCreateUserModal(false);
      setCreateUserForm({ fullName: '', phone: '', email: '', password: '', role: 'passenger', creditBalance: '0' });
      notify('Isticmaale cusub si guul ah ayaa loo abuuray!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function submitEditUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editUserModal) return;
    try {
      await apiFetch(`/api/admin/users/${editUserModal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...editUserForm,
          creditBalance: Number(editUserForm.creditBalance || 0),
        }),
      });
      setEditUserModal(null);
      notify('Xogta isticmaalaha waa la cusbooneysiiyay!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function submitResetUserPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetPwUser) return;
    if (resetPwForm.newPassword.length < 6) {
      notify('Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.', true);
      return;
    }
    if (resetPwForm.newPassword !== resetPwForm.confirmPassword) {
      notify('Labada furaha isma laha.', true);
      return;
    }
    try {
      await apiFetch(`/api/admin/users/${resetPwUser.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({
          newPassword: resetPwForm.newPassword,
          notifySms: resetPwForm.notifySms,
        }),
      });
      setResetPwUser(null);
      setResetPwForm({ newPassword: '', confirmPassword: '', notifySms: false });
      notify('Furaha sirta ah ee isticmaalaha si guul ah ayaa loo beddelay!');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function saveAdminProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      const updated = await apiFetch<{ id: string; fullName: string; phone: string; email?: string | null }>('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify(profileForm),
      });
      setAdminProfile(updated);
      notify('Xogta akoonkaaga admin-ka waa la kaydiyay!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  async function changeAdminOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    if (adminPwForm.newPassword.length < 6) {
      notify('Furaha cusub waa inuu ugu yaraan 6 xaraf noqdaa.', true);
      return;
    }
    if (adminPwForm.newPassword !== adminPwForm.confirmPassword) {
      notify('Labada furaha cusub isma laha.', true);
      return;
    }
    try {
      const r = await apiFetch<{ message?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: adminPwForm.currentPassword,
          newPassword: adminPwForm.newPassword,
        }),
      });
      setAdminPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      notify(r.message ?? 'Furahaaga sirta ah waa la beddelay!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Khalad', true);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img src="/brand/cafaas_icon.jpg" alt="CAFAAS" />
          <div>
            <h1>CAFAAS</h1>
            <span>Admin Control Center</span>
          </div>
        </div>

        {navItems.map((item) => (
          <button
            key={item.id}
            className={`nav-btn ${tab === item.id ? 'active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            <span>{item.label}</span>
            {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
          </button>
        ))}

        <div className="sidebar-footer">
          <a className="nav-btn" href="/" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
            ⬇ Bogga Soo Dejinta (APKs)
          </a>
          <button className="nav-btn" onClick={loadAll}>
            ↻ Cusbooneysii Xogta
          </button>
          <button className="nav-btn" onClick={logout}>
            Ka bax (Logout)
          </button>
        </div>
      </aside>

      <main className="main-area">
        <div className="topbar">
          <div>
            <h2>{navItems.find((n) => n.id === tab)?.label}</h2>
            <p>Awoodda buuxda ee maamulka CAFAAS — beddel qiimaha, ganaaxa, darawalada, iyo xeerarka oo dhan.</p>
          </div>
          <div className="actions-row">
            <button
              className="btn btn-outline"
              onClick={async () => {
                const r = await apiFetch<{ remindersSent: number; releasedLocks: number }>('/api/admin/sms/run-reminders', { method: 'POST' });
                notify(`Xasuusin la diray: ${r.remindersSent} | Kuraas la furay: ${r.releasedLocks}`);
                loadAll();
              }}
            >
              Dir Xasuusinta Safarada
            </button>
            <button className="btn btn-primary" onClick={loadAll}>
              Cusbooneysii
            </button>
          </div>
        </div>

        {loadError && (
          <div style={{ background: '#fee2e2', border: '1px solid #fecaca', color: '#991b1b', padding: '12px 16px', borderRadius: 12, marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span><strong>Khalad Xogta ah:</strong> {loadError}</span>
            <button className="btn btn-danger btn-sm" onClick={loadAll}>Isku day mar kale</button>
          </div>
        )}

        {tab === 'overview' && (
          <>
            <div className="policy-banner">
              <div className="policy-pill">
                Ganaaxa Daahitaanka
                <strong>{String(policy.noShowPenaltyPercent ?? 20)}%</strong>
              </div>
              <div className="policy-pill">
                Badalaadda Hore (Add-on)
                <strong>
                  {policy.addonEnabled
                    ? policy.addonFeeType === 'percent'
                      ? `${policy.addonFeeValue}%`
                      : fmtMoney(policy.addonFeeValue)
                    : 'Xiran'}
                </strong>
              </div>
              <div className="policy-pill">
                Komishanka CAFAAS
                <strong>{String(policy.commissionPercent ?? 10)}%</strong>
              </div>
              <div className="policy-pill">
                Lacag-bixinta / SMS
                <strong>
                  {String(policy.paymentMode ?? 'sandbox').toUpperCase()} / {String(policy.smsMode ?? 'sandbox').toUpperCase()}
                </strong>
              </div>
              <button className="btn btn-accent" onClick={() => setTab('settings')}>
                Beddel Xeerarka
              </button>
            </div>

            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Dakhliga Guud</div>
                <div className="kpi-value">{fmtMoney(metrics.totalRevenueUsd)}</div>
                <div className="kpi-sub">Lacag-bixinno guuleystay</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Dakhliga Badalaadda Hore</div>
                <div className="kpi-value">{fmtMoney(metrics.addonRevenueUsd)}</div>
                <div className="kpi-sub">Tikidyada caymiska leh</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Ganaaxa la Ururiyay</div>
                <div className="kpi-value">{fmtMoney(metrics.penaltyCollectedUsd)}</div>
                <div className="kpi-sub">Gaari ka tagid bilaa add-on</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Tikidyada la Xaqiijiyay</div>
                <div className="kpi-value">{String(metrics.confirmedTickets ?? 0)}</div>
                <div className="kpi-sub">Beddel u baahan: {String(metrics.rebookEligibleTickets ?? 0)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Darawalada Sugaya Ansixin</div>
                <div className="kpi-value">{String(metrics.pendingDrivers ?? 0)}</div>
                <div className="kpi-sub">La ansixiyay: {String(metrics.approvedDrivers ?? 0)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Safarada Shaqeynaya</div>
                <div className="kpi-value">{String(metrics.activeTrips ?? 0)}</div>
                <div className="kpi-sub">Waddooyinka firfircoon: {routes.length}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">SMS-yada la Diray</div>
                <div className="kpi-value">{String(metrics.totalSmsSent ?? 0)}</div>
                <div className="kpi-sub">Fariimo furan: {String(metrics.openContactMessages ?? 0)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Isticmaalayaasha</div>
                <div className="kpi-value">{String(metrics.totalUsers ?? 0)}</div>
                <div className="kpi-sub">Shacab: {String(metrics.totalPassengers ?? 0)}</div>
              </div>
            </div>
          </>
        )}

        {tab === 'settings' && (
          <div className="panel">
            <div className="panel-head">
              <h3>Dhammaan Xeerarka & Qiimayaasha Nidaamka CAFAAS ({settings.length})</h3>
              <button className="btn btn-primary" onClick={saveAllSettings}>
                Kaydi Isbeddelada oo Dhan
              </button>
            </div>
            {settings.length === 0 && (
              <div style={{ padding: 24, background: '#fef3c7', borderRadius: 14, color: '#78350f', marginBottom: 18 }}>
                <strong>Xeerar lama helin wali.</strong> Hubi in database-ka si sax ah loo import-gareeyay ama taabo badhanka hoose si aad mar kale u soo dejiso.
                <div style={{ marginTop: 12 }}>
                  <button className="btn btn-primary btn-sm" onClick={loadAll}>Dib u Soo Deji Xeerarka</button>
                </div>
              </div>
            )}
            {Object.entries(groupedSettings).map(([cat, rows]) => (
              <div key={cat} style={{ marginBottom: 24 }}>
                <h4 style={{ margin: '0 0 12px', color: '#064e3b', borderBottom: '1px solid #e2e8f0', paddingBottom: 6 }}>
                  {categoryLabels[cat] ?? cat}
                </h4>
                <div className="settings-grid">
                  {rows.map((s) => (
                    <div className="field" key={s.key}>
                      <label>
                        {s.label_so} <code style={{ fontSize: 11, color: '#64748b' }}>({s.key})</code>
                      </label>
                      {s.key === 'default_ticket_terms' || s.key === 'driver_onboarding_message' ? (
                        <textarea
                          rows={5}
                          value={settingDraft[s.key] ?? ''}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        />
                      ) : s.key === 'whatsapp_mode' ? (
                        <select
                          value={settingDraft[s.key] ?? 'admin_queue'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="embedded_qr">embedded_qr (24/7 Server QR — PC wuu dami karaa!)</option>
                          <option value="admin_queue">admin_queue (Desktop Sender PC / 1-tap)</option>
                          <option value="ultramsg">ultramsg (QR-linked zero-tap auto)</option>
                          <option value="greenapi">greenapi (QR-linked zero-tap auto)</option>
                          <option value="evolution">evolution (Self-hosted QR zero-tap auto)</option>
                          <option value="cloud_api">cloud_api (Meta WhatsApp Cloud API)</option>
                          <option value="webhook">webhook (Custom HTTP Gateway)</option>
                        </select>
                      ) : s.key === 'email_mode' ? (
                        <select
                          value={settingDraft[s.key] ?? 'admin_queue'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="webhook">webhook (Gmail Apps Script — 0 akoon cusub, 24/7!)</option>
                          <option value="admin_queue">admin_queue (Desktop Sender Gmail/SMTP local)</option>
                          <option value="brevo">brevo (Brevo API — 300/maalin bilaash)</option>
                          <option value="resend">resend (Resend API — 3,000/bil bilaash)</option>
                          <option value="smtp">smtp (Server SMTP toos ah — Pro / VPS)</option>
                        </select>
                      ) : s.key === 'payment_flow_mode' ? (
                        <select
                          value={settingDraft[s.key] ?? 'ussd_direct'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="ussd_direct">ussd_direct (Shaashadda PIN toos)</option>
                          <option value="waafipay_push">waafipay_push (PIN push mobil kasta / niic)</option>
                          <option value="sandbox">sandbox (Xaqiijin degdeg tijaabo)</option>
                        </select>
                      ) : s.key === 'sms_mode' ? (
                        <select
                          value={settingDraft[s.key] ?? 'sandbox'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="sim_gateway">sim_gateway (SIM Card-kaaga — CAFAAS SMS APK, $0/bil!)</option>
                          <option value="textbee">textbee (TextBee Cloud Android SIM API)</option>
                          <option value="live">live (HTTP SMS Gateway)</option>
                          <option value="sandbox">sandbox (Tijaabo — kaydi kaliya)</option>
                        </select>
                      ) : s.key === 'payment_mode' ? (
                        <select
                          value={settingDraft[s.key] ?? 'sandbox'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="sandbox">sandbox (Tijaabo)</option>
                          <option value="live">live (Dhab ah)</option>
                        </select>
                      ) : s.key === 'rebooking_addon_fee_type' ? (
                        <select
                          value={settingDraft[s.key] ?? 'fixed'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="fixed">fixed ($ go'an)</option>
                          <option value="percent">percent (% boqolley)</option>
                        </select>
                      ) : s.value_type === 'boolean' ? (
                        <select
                          value={settingDraft[s.key] ?? 'true'}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        >
                          <option value="true">Haa (Furan)</option>
                          <option value="false">Maya (Xiran)</option>
                        </select>
                      ) : (
                        <input
                          type={s.value_type === 'number' ? 'number' : 'text'}
                          step="any"
                          value={settingDraft[s.key] ?? ''}
                          onChange={(e) => setSettingDraft({ ...settingDraft, [s.key]: e.target.value })}
                        />
                      )}
                      {s.description_so && <small>{s.description_so}</small>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <button className="btn btn-primary" onClick={saveAllSettings}>
              Kaydi Isbeddelada oo Dhan
            </button>
          </div>
        )}

        {tab === 'drivers' && (
          <div className="panel">
            <div className="panel-head">
              <h3>Darawalada & Codsiyada Ku-biirista ({drivers.length})</h3>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Darawalka</th>
                    <th>Magaalo / Laysin</th>
                    <th>Gaadiid / Safarro</th>
                    <th>Qiimeyn / Dakhli</th>
                    <th>Xaaladda</th>
                    <th>Ficil</th>
                  </tr>
                </thead>
                <tbody>
                  {drivers.map((d) => (
                    <tr key={String(d.id)}>
                      <td>
                        <strong>{String(d.full_name)}</strong>
                        <div style={{ fontSize: 12, color: '#64748b' }}>{String(d.phone)}</div>
                        {d.contact_message ? <div style={{ fontSize: 12, marginTop: 4 }}>{String(d.contact_message)}</div> : null}
                      </td>
                      <td>
                        {String(d.city ?? '—')}
                        <div style={{ fontSize: 12, color: '#64748b' }}>ID: {String(d.national_id ?? '—')} | DL: {String(d.license_no ?? '—')}</div>
                      </td>
                      <td>
                        {String(d.vehicle_count ?? 0)} gaari / {String(d.trip_count ?? 0)} safar
                      </td>
                      <td>
                        ★ {Number(d.rating_avg ?? 5).toFixed(1)} | {fmtMoney(d.earnings_balance)}
                      </td>
                      <td>{statusBadge(String(d.status))}</td>
                      <td>
                        <div className="actions-row">
                          <button className="btn btn-primary btn-sm" onClick={() => updateDriverStatus(String(d.id), 'approved')}>
                            Ansixi
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => updateDriverStatus(String(d.id), 'rejected')}>
                            Diid
                          </button>
                          <button className="btn btn-outline btn-sm" onClick={() => updateDriverStatus(String(d.id), 'suspended')}>
                            Haki
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'routes' && (
          <>
            <form className="panel" onSubmit={addRoute}>
              <div className="panel-head">
                <h3>Ku Dar Waddo Cusub</h3>
              </div>
              <div className="form-row">
                <div className="field"><label>Magaalada Laga Baxayo</label><input required value={newRoute.originCity} onChange={(e) => setNewRoute({ ...newRoute, originCity: e.target.value })} placeholder="Muqdisho" /></div>
                <div className="field"><label>Magaalada Loo Socdo</label><input required value={newRoute.destinationCity} onChange={(e) => setNewRoute({ ...newRoute, destinationCity: e.target.value })} placeholder="Kismaayo" /></div>
                <div className="field"><label>Boosteejada Bixitaanka</label><input required value={newRoute.pickupPoint} onChange={(e) => setNewRoute({ ...newRoute, pickupPoint: e.target.value })} placeholder="KM4 / Ex-Control" /></div>
                <div className="field"><label>Boosteejada Gaarista</label><input required value={newRoute.dropoffPoint} onChange={(e) => setNewRoute({ ...newRoute, dropoffPoint: e.target.value })} placeholder="Boosteejada Dhexe" /></div>
              </div>
              <div className="form-row">
                <div className="field"><label>Masaafada (KM)</label><input type="number" value={newRoute.distanceKm} onChange={(e) => setNewRoute({ ...newRoute, distanceKm: e.target.value })} /></div>
                <div className="field"><label>Waqtiga (Daqiiqado)</label><input type="number" value={newRoute.estDurationMin} onChange={(e) => setNewRoute({ ...newRoute, estDurationMin: e.target.value })} /></div>
                <div className="field"><label>Qiimaha Ugu Yar ($)</label><input type="number" step="any" value={newRoute.minPriceUsd} onChange={(e) => setNewRoute({ ...newRoute, minPriceUsd: e.target.value })} /></div>
                <div className="field"><label>Qiimaha Ugu Badan ($)</label><input type="number" step="any" value={newRoute.maxPriceUsd} onChange={(e) => setNewRoute({ ...newRoute, maxPriceUsd: e.target.value })} /></div>
              </div>
              <button className="btn btn-primary" type="submit">Ku Dar Waddada</button>
            </form>

            <div className="panel">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Waddada</th><th>Goobaha</th><th>Qiimaha Xadka</th><th>Xaalad</th><th>Ficil</th></tr>
                  </thead>
                  <tbody>
                    {routes.map((r) => (
                      <tr key={String(r.id)}>
                        <td><strong>{String(r.origin_city)} → {String(r.destination_city)}</strong></td>
                        <td>{String(r.pickup_point)} → {String(r.dropoff_point)}</td>
                        <td>{fmtMoney(r.min_price_usd)} – {fmtMoney(r.max_price_usd)}</td>
                        <td>{r.is_active ? statusBadge('APPROVED') : statusBadge('SUSPENDED')}</td>
                        <td>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={async () => {
                              await apiFetch(`/api/admin/routes/${r.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: !r.is_active }),
                              });
                              notify('Waddada waa la beddelay');
                              loadAll();
                            }}
                          >
                            {r.is_active ? 'Xir' : 'Fur'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === 'trips' && (
          <div className="panel">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Safar</th><th>Darawal / Gaari</th><th>Bixitaan</th><th>Qiime</th><th>Kuraas</th><th>Xaalad</th><th>Ficil</th></tr>
                </thead>
                <tbody>
                  {trips.map((tr) => (
                    <tr key={String(tr.id)}>
                      <td><strong>{String(tr.origin_city)} → {String(tr.destination_city)}</strong></td>
                      <td>{String(tr.driver_name)}<div style={{ fontSize: 12, color: '#64748b' }}>{String(tr.make_model)} ({String(tr.plate_number)})</div></td>
                      <td>{fmtDate(tr.departure_at)}</td>
                      <td>{fmtMoney(tr.price_usd)}</td>
                      <td>{String(tr.booked_seats)} / {String(tr.total_seats)}</td>
                      <td>{statusBadge(String(tr.status))}</td>
                      <td>
                        <div className="actions-row">
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setTripEditModal(tr);
                              setTripEditForm({
                                priceUsd: String(tr.price_usd),
                                status: String(tr.status),
                                delayMinutes: String(tr.delay_minutes ?? 0),
                                termsText: String(tr.terms_text ?? ''),
                              });
                            }}
                          >
                            Wax ka beddel
                          </button>
                          <button
                            className="btn btn-accent btn-sm"
                            onClick={async () => {
                              const r = await apiFetch<{ missedCount: number }>(`/api/trips/${tr.id}/close-boarding`, { method: 'POST' });
                              notify(`Bixitaanka waa la xiray. Rakaab maqan: ${r.missedCount}`);
                              loadAll();
                            }}
                          >
                            Xir Brixitaanka
                          </button>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={async () => {
                              if (!window.confirm('Ma hubtaa inaad baajiso safarkan (Khalad Darawal — 0% ganaax)?')) return;
                              await apiFetch(`/api/trips/${tr.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Admin cancelled' }) });
                              notify('Safarka waa la baajiyay (0% ganaax).');
                              loadAll();
                            }}
                          >
                            Baaji
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'tickets' && (
          <div className="panel">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>PNR</th><th>Rakaab</th><th>Safar / Kursi</th><th>Badalaad Hore</th><th>Qiime / Ganaax</th><th>Xaalad</th><th>Ficil</th></tr>
                </thead>
                <tbody>
                  {tickets.map((tk) => (
                    <tr key={String(tk.id)}>
                      <td><strong>{String(tk.pnr_code)}</strong></td>
                      <td>{String(tk.passenger_name)}<div style={{ fontSize: 12, color: '#64748b' }}>{String(tk.passenger_phone)}</div></td>
                      <td>{String(tk.origin_city)} → {String(tk.destination_city)}<div style={{ fontSize: 12, color: '#64748b' }}>Kursi #{String(tk.seat_number)} • {String(tk.plate_number)}</div></td>
                      <td>{tk.rebooking_addon_selected ? <span className="badge badge-green">HAA (0%)</span> : <span className="badge badge-gray">MAYA</span>}</td>
                      <td>{fmtMoney(tk.total_price_usd)}<div style={{ fontSize: 12, color: '#991b1b' }}>Ganaax: {fmtMoney(tk.penalty_applied_usd)}</div></td>
                      <td>{statusBadge(String(tk.status))}</td>
                      <td>
                        <div className="actions-row">
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={async () => {
                              await apiFetch(`/api/admin/tickets/${tk.id}/mark-no-show`, { method: 'POST' });
                              notify('Waxaa loo calaamadeeyay gaari ka tagid + SMS waa la diray.');
                              loadAll();
                            }}
                          >
                            No-Show
                          </button>
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setOverrideModal(tk);
                              setOverrideForm({ newTripId: String(trips[0]?.id ?? ''), newSeatNumber: '1', waivePenalty: true });
                            }}
                          >
                            Beddel Gaari
                          </button>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={async () => {
                              if (!window.confirm('Lacagta ma loogu celiyaa jeebka rakaabka?')) return;
                              await apiFetch(`/api/admin/tickets/${tk.id}/refund`, { method: 'POST' });
                              notify('Lacagta waa loo celiyay jeebka rakaabka.');
                              loadAll();
                            }}
                          >
                            Refund
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="panel">
            <div className="panel-head">
              <h3>Maamulka Isticmaalayaasha ({users.length})</h3>
              <button className="btn btn-primary" onClick={() => setCreateUserModal(true)}>
                + Abuur Isticmaale Cusub
              </button>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Magaca / Email</th><th>Taleefan</th><th>Doorka</th><th>Credit Wallet</th><th>Xaalad</th><th>Ficil</th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={String(u.id)}>
                      <td>
                        <strong>{String(u.full_name)}</strong>
                        {u.email ? <div style={{ fontSize: 12, color: '#64748b' }}>{String(u.email)}</div> : null}
                      </td>
                      <td>{String(u.phone)}</td>
                      <td><span className="badge badge-blue">{String(u.role)}</span></td>
                      <td>{fmtMoney(u.credit_balance)}</td>
                      <td>{u.is_active ? statusBadge('APPROVED') : statusBadge('SUSPENDED')}</td>
                      <td>
                        <div className="actions-row">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setResetPwUser(u);
                              setResetPwForm({ newPassword: '', confirmPassword: '', notifySms: false });
                            }}
                          >
                            Beddel Password
                          </button>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setEditUserModal(u);
                              setEditUserForm({
                                fullName: String(u.full_name ?? ''),
                                phone: String(u.phone ?? ''),
                                email: String(u.email ?? ''),
                                role: String(u.role ?? 'passenger'),
                                creditBalance: String(u.credit_balance ?? 0),
                                isActive: Boolean(u.is_active),
                              });
                            }}
                          >
                            Wax ka beddel
                          </button>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={async () => {
                              await apiFetch(`/api/admin/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: !u.is_active }),
                              });
                              notify('Xaaladda isticmaalaha waa la beddelay');
                              loadAll();
                            }}
                          >
                            {u.is_active ? 'Xir' : 'Fur'}
                          </button>
                          {adminProfile?.id !== String(u.id) && (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={async () => {
                                if (!window.confirm(`Ma hubtaa inaad tirtirto ${String(u.full_name)}?`)) return;
                                try {
                                  const res = await apiFetch<{ message?: string }>(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                                  notify(res.message ?? 'Isticmaalaha waa la tirtiray.');
                                  loadAll();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Khalad', true);
                                }
                              }}
                            >
                              Tirtir
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'payments' && (
          <div className="panel">
            <div className="panel-head">
              <h3>Lacag-bixinta Otomaatigga ah & USSD PIN Logs</h3>
              <button className="btn btn-outline btn-sm" onClick={() => setTab('settings')}>
                Beddel Lambarka / Koodka USSD
              </button>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Ref</th><th>PNR</th><th>Rakaab</th><th>Adeegga / USSD</th><th>Lambarka</th><th>Lacagta</th><th>Xaalad</th><th>Ficil</th></tr></thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={String(p.id)}>
                      <td><code>{String(p.external_ref)}</code><div style={{ fontSize: 11, color: '#64748b' }}>{fmtDate(p.created_at)}</div></td>
                      <td><strong>{String(p.pnr_code)}</strong></td>
                      <td>{String(p.passenger_name)}</td>
                      <td>
                        <span className="badge badge-blue">{String(p.provider)}</span>
                        {p.ussd_code ? <div style={{ fontSize: 11.5, marginTop: 4 }}><code>{String(p.ussd_code)}</code></div> : null}
                      </td>
                      <td>{String(p.phone_number)}</td>
                      <td><strong>{fmtMoney(p.amount_usd)}</strong></td>
                      <td>{statusBadge(String(p.status))}</td>
                      <td>
                        {String(p.status) === 'PENDING' ? (
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={async () => {
                              await apiFetch(`/api/admin/payments/${p.id}/approve`, { method: 'POST' });
                              notify('Lacagta waa la xaqiijiyay — QR & SMS waa la diray!');
                              loadAll();
                            }}
                          >
                            Xaqiiji
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'whatsapp' && (
          <>
            <div className="panel" style={{ marginBottom: 18, border: '1px solid #bbf7d0', background: 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 100%)' }}>
              <div className="panel-head">
                <div>
                  <h3 style={{ margin: 0, color: '#065f46' }}>
                    24/7 Cloud WhatsApp (Server-ka Dhexdiisa — PC-gu Wuu Dami Karaa!)
                  </h3>
                  <p style={{ margin: '4px 0 0', color: '#475569', fontSize: 13 }}>
                    Shaqadii Desktop Auto-Sender-ka hadda waxay ku dhex jirtaa <strong>Railway Server-ka</strong> ($0/bil, xad la&apos;aan). Scan garee QR-ka hal mar — xitaa haddii kombiyuutarkaagu dansan yahay, OTP-yadu si otomaatig ah ayay u baxayaan!
                  </p>
                </div>
                <span className={`badge ${embeddedWa.connected ? 'badge-green' : embeddedWa.state === 'qr' || embeddedWa.state === 'connecting' ? 'badge-amber' : 'badge-gray'}`}>
                  {embeddedWa.connected
                    ? `Diyaar ✓ (${embeddedWa.phone ?? 'Connected'})`
                    : embeddedWa.state === 'qr'
                      ? 'Scan QR'
                      : embeddedWa.state === 'connecting'
                        ? 'Xirmaya...'
                        : embeddedWa.state === 'logged_out'
                          ? 'Logged Out'
                          : 'Ma shidna'}
                </span>
              </div>

              <div className="actions-row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                <span className={`badge ${whatsappMeta.mode === 'embedded_qr' ? 'badge-green' : 'badge-amber'}`}>
                  Mode hadda: {whatsappMeta.mode}
                </span>
                <span className="badge badge-blue">La diray (Server): {embeddedWa.sentCount}</span>
                <span className="badge badge-gray">Fashilmay: {embeddedWa.failedCount}</span>
                <span className="badge badge-gray">Xadka amniga: {embeddedWa.maxPerMinute}/daq.</span>
              </div>

              {embeddedWa.qrDataUrl && !embeddedWa.connected ? (
                <div style={{ textAlign: 'center', background: '#fff', border: '2px dashed #0b6b43', borderRadius: 14, padding: 16, marginBottom: 14, maxWidth: 320 }}>
                  <img src={embeddedWa.qrDataUrl} alt="Server WhatsApp QR" style={{ width: 220, height: 220, display: 'block', margin: '0 auto' }} />
                  <div style={{ fontSize: 12.5, color: '#065f46', marginTop: 8, fontWeight: 600 }}>
                    WhatsApp → Linked Devices → Link a Device → Scan garee QR-kan
                  </div>
                </div>
              ) : null}

              {embeddedWa.connected ? (
                <div style={{ background: '#dcfce7', color: '#166534', padding: '10px 14px', borderRadius: 10, fontSize: 13, marginBottom: 12 }}>
                  <strong>✅ Server-ku wuu ku xiran yahay {embeddedWa.phone}!</strong>{' '}
                  {whatsappMeta.mode === 'embedded_qr'
                    ? 'Hadda si 100% 24/7 ah ayay OTP-yada Reset Password & Login uga baxayaan server-ka — xitaa haddii PC-gaagu dansan yahay.'
                    : 'Taabo "U beddel 24/7 Server Mode" si server-ku si toos ah u diro dhammaan OTP-yada.'}
                </div>
              ) : null}

              {embeddedWa.lastError ? (
                <div style={{ background: '#fef3c7', color: '#92400e', padding: '9px 12px', borderRadius: 10, fontSize: 12.5, marginBottom: 12 }}>
                  {embeddedWa.lastError}
                </div>
              ) : null}

              <div className="actions-row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <button
                  className="btn btn-primary btn-sm"
                  disabled={embeddedBusy}
                  onClick={async () => {
                    setEmbeddedBusy(true);
                    try {
                      await apiFetch('/api/admin/whatsapp/embedded/start', { method: 'POST' });
                      notify('24/7 Server WhatsApp waa la daaray — sug QR code ama xiriirka...');
                      await loadEmbeddedWa();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Khalad', true);
                    } finally {
                      setEmbeddedBusy(false);
                    }
                  }}
                >
                  {embeddedWa.connected ? 'Hubi Xiriirka' : 'Daar & Soo Saar QR'}
                </button>

                {whatsappMeta.mode !== 'embedded_qr' ? (
                  <button
                    className="btn btn-accent btn-sm"
                    disabled={embeddedBusy}
                    onClick={async () => {
                      setEmbeddedBusy(true);
                      try {
                        await apiFetch('/api/admin/whatsapp/embedded/set-mode', {
                          method: 'POST',
                          body: JSON.stringify({ mode: 'embedded_qr' }),
                        });
                        notify('Mode-ka waxaa loo beddelay 24/7 Server (embedded_qr)!');
                        await loadAll();
                        await loadEmbeddedWa();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Khalad', true);
                      } finally {
                        setEmbeddedBusy(false);
                      }
                    }}
                  >
                    U beddel 24/7 Server Mode
                  </button>
                ) : (
                  <button
                    className="btn btn-outline btn-sm"
                    disabled={embeddedBusy}
                    onClick={async () => {
                      setEmbeddedBusy(true);
                      try {
                        await apiFetch('/api/admin/whatsapp/embedded/set-mode', {
                          method: 'POST',
                          body: JSON.stringify({ mode: 'admin_queue' }),
                        });
                        notify('Waxaa loo celiyay admin_queue (Desktop Sender).');
                        await loadAll();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Khalad', true);
                      } finally {
                        setEmbeddedBusy(false);
                      }
                    }}
                  >
                    Ku laabo Desktop (admin_queue)
                  </button>
                )}

                {embeddedWa.connected && whatsappMeta.mode === 'embedded_qr' ? (
                  <button
                    className="btn btn-outline btn-sm"
                    disabled={embeddedBusy}
                    onClick={async () => {
                      setEmbeddedBusy(true);
                      try {
                        const r = await apiFetch<{ sent: number; failed: number }>('/api/admin/whatsapp/embedded/drain', { method: 'POST' });
                        notify(`La diray: ${r.sent} | Fashilmay: ${r.failed}`);
                        await loadAll();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Khalad', true);
                      } finally {
                        setEmbeddedBusy(false);
                      }
                    }}
                  >
                    Dir Fariimaha Sugaya
                  </button>
                ) : null}

                <button
                  className="btn btn-danger btn-sm"
                  disabled={embeddedBusy}
                  onClick={async () => {
                    if (!window.confirm('Ma hubtaa inaad beddesho lambarka WhatsApp-ka ee server-ka (QR cusub)?')) return;
                    setEmbeddedBusy(true);
                    try {
                      await apiFetch('/api/admin/whatsapp/embedded/logout', { method: 'POST' });
                      notify('Fadhigii hore waa la tirtiray — QR cusub ayaa soo baxaya.');
                      await loadEmbeddedWa();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Khalad', true);
                    } finally {
                      setEmbeddedBusy(false);
                    }
                  }}
                >
                  Beddel Lambar (QR Cusub)
                </button>
              </div>

              {embeddedWa.logs && embeddedWa.logs.length > 0 ? (
                <div style={{ background: '#0d1f16', color: '#dcf2e5', fontFamily: 'Consolas, monospace', fontSize: 11.5, borderRadius: 10, padding: 10, maxHeight: 130, overflowY: 'auto', marginBottom: 10 }}>
                  {embeddedWa.logs.map((l, idx) => (
                    <div key={idx} style={{ padding: '2px 0', color: l.level === 'ok' ? '#86efac' : l.level === 'warn' ? '#fde68a' : l.level === 'error' ? '#fca5a5' : '#dcf2e5' }}>
                      [{String(l.time).slice(11, 19)}] {l.message}
                    </div>
                  ))}
                </div>
              ) : null}

              <p style={{ fontSize: 12, color: '#475569', margin: 0, lineHeight: 1.5 }}>
                <strong>Muhiim (Persistence):</strong> Gudaha <strong>Railway</strong>, ku dar <strong>Volume</strong> mount path = <code>/app/data</code> si QR-kaaga &amp; database-kaagu aaney marnaba u tirtirmin markii server-ku dib u bilowdo. Ha u isticmaalin spam (xadka amniga: {embeddedWa.maxPerMinute}/daq.).
              </p>
            </div>

            <div className="panel" style={{ marginBottom: 18 }}>
              <div className="panel-head">
                <div>
                  <h3 style={{ margin: 0 }}>WhatsApp OTP Dispatcher ({whatsappMeta.senderPhone})</h3>
                  <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 13 }}>
                    Codsiyada <strong>Forgot Password</strong> &amp; <strong>Login OTP</strong> waxay si toos ah ugu soo dhacaan halkan iyo app-ka mobilka ee Admin-ka.
                  </p>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => { loadAll(); loadEmbeddedWa(); }}>↻ Cusbooneysii</button>
              </div>
              <div className="actions-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <span className="badge badge-blue">Mode: {whatsappMeta.mode}</span>
                <span className={`badge ${embeddedWa.connected ? 'badge-green' : 'badge-gray'}`}>
                  Server 24/7 QR: {embeddedWa.connected ? 'Diyaar' : 'Ma xirna'}
                </span>
                <span className={`badge ${whatsappMeta.ultramsgConfigured ? 'badge-green' : 'badge-gray'}`}>
                  UltraMsg (QR Auto): {whatsappMeta.ultramsgConfigured ? 'Diyaar' : 'Ma xirna'}
                </span>
                <span className={`badge ${whatsappMeta.greenApiConfigured ? 'badge-green' : 'badge-gray'}`}>
                  Green API (QR Auto): {whatsappMeta.greenApiConfigured ? 'Diyaar' : 'Ma xirna'}
                </span>
                <span className={`badge ${whatsappMeta.evolutionConfigured ? 'badge-green' : 'badge-gray'}`}>
                  Evolution (QR Auto): {whatsappMeta.evolutionConfigured ? 'Diyaar' : 'Ma xirna'}
                </span>
                <span className={`badge ${whatsappMeta.cloudApiConfigured ? 'badge-green' : 'badge-gray'}`}>
                  Meta Cloud API: {whatsappMeta.cloudApiConfigured ? 'Diyaar' : 'Ma xirna'}
                </span>
                <span className={`badge ${whatsappMeta.webhookConfigured ? 'badge-green' : 'badge-gray'}`}>
                  Webhook: {whatsappMeta.webhookConfigured ? 'Diyaar' : 'Ma xirna'}
                </span>
              </div>
              <p style={{ fontSize: 12.5, color: '#475569', margin: '12px 0 12px', lineHeight: 1.55 }}>
                <strong>Server 24/7 (ugudegdegsan):</strong> Isticmaal qaybta sare ee <em>embedded_qr</em> — waxaa laga dirayaa Railway xitaa marka PC-gaagu dansan yahay.
                <br />
                <strong>Desktop Sender (PC):</strong> Haddii aad doorato <code>admin_queue</code>, kombiyuutarkaaga ayaa ka diraya.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setWaTesting(true);
                  try {
                    const r = await apiFetch<{ ok: boolean; message: string }>('/api/admin/whatsapp/test', {
                      method: 'POST',
                      body: JSON.stringify({ toPhone: waTestPhone }),
                    });
                    notify(r.message, !r.ok);
                    loadAll();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Khalad', true);
                  } finally {
                    setWaTesting(false);
                  }
                }}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <input
                  value={waTestPhone}
                  onChange={(e) => setWaTestPhone(e.target.value)}
                  placeholder="+252619232487"
                  style={{ maxWidth: 230, padding: '8px 12px', borderRadius: 10, border: '1px solid #cbd5e1' }}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={waTesting}>
                  {waTesting ? 'Dirayaa...' : 'Tijaabi Auto-Send'}
                </button>
              </form>
            </div>
            <div className="panel">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Qofka / Taleefanka</th>
                      <th>Ujeeddada</th>
                      <th>Fariinta</th>
                      <th>Xaalad</th>
                      <th>Waqtiga</th>
                      <th>Ficil</th>
                    </tr>
                  </thead>
                  <tbody>
                    {whatsappOutbox.length === 0 ? (
                      <tr><td colSpan={6} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>Wali ma jiraan codsiyo WhatsApp OTP ah.</td></tr>
                    ) : whatsappOutbox.map((w) => (
                      <tr key={String(w.id)}>
                        <td>
                          <strong>{String(w.recipient_name ?? 'Rakaab CAFAAS')}</strong>
                          <div style={{ fontSize: 12, color: '#64748b' }}>{String(w.to_phone)}</div>
                        </td>
                        <td>
                          <span className="badge badge-blue">{String(w.purpose)}</span>
                          {w.otp_masked ? <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>{String(w.otp_masked)}</div> : null}
                        </td>
                        <td style={{ maxWidth: 360, fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{String(w.message)}</td>
                        <td>{statusBadge(String(w.status))}</td>
                        <td style={{ fontSize: 12 }}>{fmtDate(w.created_at)}</td>
                        <td>
                          {String(w.status) === 'PENDING' ? (
                            <div className="actions-row">
                              {w.wa_link ? (
                                <a
                                  className="btn btn-primary btn-sm"
                                  href={String(w.wa_link)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ textDecoration: 'none' }}
                                >
                                  Dir WhatsApp
                                </a>
                              ) : null}
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/whatsapp/outbox/${w.id}/mark-sent`, { method: 'POST' });
                                  notify('WhatsApp OTP waa loo calaamadeeyay LA DIRAY (koodka waa la qariyay).');
                                  loadAll();
                                }}
                              >
                                La Diray ✓
                              </button>
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/whatsapp/outbox/${w.id}/cancel`, { method: 'POST' });
                                  notify('Codsigii waa la joojiyay.');
                                  loadAll();
                                }}
                              >
                                Jooji
                              </button>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === 'email' && (
          <>
            <div className="panel" style={{ marginBottom: 18, border: '1px solid #bbf7d0', background: 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 100%)' }}>
              <div className="panel-head">
                <div>
                  <h3 style={{ margin: 0, color: '#065f46' }}>
                    3. Email OTP — Ku Xir Toos Server-ka (Sida Desktop Sender!)
                  </h3>
                  <p style={{ margin: '4px 0 0', color: '#475569', fontSize: 13 }}>
                    Furayaasha sirta ah si qarsoodi ah (AES-256) ayay ugu kaydsamaan server-kaaga (<code>/app/data/cafaas.sqlite</code>) — browser-ka dib looguma soo celiyo.
                  </p>
                </div>
                <span className={`badge ${
                  (emailMeta.mode === 'smtp' && emailMeta.smtpConfigured) ||
                  (emailMeta.mode === 'webhook' && emailMeta.webhookConfigured) ||
                  (emailMeta.mode === 'brevo' && emailMeta.brevoConfigured) ||
                  (emailMeta.mode === 'resend' && emailMeta.resendConfigured)
                    ? 'badge-green'
                    : 'badge-amber'
                }`}>
                  {emailMeta.mode === 'smtp' && emailMeta.smtpConfigured
                    ? 'SMTP Diyaar ✓'
                    : emailMeta.mode === 'webhook' && emailMeta.webhookConfigured
                      ? 'Apps Script Diyaar ✓'
                      : emailMeta.mode === 'brevo' && emailMeta.brevoConfigured
                        ? 'Brevo Diyaar ✓'
                        : emailMeta.mode === 'resend' && emailMeta.resendConfigured
                          ? 'Resend Diyaar ✓'
                          : `Mode: ${emailMeta.mode}`}
                </span>
              </div>

              <div className="field" style={{ maxWidth: 460 }}>
                <label>Habka Dirista Email-ka</label>
                <select
                  value={emailCfgForm.mode}
                  onChange={(e) => setEmailCfgForm({ ...emailCfgForm, mode: e.target.value })}
                >
                  <option value="smtp">Gmail / SMTP Toos ah (sida Desktop Sender — smtp.gmail.com:465)</option>
                  <option value="webhook">Gmail Apps Script HTTPS (0 akoon cusub — Railway Free/Trial!)</option>
                  <option value="brevo">Brevo API Key (300 email/maalin bilaash — HTTPS)</option>
                  <option value="resend">Resend API Key (3,000 email/bil bilaash — HTTPS)</option>
                  <option value="admin_queue">Desktop Sender / Manual Queue (PC shidan)</option>
                </select>
              </div>

              {emailCfgForm.mode === 'smtp' ? (
                <>
                  <div className="form-row">
                    <div className="field">
                      <label>SMTP Host</label>
                      <input
                        value={emailCfgForm.smtpHost}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, smtpHost: e.target.value })}
                        placeholder="smtp.gmail.com"
                      />
                    </div>
                    <div className="field">
                      <label>Port (465 SSL / 587 TLS)</label>
                      <input
                        type="number"
                        value={emailCfgForm.smtpPort}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, smtpPort: e.target.value })}
                        placeholder="465"
                      />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="field">
                      <label>Email-ka Diraha (Gmail)</label>
                      <input
                        type="email"
                        value={emailCfgForm.smtpUser}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, smtpUser: e.target.value })}
                        placeholder="faasmarket2026@gmail.com"
                      />
                    </div>
                    <div className="field">
                      <label>{emailCfgForm.hasSmtpPass ? 'Gmail App Password (Waa kaydsan yahay ✓)' : 'Gmail App Password (16 xaraf)'}</label>
                      <input
                        type="password"
                        value={emailCfgForm.smtpPass}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, smtpPass: e.target.value })}
                        placeholder="16 xaraf (App Password)"
                      />
                    </div>
                  </div>
                  <div className="field" style={{ maxWidth: 460 }}>
                    <label>Magaca Diraha (From, ikhtiyaari)</label>
                    <input
                      value={emailCfgForm.fromEmail}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, fromEmail: e.target.value })}
                      placeholder="CAFAAS <faasmarket2026@gmail.com>"
                    />
                  </div>
                  <div style={{ background: '#fef3c7', color: '#92400e', padding: '10px 12px', borderRadius: 10, fontSize: 12.2, marginBottom: 12, lineHeight: 1.5 }}>
                    <strong>Ogsoonoow (Railway Free/Trial):</strong> Railway wuxuu xiraa ports-ka SMTP (<code>465 / 587</code>) ilaa laga gaaro Pro. Haddii tijaabadu timeout ku soo celiso, kor ka dooro <strong>&quot;Gmail Apps Script HTTPS&quot;</strong> (isla <code>faasmarket2026@gmail.com</code>, 0 akoon cusub, port 443!) ama <strong>Brevo API Key</strong>.
                  </div>
                </>
              ) : null}

              {emailCfgForm.mode === 'webhook' ? (
                <>
                  <div className="form-row">
                    <div className="field">
                      <label>Google Apps Script Web App URL</label>
                      <input
                        value={emailCfgForm.webhookUrl}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, webhookUrl: e.target.value })}
                        placeholder="https://script.google.com/macros/s/.../exec"
                      />
                    </div>
                    <div className="field">
                      <label>{emailCfgForm.hasWebhookSecret ? 'Secret Token (Waa kaydsan yahay ✓)' : 'Secret Token'}</label>
                      <input
                        type="password"
                        value={emailCfgForm.webhookSecret}
                        onChange={(e) => setEmailCfgForm({ ...emailCfgForm, webhookSecret: e.target.value })}
                        placeholder="Erayga sirta ah ee script-ka"
                      />
                    </div>
                  </div>
                  <div className="field" style={{ maxWidth: 460 }}>
                    <label>Magaca Diraha (From)</label>
                    <input
                      value={emailCfgForm.fromEmail}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, fromEmail: e.target.value })}
                      placeholder="CAFAAS <faasmarket2026@gmail.com>"
                    />
                  </div>
                  <div style={{ background: '#dcfce7', color: '#166534', padding: '10px 12px', borderRadius: 10, fontSize: 12.2, marginBottom: 12, lineHeight: 1.5 }}>
                    <strong>0 akoon cusub, 24/7 PC la&apos;aan:</strong> Tag <code>script.google.com</code> (adigoo ku jira Gmail-kaaga) → ku dheji <code>docs/gmail-apps-script.js</code> → Deploy Web App (<em>Execute as: Me</em>, <em>Who has access: Anyone</em>) → ku dheji URL-ka sare (<strong>100 email/maalin bilaash</strong>, port 443!).
                  </div>
                </>
              ) : null}

              {emailCfgForm.mode === 'brevo' ? (
                <div className="form-row">
                  <div className="field">
                    <label>{emailCfgForm.hasBrevoApiKey ? 'Brevo API Key (Waa kaydsan yahay ✓)' : 'Brevo API Key'}</label>
                    <input
                      type="password"
                      value={emailCfgForm.brevoApiKey}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, brevoApiKey: e.target.value })}
                      placeholder="xkeysib-..."
                    />
                  </div>
                  <div className="field">
                    <label>Magaca Diraha (From — Gmail la xaqiijiyay)</label>
                    <input
                      value={emailCfgForm.fromEmail}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, fromEmail: e.target.value })}
                      placeholder="CAFAAS <faasmarket2026@gmail.com>"
                    />
                  </div>
                </div>
              ) : null}

              {emailCfgForm.mode === 'resend' ? (
                <div className="form-row">
                  <div className="field">
                    <label>{emailCfgForm.hasResendApiKey ? 'Resend API Key (Waa kaydsan yahay ✓)' : 'Resend API Key'}</label>
                    <input
                      type="password"
                      value={emailCfgForm.resendApiKey}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, resendApiKey: e.target.value })}
                      placeholder="re_..."
                    />
                  </div>
                  <div className="field">
                    <label>Magaca Diraha (From)</label>
                    <input
                      value={emailCfgForm.fromEmail}
                      onChange={(e) => setEmailCfgForm({ ...emailCfgForm, fromEmail: e.target.value })}
                      placeholder="CAFAAS <noreply@yourdomain.com>"
                    />
                  </div>
                </div>
              ) : null}

              <div className="actions-row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <button
                  className="btn btn-primary"
                  disabled={emailCfgSaving}
                  onClick={async () => {
                    setEmailCfgSaving(true);
                    try {
                      await apiFetch('/api/admin/email/config', {
                        method: 'PUT',
                        body: JSON.stringify({
                          mode: emailCfgForm.mode,
                          fromEmail: emailCfgForm.fromEmail,
                          smtpHost: emailCfgForm.smtpHost,
                          smtpPort: Number(emailCfgForm.smtpPort) || 465,
                          smtpUser: emailCfgForm.smtpUser,
                          smtpPass: emailCfgForm.smtpPass,
                          webhookUrl: emailCfgForm.webhookUrl,
                          webhookSecret: emailCfgForm.webhookSecret,
                          brevoApiKey: emailCfgForm.brevoApiKey,
                          resendApiKey: emailCfgForm.resendApiKey,
                        }),
                      });
                      notify('Dejimaha Email-ka server-ka si guul ah ayaa loo kaydiyay!');
                      await loadEmailConfig();
                      await loadAll();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Khalad', true);
                    } finally {
                      setEmailCfgSaving(false);
                    }
                  }}
                >
                  {emailCfgSaving ? 'Kaydinayaa...' : 'Kaydi Dejimaha Email-ka'}
                </button>
                <button className="btn btn-outline btn-sm" onClick={() => { loadAll(); loadEmailConfig(); }}>
                  ↻ Cusbooneysii
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setEmailTesting(true);
                  try {
                    const r = await apiFetch<{ ok: boolean; message: string }>('/api/admin/email/test', {
                      method: 'POST',
                      body: JSON.stringify({ toEmail: emailTestAddress }),
                    });
                    notify(r.message, !r.ok);
                    loadAll();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Khalad', true);
                  } finally {
                    setEmailTesting(false);
                  }
                }}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <input
                  type="email"
                  required
                  value={emailTestAddress}
                  onChange={(e) => setEmailTestAddress(e.target.value)}
                  placeholder="tusaale@gmail.com"
                  style={{ maxWidth: 280, padding: '8px 12px', borderRadius: 10, border: '1px solid #cbd5e1' }}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={emailTesting}>
                  {emailTesting ? 'Dirayaa...' : 'Tijaabi Email OTP'}
                </button>
              </form>
            </div>
            <div className="panel">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Qofka / Email-ka</th>
                      <th>Ujeeddada</th>
                      <th>Ciwaanka / Fariinta</th>
                      <th>Xaalad</th>
                      <th>Waqtiga</th>
                      <th>Ficil</th>
                    </tr>
                  </thead>
                  <tbody>
                    {emailOutbox.length === 0 ? (
                      <tr><td colSpan={6} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>Wali ma jiraan codsiyo Email OTP ah.</td></tr>
                    ) : emailOutbox.map((em) => (
                      <tr key={String(em.id)}>
                        <td>
                          <strong>{String(em.recipient_name ?? 'Isticmaale CAFAAS')}</strong>
                          <div style={{ fontSize: 12, color: '#64748b' }}>{String(em.to_email)}</div>
                          {em.user_phone ? <div style={{ fontSize: 11, color: '#94a3b8' }}>{String(em.user_phone)}</div> : null}
                        </td>
                        <td>
                          <span className="badge badge-blue">{String(em.purpose)}</span>
                          {em.otp_masked ? <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>{String(em.otp_masked)}</div> : null}
                        </td>
                        <td style={{ maxWidth: 360, fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
                          <strong>{String(em.subject)}</strong>
                          <div style={{ marginTop: 4, color: '#475569' }}>{String(em.text_body)}</div>
                          {em.error_message ? <div style={{ marginTop: 4, color: '#b91c1c', fontSize: 11.5 }}>{String(em.error_message)}</div> : null}
                        </td>
                        <td>{statusBadge(String(em.status))}</td>
                        <td style={{ fontSize: 12 }}>{fmtDate(em.created_at)}</td>
                        <td>
                          {String(em.status) === 'PENDING' ? (
                            <div className="actions-row">
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/email/outbox/${em.id}/mark-sent`, { method: 'POST' });
                                  notify('Email OTP waa loo calaamadeeyay LA DIRAY (koodka waa la qariyay).');
                                  loadAll();
                                }}
                              >
                                La Diray ✓
                              </button>
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/email/outbox/${em.id}/cancel`, { method: 'POST' });
                                  notify('Email-kii waa la joojiyay.');
                                  loadAll();
                                }}
                              >
                                Jooji
                              </button>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === 'sms' && (
          <>
            <div className="panel" style={{ border: '1.5px solid #0b6b43', background: '#f0fdf4' }}>
              <div className="panel-head" style={{ alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <h3 style={{ marginBottom: 4 }}>SIM Card SMS Gateway (24/7 — $0/bil)</h3>
                  <p style={{ margin: 0, fontSize: 13, color: '#334155' }}>
                    SMS-yada CAFAAS si toos ah ayay uga baxayaan <strong>SIM Card-ka taleefankaaga Android</strong> (Hormuud, Somnet, Telesom, Golis, iwm.) oo loo dirayaa lambar kasta.
                  </p>
                </div>
                <span
                  className={`badge ${smsMeta.deviceOnline ? 'badge-green' : smsMeta.mode === 'sim_gateway' ? 'badge-amber' : 'badge-gray'}`}
                  style={{ fontSize: 12.5, padding: '6px 12px' }}
                >
                  {smsMeta.deviceOnline
                    ? `SIM Online ✓${smsMeta.device?.deviceName ? ` — ${smsMeta.device.deviceName}` : ''}${smsMeta.device?.battery != null ? ` (${smsMeta.device.battery}%${smsMeta.device.charging ? '⚡' : ''})` : ''}`
                    : smsMeta.mode === 'sim_gateway'
                      ? 'SIM Phone Ma xirna (sugaya APK)'
                      : `Mode: ${smsMeta.mode}`}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                <span className="badge badge-blue">Mode: {smsMeta.mode}</span>
                <span className="badge badge-amber">Sugaya: {smsMeta.stats.pendingCount}</span>
                <span className="badge badge-green">La Diray: {smsMeta.stats.sentCount}</span>
                <span className="badge badge-red">Fashilmay: {smsMeta.stats.failedCount}</span>
                {smsMeta.device?.simInfo ? (
                  <span className="badge badge-gray">{smsMeta.device.simInfo}</span>
                ) : null}
              </div>

              <div className="form-row">
                <div className="field">
                  <label>Qaabka Dirista SMS-ka</label>
                  <select
                    value={smsCfgForm.mode}
                    onChange={(e) => setSmsCfgForm({ ...smsCfgForm, mode: e.target.value })}
                  >
                    <option value="sim_gateway">SIM Card-kaaga (CAFAAS SMS Gateway APK — $0/bil!)</option>
                    <option value="textbee">TextBee API (Cloud Android SIM)</option>
                    <option value="live">HTTP SMS Gateway (Webhook / API kale)</option>
                    <option value="sandbox">Sandbox (Tijaabo kaliya — ma diro SMS dhab ah)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Sender ID (HTTP/Sandbox)</label>
                  <input
                    value={smsCfgForm.senderId}
                    onChange={(e) => setSmsCfgForm({ ...smsCfgForm, senderId: e.target.value })}
                    placeholder="CAFAAS"
                  />
                </div>
              </div>

              {smsCfgForm.mode === 'sim_gateway' ? (
                <>
                  <div className="form-row">
                    <div className="field">
                      <label>Server URL (ku dheji APK-ga gudahiisa)</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input readOnly value={window.location.origin} style={{ background: '#ffffff' }} />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            navigator.clipboard?.writeText(window.location.origin);
                            notify('Server URL waa la koobiyay!');
                          }}
                        >
                          Koobi
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label>Gateway API Key {smsMeta.gatewayKeyPreview ? `(${smsMeta.gatewayKeyPreview})` : '(Wali lama abuurin)'}</label>
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={smsCfgSaving}
                        onClick={async () => {
                          setSmsCfgSaving(true);
                          try {
                            const r = await apiFetch<{ newGatewayKey?: string; config: typeof smsMeta }>(
                              '/api/admin/sms/config',
                              {
                                method: 'PUT',
                                body: JSON.stringify({
                                  mode: 'sim_gateway',
                                  simSlot: Number(smsCfgForm.simSlot) || 0,
                                  delaySeconds: Number(smsCfgForm.delaySeconds) || 3,
                                  maxPerMinute: Number(smsCfgForm.maxPerMinute) || 15,
                                  regenerateGatewayKey: true,
                                }),
                              },
                            );
                            if (r.newGatewayKey) setNewGatewayKeyBanner(r.newGatewayKey);
                            setSmsMeta(r.config);
                            notify('Gateway Key cusub waa la abuuray — koobi oo ku dheji APK-ga!');
                            loadSmsConfig();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Khalad', true);
                          } finally {
                            setSmsCfgSaving(false);
                          }
                        }}
                      >
                        Abuur Key Cusub
                      </button>
                    </div>
                  </div>

                  {newGatewayKeyBanner ? (
                    <div style={{ background: '#fef3c7', border: '1.5px solid #d97706', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
                      <div style={{ fontWeight: 700, color: '#92400e', marginBottom: 6 }}>
                        Koobi Key-gan hadda (mar kaliya ayaa la tusayaa amniga dartii):
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <code style={{ background: '#fff', padding: '6px 10px', borderRadius: 6, fontSize: 13, wordBreak: 'break-all' }}>
                          {newGatewayKeyBanner}
                        </code>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            navigator.clipboard?.writeText(newGatewayKeyBanner);
                            notify('Gateway Key waa la koobiyay!');
                          }}
                        >
                          Koobi Key
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setNewGatewayKeyBanner(null)}
                        >
                          Qari
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="form-row">
                    <div className="field">
                      <label>SIM Slot (Taleefan Dual-SIM ah)</label>
                      <select
                        value={smsCfgForm.simSlot}
                        onChange={(e) => setSmsCfgForm({ ...smsCfgForm, simSlot: e.target.value })}
                      >
                        <option value="0">Default (SIM-ka caadiga ah)</option>
                        <option value="1">SIM 1</option>
                        <option value="2">SIM 2</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Hakadka u dhexeeya SMS-yada (ilbiriqsi)</label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={smsCfgForm.delaySeconds}
                        onChange={(e) => setSmsCfgForm({ ...smsCfgForm, delaySeconds: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label>Xadka SMS / daqiiqad</label>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        value={smsCfgForm.maxPerMinute}
                        onChange={(e) => setSmsCfgForm({ ...smsCfgForm, maxPerMinute: e.target.value })}
                      />
                    </div>
                  </div>

                  <div style={{ background: '#dcfce7', color: '#166534', padding: '10px 12px', borderRadius: 10, fontSize: 12.2, marginBottom: 12, lineHeight: 1.55 }}>
                    <strong>3 tallaabo oo fudud:</strong>
                    <br />1. Ku rakib <code>CAFAAS-SMS-Gateway.apk</code> taleefan Android ah oo SIM leh (Android 13+: haddii SMS la xannibo, tag <em>App info → ⋮ → Allow restricted settings</em>).
                    <br />2. Ku dheji <strong>Server URL</strong> + <strong>Gateway Key</strong>, dooro <strong>SIM 1 / SIM 2</strong>, ogolow <em>SMS permission</em>, ka dibna taabo <strong>Bilow 24/7</strong>.
                    <br />3. Xagga hoose ku dir <strong>Tijaabi SMS</strong> — waxaad arki doontaa inuu isla ilbiriqsigaas SIM-kaaga ka baxo!
                  </div>
                </>
              ) : null}

              {smsCfgForm.mode === 'textbee' ? (
                <div className="form-row">
                  <div className="field">
                    <label>TextBee Device ID</label>
                    <input
                      value={smsCfgForm.textbeeDeviceId}
                      onChange={(e) => setSmsCfgForm({ ...smsCfgForm, textbeeDeviceId: e.target.value })}
                      placeholder="Device ID ka textbee.dev"
                    />
                  </div>
                  <div className="field">
                    <label>{smsCfgForm.hasTextbeeApiKey ? 'TextBee API Key (Waa kaydsan yahay ✓)' : 'TextBee API Key'}</label>
                    <input
                      type="password"
                      value={smsCfgForm.textbeeApiKey}
                      onChange={(e) => setSmsCfgForm({ ...smsCfgForm, textbeeApiKey: e.target.value })}
                      placeholder="tb_..."
                    />
                  </div>
                </div>
              ) : null}

              {smsCfgForm.mode === 'live' ? (
                <div className="form-row">
                  <div className="field">
                    <label>HTTP SMS Gateway URL</label>
                    <input
                      value={smsCfgForm.gatewayUrl}
                      onChange={(e) => setSmsCfgForm({ ...smsCfgForm, gatewayUrl: e.target.value })}
                      placeholder="https://api.provider.com/sms/send"
                    />
                  </div>
                  <div className="field">
                    <label>{smsCfgForm.hasApiKey ? 'Bearer API Key (Waa kaydsan yahay ✓)' : 'Bearer API Key'}</label>
                    <input
                      type="password"
                      value={smsCfgForm.apiKey}
                      onChange={(e) => setSmsCfgForm({ ...smsCfgForm, apiKey: e.target.value })}
                      placeholder="API Key..."
                    />
                  </div>
                </div>
              ) : null}

              <div className="actions-row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={smsCfgSaving}
                  onClick={async () => {
                    setSmsCfgSaving(true);
                    try {
                      const r = await apiFetch<{ newGatewayKey?: string; config: typeof smsMeta }>(
                        '/api/admin/sms/config',
                        {
                          method: 'PUT',
                          body: JSON.stringify({
                            mode: smsCfgForm.mode,
                            senderId: smsCfgForm.senderId,
                            simSlot: Number(smsCfgForm.simSlot) || 0,
                            delaySeconds: Number(smsCfgForm.delaySeconds) || 3,
                            maxPerMinute: Number(smsCfgForm.maxPerMinute) || 15,
                            gatewayUrl: smsCfgForm.gatewayUrl,
                            apiKey: smsCfgForm.apiKey,
                            textbeeDeviceId: smsCfgForm.textbeeDeviceId,
                            textbeeApiKey: smsCfgForm.textbeeApiKey,
                          }),
                        },
                      );
                      if (r.newGatewayKey) setNewGatewayKeyBanner(r.newGatewayKey);
                      setSmsMeta(r.config);
                      notify('Dejimaha SMS-ka server-ka si guul ah ayaa loo kaydiyay!');
                      await loadSmsConfig();
                      await refreshSmsLogs();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Khalad', true);
                    } finally {
                      setSmsCfgSaving(false);
                    }
                  }}
                >
                  {smsCfgSaving ? 'Kaydinayaa...' : 'Kaydi Dejimaha SMS-ka'}
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => { loadSmsConfig(); refreshSmsLogs(); }}>
                  ↻ Cusbooneysii
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSmsTesting(true);
                  try {
                    const r = await apiFetch<{ ok: boolean; message: string }>('/api/admin/sms/test', {
                      method: 'POST',
                      body: JSON.stringify({ toPhone: smsTestPhone }),
                    });
                    notify(r.message, !r.ok);
                    refreshSmsLogs();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Khalad', true);
                  } finally {
                    setSmsTesting(false);
                  }
                }}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <input
                  required
                  value={smsTestPhone}
                  onChange={(e) => setSmsTestPhone(e.target.value)}
                  placeholder="+252619232487"
                  style={{ maxWidth: 260, padding: '8px 12px', borderRadius: 10, border: '1px solid #cbd5e1' }}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={smsTesting}>
                  {smsTesting ? 'Dirayaa...' : 'Tijaabi SMS'}
                </button>
              </form>
            </div>

            <form className="panel" onSubmit={sendAdminSms}>
              <div className="panel-head"><h3>Dir SMS Gacanta ah (Manual SMS)</h3></div>
              <div className="form-row">
                <div className="field">
                  <label>Lambarka Taleefanka</label>
                  <input required value={manualSms.toPhone} onChange={(e) => setManualSms({ ...manualSms, toPhone: e.target.value })} placeholder="+252615..." />
                </div>
                <div className="field">
                  <label>SIM Slot</label>
                  <select value={manualSms.simSlot} onChange={(e) => setManualSms({ ...manualSms, simSlot: e.target.value })}>
                    <option value="0">Default</option>
                    <option value="1">SIM 1</option>
                    <option value="2">SIM 2</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Fariinta SMS-ka</label>
                <input required value={manualSms.message} onChange={(e) => setManualSms({ ...manualSms, message: e.target.value })} placeholder="Fariin muhiim ah oo ka socota CAFAAS..." />
              </div>
              <button className="btn btn-primary" type="submit">Dir SMS</button>
            </form>

            <div className="panel">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Lambarka</th>
                      <th>Template</th>
                      <th>Fariinta</th>
                      <th>Mode / SIM</th>
                      <th>Xaalad</th>
                      <th>Waqtiga</th>
                      <th>Ficil</th>
                    </tr>
                  </thead>
                  <tbody>
                    {smsLogs.length === 0 ? (
                      <tr><td colSpan={7} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>Wali ma jiraan fariimo SMS ah.</td></tr>
                    ) : smsLogs.map((s) => (
                      <tr key={String(s.id)}>
                        <td><strong>{String(s.to_phone)}</strong></td>
                        <td><span className="badge badge-gray">{String(s.template)}</span></td>
                        <td style={{ maxWidth: 420, whiteSpace: 'pre-wrap' }}>
                          {String(s.message)}
                          {s.error_message ? (
                            <div style={{ marginTop: 4, color: '#b91c1c', fontSize: 11.5 }}>{String(s.error_message)}</div>
                          ) : null}
                        </td>
                        <td>
                          {String(s.provider_mode)}
                          {Number(s.sim_slot ?? 0) > 0 ? <div style={{ fontSize: 11, color: '#64748b' }}>SIM {String(s.sim_slot)}</div> : null}
                        </td>
                        <td>{statusBadge(String(s.status))}</td>
                        <td style={{ fontSize: 12 }}>{fmtDate(s.sent_at ?? s.created_at)}</td>
                        <td>
                          {String(s.status) === 'PENDING' ? (
                            <div className="actions-row">
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/sms/outbox/${s.id}/mark-sent`, { method: 'POST' });
                                  notify('SMS-ka waa loo calaamadeeyay LA DIRAY.');
                                  refreshSmsLogs();
                                }}
                              >
                                La Diray ✓
                              </button>
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/sms/outbox/${s.id}/cancel`, { method: 'POST' });
                                  notify('SMS-kii waa la joojiyay.');
                                  refreshSmsLogs();
                                }}
                              >
                                Jooji
                              </button>
                            </div>
                          ) : String(s.status) === 'FAILED' ? (
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={async () => {
                                await apiFetch(`/api/admin/sms/outbox/${s.id}/retry`, { method: 'POST' });
                                notify('SMS-ka dib ayaa loogu diray taleefanka SIM-ka!');
                                refreshSmsLogs();
                              }}
                            >
                              Dib u dir
                            </button>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === 'messages' && (
          <div className="panel">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Diraha</th><th>Mawduuca</th><th>Fariinta</th><th>Jawaabta Maamulka</th><th>Xaalad</th><th>Ficil</th></tr></thead>
                <tbody>
                  {messages.map((m) => (
                    <tr key={String(m.id)}>
                      <td><strong>{String(m.sender_name)}</strong><div style={{ fontSize: 12, color: '#64748b' }}>{String(m.sender_phone)}</div></td>
                      <td>{String(m.subject)}</td>
                      <td>{String(m.message)}</td>
                      <td>{String(m.admin_reply ?? '—')}</td>
                      <td>{statusBadge(String(m.status))}</td>
                      <td>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={async () => {
                            const reply = window.prompt('Qor jawaabta SMS ahaan loogu dirayo:');
                            if (!reply) return;
                            await apiFetch(`/api/admin/contact-messages/${m.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ adminReply: reply, status: 'replied' }),
                            });
                            notify('Jawaabta SMS waa la diray!');
                            loadAll();
                          }}
                        >
                          U jawaab
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'rebookings' && (
          <div className="panel">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Rakaab</th><th>PNR Hore → Cusub</th><th>Sabab</th><th>Badalaad Hore</th><th>Ganaax</th><th>Credit</th><th>Farqi la bixiyay</th></tr></thead>
                <tbody>
                  {rebookLogs.map((r) => (
                    <tr key={String(r.id)}>
                      <td>{String(r.passenger_name ?? '—')}</td>
                      <td><strong>{String(r.old_pnr)} → {String(r.new_pnr)}</strong></td>
                      <td>{String(r.reason)}</td>
                      <td>{r.addon_was_selected ? statusBadge('APPROVED') : statusBadge('GRAY')}</td>
                      <td>{String(r.penalty_percent)}% ({fmtMoney(r.penalty_usd)})</td>
                      <td>{fmtMoney(r.credit_granted_usd)}</td>
                      <td>{fmtMoney(r.extra_paid_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="panel">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Waqtiga</th><th>Doorka</th><th>Ficilka</th><th>Nooca / ID</th><th>Faahfaahin</th></tr></thead>
                <tbody>
                  {auditLogs.map((a) => (
                    <tr key={String(a.id)}>
                      <td>{fmtDate(a.created_at)}</td>
                      <td><span className="badge badge-blue">{String(a.actor_role ?? 'system')}</span></td>
                      <td><strong>{String(a.action)}</strong></td>
                      <td>{String(a.entity_type)}</td>
                      <td style={{ maxWidth: 380, fontSize: 12 }}><code>{String(a.details_json)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'myaccount' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
            <form className="panel" onSubmit={saveAdminProfile}>
              <div className="panel-head"><h3>Xogta Akoonka Admin-ka</h3></div>
              <div className="field">
                <label>Lambarka Taleefanka</label>
                <input value={adminProfile?.phone ?? loginPhone} disabled />
              </div>
              <div className="field">
                <label>Magacaaga oo Buuxa</label>
                <input required value={profileForm.fullName} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} />
              </div>
              <div className="field">
                <label>Email</label>
                <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} placeholder="admin@cafaas.so" />
              </div>
              <button className="btn btn-primary" type="submit">Kaydi Xogta Profile-ka</button>
            </form>

            <form className="panel" onSubmit={changeAdminOwnPassword}>
              <div className="panel-head"><h3>Beddel Furahaaga Sirta ah (Admin Password)</h3></div>
              <div className="field">
                <label>Furaha Sirta ah ee Hadda</label>
                <input type="password" required value={adminPwForm.currentPassword} onChange={(e) => setAdminPwForm({ ...adminPwForm, currentPassword: e.target.value })} />
              </div>
              <div className="field">
                <label>Furaha Cusub (min 6 xaraf)</label>
                <input type="password" required minLength={6} value={adminPwForm.newPassword} onChange={(e) => setAdminPwForm({ ...adminPwForm, newPassword: e.target.value })} />
              </div>
              <div className="field">
                <label>Xaqiiji Furaha Cusub</label>
                <input type="password" required minLength={6} value={adminPwForm.confirmPassword} onChange={(e) => setAdminPwForm({ ...adminPwForm, confirmPassword: e.target.value })} />
              </div>
              <button className="btn btn-primary" type="submit">Beddel Password-kayga</button>
            </form>
          </div>
        )}
      </main>

      {overrideModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={doOverrideRebook}>
            <h3>Beddel Tikidka: {String(overrideModal.pnr_code)}</h3>
            <div className="field">
              <label>Dooro Safarka / Gaariga Cusub</label>
              <select
                required
                value={overrideForm.newTripId}
                onChange={(e) => setOverrideForm({ ...overrideForm, newTripId: e.target.value })}
              >
                {trips.map((tr) => (
                  <option key={String(tr.id)} value={String(tr.id)}>
                    {String(tr.origin_city)} → {String(tr.destination_city)} | {String(tr.plate_number)} | {fmtMoney(tr.price_usd)} | {fmtDate(tr.departure_at)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Lambarka Kursiga Cusub</label>
              <input
                type="number"
                min={1}
                value={overrideForm.newSeatNumber}
                onChange={(e) => setOverrideForm({ ...overrideForm, newSeatNumber: e.target.value })}
              />
            </div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={overrideForm.waivePenalty}
                  onChange={(e) => setOverrideForm({ ...overrideForm, waivePenalty: e.target.checked })}
                />
                Ka dhaaf ganaaxa (0% penalty override)
              </label>
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setOverrideModal(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Xaqiiji Beddelaadda</button>
            </div>
          </form>
        </div>
      )}

      {tripEditModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={saveTripEdit}>
            <h3>Wax ka beddel Safarka</h3>
            <div className="field">
              <label>Qiimaha ($)</label>
              <input type="number" step="any" value={tripEditForm.priceUsd} onChange={(e) => setTripEditForm({ ...tripEditForm, priceUsd: e.target.value })} />
            </div>
            <div className="field">
              <label>Xaaladda</label>
              <select value={tripEditForm.status} onChange={(e) => setTripEditForm({ ...tripEditForm, status: e.target.value })}>
                <option value="scheduled">scheduled</option>
                <option value="boarding">boarding</option>
                <option value="delayed">delayed</option>
                <option value="departed">departed</option>
                <option value="completed">completed</option>
                <option value="cancelled">cancelled</option>
              </select>
            </div>
            <div className="field">
              <label>Daahitaan (Daqiiqado)</label>
              <input type="number" value={tripEditForm.delayMinutes} onChange={(e) => setTripEditForm({ ...tripEditForm, delayMinutes: e.target.value })} />
            </div>
            <div className="field">
              <label>Shuruudaha Safarkan</label>
              <textarea rows={4} value={tripEditForm.termsText} onChange={(e) => setTripEditForm({ ...tripEditForm, termsText: e.target.value })} />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setTripEditModal(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Kaydi</button>
            </div>
          </form>
        </div>
      )}

      {createUserModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitCreateUser}>
            <h3>Abuur Isticmaale Cusub</h3>
            <div className="field"><label>Magaca oo Buuxa</label><input required value={createUserForm.fullName} onChange={(e) => setCreateUserForm({ ...createUserForm, fullName: e.target.value })} /></div>
            <div className="field"><label>Taleefanka (+252...)</label><input required value={createUserForm.phone} onChange={(e) => setCreateUserForm({ ...createUserForm, phone: e.target.value })} /></div>
            <div className="field"><label>Email (Ikhtiyaari)</label><input type="email" value={createUserForm.email} onChange={(e) => setCreateUserForm({ ...createUserForm, email: e.target.value })} /></div>
            <div className="field"><label>Doorka (Role)</label>
              <select value={createUserForm.role} onChange={(e) => setCreateUserForm({ ...createUserForm, role: e.target.value })}>
                <option value="passenger">passenger (Rakaab)</option>
                <option value="driver">driver (Darawal)</option>
                <option value="admin">admin (Maamule)</option>
              </select>
            </div>
            <div className="field"><label>Credit Wallet ($)</label><input type="number" step="any" value={createUserForm.creditBalance} onChange={(e) => setCreateUserForm({ ...createUserForm, creditBalance: e.target.value })} /></div>
            <div className="field"><label>Furaha Sirta ah (min 6 xaraf)</label><input type="password" required minLength={6} value={createUserForm.password} onChange={(e) => setCreateUserForm({ ...createUserForm, password: e.target.value })} /></div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setCreateUserModal(false)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Abuur Isticmaalaha</button>
            </div>
          </form>
        </div>
      )}

      {editUserModal && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitEditUser}>
            <h3>Wax ka beddel: {String(editUserModal.full_name)}</h3>
            <div className="field"><label>Magaca</label><input required value={editUserForm.fullName} onChange={(e) => setEditUserForm({ ...editUserForm, fullName: e.target.value })} /></div>
            <div className="field"><label>Taleefanka</label><input required value={editUserForm.phone} onChange={(e) => setEditUserForm({ ...editUserForm, phone: e.target.value })} /></div>
            <div className="field"><label>Email</label><input type="email" value={editUserForm.email} onChange={(e) => setEditUserForm({ ...editUserForm, email: e.target.value })} /></div>
            <div className="field"><label>Doorka</label>
              <select value={editUserForm.role} onChange={(e) => setEditUserForm({ ...editUserForm, role: e.target.value })}>
                <option value="passenger">passenger</option>
                <option value="driver">driver</option>
                <option value="admin">admin</option>
              </select>
            </div>
            <div className="field"><label>Credit Wallet ($)</label><input type="number" step="any" value={editUserForm.creditBalance} onChange={(e) => setEditUserForm({ ...editUserForm, creditBalance: e.target.value })} /></div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={editUserForm.isActive} onChange={(e) => setEditUserForm({ ...editUserForm, isActive: e.target.checked })} />
                Akoonku wuu furan yahay (Active)
              </label>
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setEditUserModal(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Kaydi</button>
            </div>
          </form>
        </div>
      )}

      {resetPwUser && (
        <div className="modal-backdrop">
          <form className="modal-card" onSubmit={submitResetUserPassword}>
            <h3>Beddel Password: {String(resetPwUser.full_name)}</h3>
            <p style={{ fontSize: 13, color: '#64748b', marginTop: 0 }}>{String(resetPwUser.phone)} ({String(resetPwUser.role)})</p>
            <div className="field"><label>Furaha Sirta ah ee Cusub (min 6 xaraf)</label><input type="password" required minLength={6} value={resetPwForm.newPassword} onChange={(e) => setResetPwForm({ ...resetPwForm, newPassword: e.target.value })} /></div>
            <div className="field"><label>Xaqiiji Furaha Cusub</label><input type="password" required minLength={6} value={resetPwForm.confirmPassword} onChange={(e) => setResetPwForm({ ...resetPwForm, confirmPassword: e.target.value })} /></div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={resetPwForm.notifySms} onChange={(e) => setResetPwForm({ ...resetPwForm, notifySms: e.target.checked })} />
                U dir SMS ogeysiis ah isticmaalaha
              </label>
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setResetPwUser(null)}>Jooji</button>
              <button type="submit" className="btn btn-primary">Beddel Password-ka</button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div>}
    </div>
  );
}
