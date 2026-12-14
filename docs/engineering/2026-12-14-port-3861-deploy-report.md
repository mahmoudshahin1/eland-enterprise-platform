# تقرير تشغيل ونشر النسخة التجريبية على بورت `3861` (`v0.1.2`)

**التاريخ:** 2026-12-14  
**الفرع:** `feat/enterprise-admin`  
**الحاوية الجديدة:** `energya-quotation-v012-3861` (`energya-quotation:0.1.2`)  
**الرابط الحي للتجربة:** `http://localhost:3861`

---

## 1) حالة التشغيل والبورتات

| الخدمة / الحاوية | الصورة | البورت | الحالة | ملاحظات |
|---|---|---|---|---|
| **`energya-quotation-v012-3861`** | `energya-quotation:0.1.2` | `http://localhost:3861` | **شغالة (`/api/health` -> `ok: true`, HTTP `200`)** | متصلة بقاعدة `energya_quotation` |
| **`energya-quotation-app`** | `energya-quotation:1.0.0-rc8` | `http://localhost:3860` | **شغالة ولم تُلمس نهائيًا (`Up 39+ hours`)** | النسخة السابقة كما هي |
| **`energya-quotation-db`** | `postgres:18-alpine` | `127.0.0.1:5434` | **شغالة (`healthy`)** | قاعدة `energya_quotation` |
| **`energya-quotation-worker`** | `energya-quotation:import-center-rc1` | داخلي `3847/tcp` | **شغالة ولم تُلمس** | عامل الخلفية |

---

## 2) التحقق من الإصدار والكوميت (`git rev-parse HEAD`)

- **إصدار التطبيق داخل حاوية `3861` (`package.json`):** `0.1.2` (`APP_VERSION=0.1.2`)
- **الكوميت المبني منه الإيمدج على `3861` (`APP_GIT_COMMIT`):** `85493d8d580c0586797889b4ca83caad8287f4d1` (التاج `v0.1.2`)

---

## 3) قاعدة البيانات (`energya_quotation`) والحسابات الجاهزة

1. **النسخة الاحتياطية قبل التعديل:** `docker/backups/energya_quotation_pre_3861_20261214-085911.dump` (حجم `1,922,096` بايت).
2. **الترحيل الإضافي (`prisma migrate deploy`):** تم تطبيق `20261214110000_inquiry_line_cable_match` بنجاح بعد مراجعته وتأكيد كونه إضافيًا بالكامل.
3. **عدم تغيّر الماستر داتا (قبل وبعد):**
   - `CableMaster`: `432` (كما هي)
   - `DrumMaster`: `103` (كما هي)
   - `RawMaterial`: `80` (كما هي)
4. **فريق المكتب الفني (`OrgTeam`):**
   - الفريق `DEMO-TO` (`Technical Office — Test team`, قسم `TECHNICAL_OFFICE`) نشط ويضم `to.manager@energya.local` (`MANAGER`) و`to.engineer@energya.local` (`ENGINEER`).
5. **فحص تسجيل الدخول الحي على `http://localhost:3861/api/auth/login`:**
   - تم التحقق بنجاح (`200 OK`, صدور JWT) للحسابات التالية (بدون كتابة أي كلمة مرور):
     - `admin.test@energya.local` (`SYSTEM_ADMINISTRATOR`)
     - `to.manager@energya.local` (`TECHNICAL_OFFICE_MANAGER`)
     - `to.engineer@energya.local` (`TECHNICAL_OFFICE_ENGINEER`)
     - `sales.rep@energya.local` (`SALES_REPRESENTATIVE`)
     - `customer.std@energya.local` (`CUSTOMER_USER` — `C-TEST-STD`)

---

## 4) حالة الإيميل الحقيقي (`MAIL_TRANSPORT`)

- **الحالة الحالية:** **مؤجل (`[email] OFF`)**.
- **بريد المستلم المستهدف:** `mahmoudshahen658@gmail.com`.
- **سبب التأجيل:** لا توجد حاليًا إعدادات خادم إرسال (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) ولا `MAIL_TRANSPORT=outlook` + `MAIL_BRIDGE_TOKEN` في البيئة المحلية أو بيئة الحاوية؛ لذلك تظل الإشعارات مخزنة داخل `EmailOutbox` إلى أن يتم تزويد إعدادات الـ SMTP وتشغيل الإرسال وإرسال كلمة مرور حسابات الاختبار على `mahmoudshahen658@gmail.com` دون كتابتها في أي ملف.

---

## 5) روابط وخطوات التجربة السريعة

- **بوابة الدخول الموحدة:** `http://localhost:3861/login`
- **إدارة المنصة (Admin):** `http://localhost:3861/internal/administration` (`admin.test@energya.local`)
- **المكتب الفني (TO Manager / Engineer):** `http://localhost:3861/internal/technical-office` (`to.manager@energya.local` / `to.engineer@energya.local`)
- **عروض أسعار المبيعات (`Standard Workflow`):** `http://localhost:3861/internal/quotations` (`sales.rep@energya.local` / `sales.manager@energya.local` مع العميل `C-TEST-STD`)
- **الدليل التفصيلي الكامل خطوة بخطوة:** راجع [admin-and-technical-office-status.md](file:///c:/Users/mahmoud.mohamed/Downloads/eland-enterprise-platform/docs/engineering/admin-and-technical-office-status.md).
