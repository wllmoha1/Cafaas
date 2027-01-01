// CAFAAS — 24/7 Free Gmail Email OTP Webhook (Google Apps Script)
// 1. Tag https://script.google.com (adigoo ku jira faasmarket2026@gmail.com)
// 2. New project -> tirtir koodka hore -> ku dheji koodkan oo dhan
// 3. Beddel SECRET_TOKEN oo ka dhig eray sir ah oo dheer (isla qiimaha ku dar Railway: EMAIL_WEBHOOK_SECRET)
// 4. Deploy -> New deployment -> Web app:
//    - Execute as: Me
//    - Who has access: Anyone
// 5. Koobi garee Web app URL -> ku dar Railway Variables:
//    - EMAIL_MODE = webhook
//    - EMAIL_WEBHOOK_URL = <URL-ka Web app>
//    - EMAIL_WEBHOOK_SECRET = <isla eraygii SECRET_TOKEN>
//    - EMAIL_FROM = CAFAAS <faasmarket2026@gmail.com>
// Free Gmail quota: 100 email recipients/day, HTTPS port 443 (Railway ma xiro!).

var SECRET_TOKEN = 'CHANGE_THIS_TO_A_LONG_SECRET_TOKEN';

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents || '{}');
    if (!SECRET_TOKEN || data.secret !== SECRET_TOKEN) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (!data.to || !data.subject) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: 'Missing to or subject' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    MailApp.sendEmail({
      to: String(data.to).trim(),
      subject: String(data.subject),
      body: String(data.text || ''),
      htmlBody: data.html ? String(data.html) : undefined,
      name: String(data.fromName || 'CAFAAS'),
    });
    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        id: 'GAS-' + new Date().getTime(),
        remaining: MailApp.getRemainingDailyQuota(),
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
