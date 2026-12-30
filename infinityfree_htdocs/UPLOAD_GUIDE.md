# CAFAAS — Hagaha Upload-ka InfinityFree (`cafaas.page.gd`)

Galkan (`infinityfree_htdocs/`) wuxuu diyaar u yahay inaad toos ugu shubto **InfinityFree (`if0_43548325` / `cafaas.page.gd`)**.

## Tallaabada 1: Abuur MySQL Database & Import `database.sql`
1. Fur **InfinityFree Dashboard** -> **MySQL Databases**.
2. Abuur database cusub (tusaale: `cafaas`) — magaca buuxa wuxuu noqonayaa mid la mid ah **`if0_43548325_cafaas`**.
3. Qor **MySQL Hostname** (`sqlXXX.infinityfree.com`), **Database Name**, **Username** (`if0_43548325`), iyo **Password** (hosting account password-ka).
4. Fur **phpMyAdmin** -> dooro database-kaaga -> taabo **Import** -> dooro faylka **`database.sql`** -> taabo **Go**.

## Tallaabada 2: Ku Buuxi Xogta Database-ka gudaha `api/config.php`
Fur [api/config.php](api/config.php) oo beddel:
- `'db_host' => 'sqlXXX.infinityfree.com'`
- `'db_name' => 'if0_43548325_cafaas'`
- `'db_user' => 'if0_43548325'`
- `'db_pass' => 'PASSWORD-KAAGA'`
- Sidoo kale beddel `'jwt_secret'` iyo `'webhook_secret'`.

## Tallaabada 3: Upload Faylasha `htdocs/`
1. Fur **File Manager** gudaha InfinityFree -> gal galka **`htdocs/`**.
2. Upload dhammaan waxa ku jira `infinityfree_htdocs/` (ama upload `cafaas-infinityfree-upload.zip` oo *extract* garee):
   - `.htaccess`
   - `index.html`
   - `api/` (`config.php`, `helpers.php`, `services.php`, `index.php`)
   - `admin/` (Admin Web Control Panel)
   - `brand/` (Loogada CAFAAS)
   *(Ha gelin `database.sql` online — ama haddii aad geliso, `.htaccess` wuu xayirayaa in HTTP laga furo.)*

## Tallaabada 4: Xaqiiji inuu Shaqeynayo
- **Bogga Hore:** `https://cafaas.page.gd/`
- **Admin Panel:** `https://cafaas.page.gd/admin/` (`+252610000001` / `CafaasAdmin2026!`)
- **API Health:** `https://cafaas.page.gd/api/health`
- **API Config:** `https://cafaas.page.gd/api/config`

## Lacag-bixinta Multi-Carrier (Hormuud `*712*`, Somnet `*812*`, ZAAD `*880*`, Sahal `*883*`, eDahab `*110*`)
- App-ka **CAFAAS** si otomaatig ah ayuu u aqoonsadaa shirkadda lambarka (`61`/`77` → Hormuud EVC Plus `*712*`, `68`/`66` → Somnet `*812*`, `63` → ZAAD `*880*`, `90` → Sahal `*883*`, `62`/`65` → eDahab `*110*`).
- Admin-ku wuxuu `https://cafaas.page.gd/admin/` -> **Settings** ka beddeli karaa:
  - `payment_receiver_phone` (default `619232487`)
  - `payment_receiver_name` (default `CAFAAS`)
  - `payment_ussd_templates` (dhammaan koodadka shirkadaha)
  - `payment_flow_mode` (`ussd_direct` = shaashadda madow ee PIN-ka toos u fur; `waafipay_push` = telecom PIN push toos ah oo Android & iOS ah; `sandbox` = xaqiijin degdeg ah)

> [!WARNING]
> **Xusuusin muhiim ah oo ku saabsan InfinityFree Free Hosting & APK Downloads:**
> - Hosting-ka bilaashka ah ee InfinityFree wuxuu saaraa *browser JavaScript security check* (`aes.js` / `__test` cookie) kaasoo xayira codsiyada API-ga ee ka imaanaya **mobile apps (Flutter APK)** iyo **webhook-yada SMS/WaafiPay** (inkastoo web browser-ku caadi u furayo `/admin/` iyo bogga hore).
> - Sababtaas darteed, marka app-yada CAFAAS la xiro **hal server oo keliya (`https://cafaas.page.gd`)**, waxay si dhammaystiran u shaqeynayaan marka `cafaas.page.gd` la geeyo host aan lahayn `aes.js` (tusaale: InfinityFree Premium/iFastNet, Hostinger, Namecheap, ama DNS-ka `cafaas.page.gd` oo lagu xiro Render/Railway/VPS).
> - **APK Download Links:** InfinityFree Free wuxuu leeyahay xad ah **10 MB faylkiiba**, sidaas darteed APK-yada waaweyn ku shub GitHub Releases / Google Drive / VPS, kadibna link-yada tooska ah geli gudaha **Admin Panel → Settings → `passenger_apk_url` & `driver_apk_url`**. Bogga hore (`index.html`) si otomaatig ah ayuu u soo bandhigayaa!
