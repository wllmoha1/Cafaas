# CAFAAS SIM Card SMS Gateway APK (`so.cafaas.smsgateway`)

App Android ah oo fudud (pure Kotlin + Android SDK, **$0/bil**) oo SMS-yada **CAFAAS** (OTP, xaqiijinta tikidka, xasuusinta, jawaabta maamulka, iwm.) si toos ah uga diraya **SIM Card-ka taleefankaaga Android** (Hormuud, Somnet, Telesom, Golis, iwm.).

## Sida loo rakibo & loo shaqeysiiyo (4 tallaabo)

1. Fur **Admin Panel → SMS Outbox** (`https://cafaas-api-production.up.railway.app/admin/`).
2. Dooro **SIM Card-kaaga (CAFAAS SMS Gateway APK)** → taabo **Abuur Key Cusub** → koobi **Gateway Key**-ga → taabo **Kaydi Dejimaha SMS-ka**.
3. Ku rakib `CAFAAS-SMS-Gateway.apk` taleefan Android ah oo SIM leh:
   - **Android 13+ (Sideloaded APK note):** Haddii nidaamku ku diido ogolaanshaha `SEND_SMS`, tag **Settings → Apps → CAFAAS SMS → ⋮ (seddex dhibcood) → Allow restricted settings**, ka dibna soo laabo oo ogolow **SEND_SMS**.
   - Taabo **Battery Unlimited** si Android uusan u damin adeegga 24/7.
4. Ku dheji **Server URL** + **Gateway Key**, dooro **SIM 1 / SIM 2**, ka dibna taabo **Bilow 24/7**.
   - Taleefanku wuxuu ku xirmayaa **SSE push (`0ms`)** + fallback polling; Admin Panel-ka waxaad ka arki doontaa **`SIM Online ✓`** oo wata nooca taleefanka, batteriga, iyo SIM-ka.

## Digniin muhiim ah
- Taleefanka SIM-ka leh waa inuu **shidan yahay**, **internet leh**, oo **xirmo / haraa SMS ah** ku jiraan.
- Shirkadaha isgaarsiintu waxay xannibi karaan diris aad u badan (bulk spam) — hayso hakadka caadiga ah (`3 ilbiriqsi` / `15 SMS daqiiqaddii`).
- Koodhadhka **6-digit OTP** si otomaatig ah ayaa looga qariyaa log-ga gudaha app-ka iyo database-ka marka SMS-ku baxo (`SENT`/`FAILED`).
