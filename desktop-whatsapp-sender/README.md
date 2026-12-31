# CAFAAS Desktop Auto-Sender (WhatsApp & Email OTP)

App yar oo Windows kombiyuutarkaaga ka shaqeeya oo si **otomaatig ah ($0/bil, xad la'aan)** u dira:
1. **WhatsApp OTP** — adigoon Green API Free xadkiisa 3-da chat ku xirnayn (QR code hal mar la scan-gareeyo).
2. **Email OTP** — Gmail / SMTP local ah (sirtaadu kombiyuutarkaaga kama baxdo).

## Sida Loo Isticmaalo (3 Tallaabo)

1. **Double-click** ku samee `Start-CAFAAS-Sender.bat` — waxaa furmaya daaqadda **CAFAAS Desktop Auto-Sender**.
2. **Ku xir Server-ka:** Geli lambarkaaga Admin-ka iyo furaha sirta ah (`https://cafaas-api.onrender.com`).
   - Haddii aad rabto in WhatsApp-ku ka baxo kombiyuutarkan si xad la'aan ah, gudaha **Admin Panel → Settings** ka dhig `whatsapp_mode = admin_queue`.
3. **WhatsApp & Email:**
   - **WhatsApp:** Fur WhatsApp → *Linked Devices* → *Link a Device* → scan garee QR code-ka daaqadda.
   - **Email (Gmail):** Tag `myaccount.google.com/apppasswords` (shid 2-Step Verification), abuur **16-xaraf App Password**, geli SMTP Host `smtp.gmail.com`, Port `465`, Gmail-kaaga iyo App Password-ka, kadibna taabo **Kaydi**.

## Amniga & Xusuusin Muhiim ah
- `config.json` iyo `auth_info/` waxay ku kaydsan yihiin kombiyuutarkaaga oo kaliya (`.gitignore` ayaa ka ilaaliya Git). Ha la wadaagin cid kale.
- Server-ku wuxuu ku xiran yahay `127.0.0.1:4555` kaliya (qof kale internet-ka kama gali karo).
- **Koodadka OTP** si otomaatig ah ayaa looga qariyaa server-ka iyo logs-ka marka la diro.
- Kombiyuutarku waa inuu shidan yahay oo internet leeyahay si WhatsApp OTP u baxo. (Haddii aad rabto **Email OTP 24/7** xitaa PC-gu markuu dansan yahay, ku dar `RESEND_API_KEY` / `BREVO_API_KEY` / `SMTP_*` gudaha Render Environment).
- **Digniin:** Habka QR-linked WhatsApp (`Baileys`) ma aha API rasmi ah oo Meta; ha u isticmaalin spam ama diris xad-dhaaf ah. Xawaaraha default-ka ahi waa 3s hakad & ugu badnaan 15 fariin/daqiiqo si looga fogaado xayiraadda lambarka.
