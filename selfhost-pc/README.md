# CAFAAS Self-Hosted PC Server (`\$0/bil` — 0 `Limited Access`)

Server-kaaga CAFAAS wuxuu si toos ah uga shaqeynayaa **kombiyuutarkaaga Windows** (85 GB SSD bilaash ah, `0` `Limited Access`, SMTP ports `465/587` furan, **WhatsApp QR + Email OTP + SIM Card SMS Gateway** dhammaantood hal meel ayay ka wada socdaan!).

## Sida loo shido (1 gujis)
1. Laba jeer ku dhufo **`start-cafaas-pc.bat`**:
   - Wuxuu shidayaa backend-ka cusub (**`1b27cbe`** — SMS Gateway + OTP-verified registration + 3-step Forgot Password!) ee `http://localhost:4000/admin/`.
   - **Tunnel otomaatig ah:**
     - Haddii **`cloudflared.exe`** ku jiro `selfhost-pc\`, wuxuu isticmaalayaa **Cloudflare Tunnel** (`https://xxxx.trycloudflare.com`, ama URL go'an haddii `CF_TUNNEL_TOKEN` lagu daro).
     - Haddii uusan wali ku jirin (0 MB download!), wuxuu si otomaatig ah ugu shaqeynayaa **Windows OpenSSH (`localhost.run`)** oo ku siinaya **`https://xxxx.lhr.life`** isla markiiba!
   - URL-ka guud (Public HTTPS) wuu kuu **koobiyeynayaa clipboard-ka**!
2. Fur **`PUBLIC_URL/admin/`**:
   - **Login (Seed Admin):** `+252610000001`
   - **SIM Card SMS Gateway:** Tag **`SMS Outbox`** → dooro **`SIM Card-kaaga (CAFAAS SMS Gateway APK)`** → **`Abuur Key Cusub`** → koobi key-ga → ku dheji app-ka **`CAFAAS SMS`** ee taleefankaaga (oo **Server URL** u dhig Public URL-ka cusub!).
   - **WhatsApp QR:** Tag **`WhatsApp OTP`** → **`embedded_qr`** → scan QR-ka.
   - **Email OTP:** Tag **`Email OTP`** → `smtp` (`smtp.gmail.com`, port `465`) **ama** `webhook` (Google Apps Script).
3. **Joojinta:** **`stop-cafaas-pc.bat`**
4. **Hubinta:** **`status-cafaas-pc.bat`**
5. **Shid otomaatig ah marka Windows shidmo:** **`enable-autostart.bat`**

## Sida loo helo URL joogto ah (weligiis aan isbeddelin)
- Quick Tunnel (`*.trycloudflare.com` ama `*.lhr.life`) wuu isbeddelaa mar kasta oo PC-ga / tunnel-ka dib loo shido.
- Markii internet-ku deggan yahay, soo deji `cloudflared-windows-amd64.exe`:
  https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
  magaciisana u baddel **`cloudflared.exe`** oo dhig gudaha **`selfhost-pc\`**.
- Sameyso **Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel** (bilaash!), ku xir domain-kaaga (`api.domainkaaga.com` → `http://localhost:4000`), ka dibna ku dar **`selfhost-pc\.env`**:
  - `CF_TUNNEL_TOKEN=...`
  - `PUBLIC_BASE_URL=https://api.domainkaaga.com`
- Markaas URL-ku **weligiis isma beddelayo**, waana kuugu dhisaynaa APKs cusub oo ku xiran URL-kaaga!

## Xusuusin 24/7
- Tag **Windows Settings → System → Power & battery → Screen and sleep** → dhig **`When plugged in, put my device to sleep: Never`**.
- Server-ku wuu shaqeynayaa **inta PC-gu shidan yahay oo internet leeyahay**.
- **Ha la wadaagin ama ha commit-gareyn** `selfhost-pc\.env`, `selfhost-pc\logs\`, ama `backend\data\cafaas.sqlite`!
