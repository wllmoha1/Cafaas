# CAFAAS — Any-Network Reliability Guide (Somali)

System-ka CAFAAS hadda wuxuu leeyahay ilaalin shabakad oo buuxda (**multi-network resilience**):

## Waxa ku dhex jira koodka (oo shaqeynaya hadda)
1. **Mobile Apps (`cafaas_core`):**
   - **HTTP Keep-Alive connection pool** — xiriirka TLS dib looma furo codsi kasta (aad uga dhakhso badan 3G/4G-ga Soomaaliya).
   - **Automatic Retry + Backoff** — codsiyada `GET` iyo kuwo aan khatar lahayn (sida `login`/`config`) si otomaatig ah ayay 3 jeer u tijaabiyaan haddii DNS/Wi-Fi/Mobile Data hal ilbiriqsi go'o ama server-ku soo celiyo `502`/`503`/`504`.
   - **Zero Duplicate Bookings:** Codsiyada lacagta/tikidka (`book`, `rebook`, `payments`) marnaba laba jeer laguma celiyo si otomaatig ah.
   - **Automatic Failover URLs:** Haddii aad dhisato server labaad oo kayd ah, ku dar build-time:
     ```text
     --dart-define=API_URL=https://api.cafaas.so --dart-define=FALLBACK_API_URLS=https://cafaas-api.onrender.com
     ```
   - **Warm-up:** App-ku marka la furo wuxuu si aamusnaan ah u toosiyaa server-ka (`/api/ping`).
2. **Admin Web (`admin-web`):** `45s` timeout + automatic retry `GET` ah oo fariimo Soomaali ah oo cad leh.
3. **Desktop Auto-Sender (`desktop-whatsapp-sender`):**
   - Exponential reconnect backoff (`3s -> 6s -> 12s -> 25s -> 30s`) markii DNS/Wi-Fi go'o.
   - `serverFetch` automatic retry + optional `fallbackServerUrls` gudaha `config.json`.
   - `formatFromAddress()` oo saxa haddii magaca diraha (`CAFAAS`) oo keliya la qoro.
4. **Backend (`backend/src/server.ts`):**
   - `trust proxy`, `keepAliveTimeout = 65s`, `headersTimeout = 66s`, `GET /api/ping`, `Cache-Control: no-store`, iyo graceful shutdown (`SIGTERM`/`SIGINT`).

## 3 Tallaabo oo Cloud ah (si aan Render Free u seexan oo ISP kasta u furo)
1. **Ka hortag seexashada Render Free (bilaash, 2 daqiiqo):**
   - Samey akoon bilaash ah **`uptimerobot.com`** → Ku dar monitor `HTTP(s)` → URL: `https://cafaas-api.onrender.com/api/ping` → Interval: **5 minutes**.
2. **Custom Domain + Cloudflare Proxy (xal u ah ISP-yada diida `*.onrender.com`):**
   - Ku xir domain sida `api.cafaas.so` Cloudflare (Orange Cloud proxy **ON**), kadibna u tilmaan server-kaaga (Render, Fly.io, ama Railway). Dhammaan shirkadaha internet-ka (Hormuud, Somnet, Telesom, Golis, Wi-Fi) si nadiif ah ayay u furaan Cloudflare Anycast.
3. **Host aan seexanayn oo u dhow Soomaaliya (Europe — `fra` Frankfurt):**
   - Isla `Dockerfile`-ka waxaa lagu geyn karaa **Fly.io** (`fly.toml` waa diyaar, disk joogto ah `/app/data`) ama **Railway** (`railway.json` waa diyaar). Markaas waxaa laga badbaadayaa outage-yada `onrender.com` iyo seexashada Free tier-ka.
