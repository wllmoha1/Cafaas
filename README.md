# CAFAAS — Nidaamka Tikidyada Safarrada Gobollada Soomaaliya

Nidaam buuxa oo isku xira **darawalada gobollada Soomaaliya** iyo **shacabka safarka ah**, oo ka kooban:

1. **CAFAAS Logo & Brand Assets** ([assets/brand](assets/brand))
2. **Backend API (`backend/`)** — Express + TypeScript + SQLite (oo wata `schema.postgres.sql` oo PostgreSQL production ah), **Automatic Mobile Money Payment Engine** (EVC Plus, ZAAD, Sahal, eDahab, WaafiPay + webhook + idempotency), **Automated SMS Engine** (Outbox/Sandbox + live HTTP Gateway adapter), iyo **Missed-Trip Rebooking Engine**.
3. **Admin Web Control Panel (`admin-web/`)** — React + Vite dashboard oo laga maamulo **wax walba** (ganaaxa default **20%**, qiimaha *Badalaadda Hore*, komishanka, shuruudaha tikidka, ansixinta darawalada, waddooyinka, safarada, tikidyada, refund/override, SMS outbox, fariimaha darawalada, iyo audit logs). Waxaa toos looga furaa `http://localhost:4000/admin`.
4. **Flutter Mobile Apps (`mobile/`)**:
   - `mobile/cafaas_core` — Xirmo wadaag ah (Theme, API Client, Models, CAFAAS Logo widget, Status Badges).
   - `mobile/cafaas_passenger` — App-ka shacabka (raadin safar, xogta darawalka & gaariga, kursi doorasho, **Badalaadda Hore** ikhtiyaar ah, lacag-bixin otomaatig ah, QR E-Ticket + shuruudo, **U beddel gaari kale**, iyo **Ku biir darawalada / La xiriir CAFAAS**).
   - `mobile/cafaas_driver` — App-ka darawalada (is-diiwaangelin & la xiriir CAFAAS, maaraynta gaadiidka, soo gudbinta safarka "Diyaar baan ahay", xaqiijinta PNR/QR, fariin SMS wadareed, xiridda bixitaanka/No-Show, iyo dakhliga).

---

## Xeerka Badalaadda & Ganaaxa (Rebooking Policy)

- **Badalaadda Hore (Pre-Purchased Add-on):** Marka rakaabku tikid goosanayo wuxuu dooran karaa inuu ku darsado *"Badalaadda Hore"* (qiime Admin-ku beddeli karo, default **\$2.00**) ama uu iska daayo.
  - **Haddii uu ku darsaday:** Haddii gaarigu ka tago → **0% ganaax (BILAASH)** ayuu ugu wareegayaa gaari kale.
  - **Haddii uusan ku darsan:** Haddii gaarigu ka tago → **20% ganaax** (ama boqolleyda Admin-ku dejiyo!) ayaa laga jarayaa, inta soo hartayna wuxuu ku dooran karaa gaari kale **48 saac** gudahood.
- **Khaladka Darawalka / Gaariga:** Haddii safarku baaqdo ama gaarigu xumaado → **0% ganaax** iyo **100% credit/refund**.
- **Awoodda Admin-ka:** Admin-ku wuxuu `Settings`-ka ka beddeli karaa boqolleyda ganaaxa, qiimaha add-on-ka, komishanka, waqtiga imaanshaha, shuruudaha tikidka, lambarka caawimaadda, `payment_mode`, iyo `sms_mode`. Sidoo kale wuxuu ka dhaafi karaa ganaaxa tikid gaar ah (*Waive Penalty / Manual Override*).

---

## Sida Loo Kiciyo (Quick Start)

### 1. Backend API + Admin Web Panel (Hal mar wada kici)

```powershell
cd C:\Users\Mohamed\.gemini\antigravity\scratch\cafaas
.\start-cafaas.ps1
```

Ama gacanta:
```powershell
cd backend
npm run seed
npm start
```

- **Backend API:** `http://localhost:4000`
- **Admin Web Panel:** `http://localhost:4000/admin`
- **Public Config:** `http://localhost:4000/api/config`

### 2. Akoonnada Tijaabada (Seeded Dev Accounts)

| Doorka | Taleefan | Password |
| :--- | :--- | :--- |
| **Admin** | `+252610000001` | `CafaasAdmin2026!` |
| **Darawal 1 (Approved)** | `+252615111222` | `Driver2026!` |
| **Darawal 2 (Approved)** | `+252615333444` | `Driver2026!` |
| **Darawal 5 (Pending)** | `+252615999000` | `Driver2026!` |
| **Shacab (Passenger)** | `+252615123456` | `Passenger2026!` |

> [!WARNING]
> Ka hor intaadan production u qaadin, beddel `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, password-yada default-ka ah, kuna xir `.env` furayaasha dhabta ah ee **WaafiPay / Mobile Money** iyo **SMS Gateway**.

### 3. Android APK Files (Tijaabada Mobilkaaga)

APKs-ka rasmiga ah waxaa lagu diyaariyaa:
- `apk/CAFAAS-Passenger.apk` — App-ka shacabka (wuxuu wataa **Direct USSD Auto-PIN** — markuu rakaabku taabto *"Bixi & Gooso Tikidka"* wuxuu si toos ah u garaacayaa `*812*619232487*<qiimaha>#` oo toos u furayaa `"Fadlan Geli PIN-kaaga"`, adigoon lambarka gacanta ku qorin!)
- `apk/CAFAAS-Driver.apk` — App-ka darawalada (`CAFAAS Darawal`)

Si aad ugu tijaabiso mobilkaaga:
1. Soo kici server-ka adigoo ordaya `.\start-cafaas.ps1` (ku xir mobilka iyo kumbiyuutarka isku **Wi-Fi**).
2. Ku rakib (install) `CAFAAS-Passenger.apk` iyo/ama `CAFAAS-Driver.apk` mobilkaaga Android.
3. Haddii IP-ga Wi-Fi-ga kumbiyuutarkaagu isbeddelo, taabo badhanka `Server: http://...` ee shaashadda login-ka (ama Akoonka gudahiisa) oo geli `http://<IP-GAAGA>:4000`.
4. **Sida Lacag-bixinta USSD Auto-PIN u Shaqeyso:**
   - **Android APK (`ACTION_CALL`):** Markuu rakaabku oggolaado *Phone permission* hal mar, app-ku si toos ah ayuu u furayaa `*812*619232487*<amount>#` → *"USSD code running..."* → *"Fadlan Geli PIN-kaaga"* (haddii la diido permission-ka, wuxuu si nabad ah ugu furayaa keypad-ka oo koodku ku diyaar yahay).
   - **Xaqiijinta Otomaatigga ah ee Tikidka:** Ku xir SMS Forwarder app lambarka lacagta qabta (`619232487`) si uu fariimaha `[-EVCPlus-] Waxaad $X ka heshay ...` ugu diro `POST /api/payments/incoming-sms` (ama ku beddel `payment_flow_mode = waafipay_push` gudaha Admin Settings marka aad hesho WaafiPay Merchant API keys).
   - **Admin Control:** Admin-ku wuxuu `http://localhost:4000/admin` -> **Settings** ka beddeli karaa lambarka lacagta lagu dirayo (`payment_receiver_phone`), magaca (`payment_receiver_name`), iyo koodadka USSD (`payment_ussd_templates`).

### 4. Tijaabooyinka Otomaatigga ah (Tests)

```powershell
cd backend
npm run build
npm test
```

*(Dhammaan 5-ta E2E tests way baaseen: driver self-registration + approval, double-booking lock, Badalaad Hore 0% vs 20% & Admin dynamic 15% change, OTP login, automated USSD `*812*619232487*<amount>#` + incoming EVC Plus SMS auto-confirm, SMS outbox, iyo driver-fault 0% cancellation.)*
