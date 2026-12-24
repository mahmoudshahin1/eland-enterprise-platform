# تقرير تسليم Eland Enterprise Platform

تاريخ التقرير: 2026-12-12

## الحالة التشغيلية

- التطبيق الداخلي: http://localhost:3860
- الرابط الخارجي الحالي: https://upstart-acetone-unplowed.ngrok-free.dev
- قاعدة البيانات: PostgreSQL محلي داخل Docker على المنفذ 5434، وتعمل مع Prisma.
- فحص الصحة الداخلي والخارجي: HTTP 200 عند آخر تحقق.
- التطبيق والـ worker وngrok يعملون حاليًا؛ تم تشغيل النفق بنفس الرابط السابق.
- مسار إعدادات الإدارة الصحيح هو `/api/admin/platform/settings`؛ بدون جلسة يعيد `401 UNAUTHORIZED`، وليس `404 API route not found`.

## ما تم تنفيذه

- Worker مستقل للـ BackgroundJob مع leases وheartbeat وretry وreaper وإيقاف graceful.
- نقل email outbox إلى worker.
- ترقيم transaction-bound مع سياسة Cairo وإزالة fallback العشوائي في مسارات الإنتاج.
- Customer branding، صلاحيات customer portal، وعزل catalog على مستوى الخادم.
- Import rollback/provenance/security وتقارير التصدير.
- Server-side master-data quality وPlatform Settings.
- Workflow validator، publication lifecycle، two-person approval، emergency publication، وidempotency.
- Unified notification gateway وتحويل مفاتيح workflow لكل flow.
- StoredFile وعملية نقل المرفقات؛ آخر تحقق نقل 5 مرفقات بنجاح.
- Costing governance: UOM، FX context، حفظ وزن الكابل في V2، وlineage fixtures.
- إصلاح fixtures الخاصة بالـ catalog وcommercial pricing وcosting.
- إضافة runner مستقل لكل test file مع watchdog على مستوى الملف.
- إضافة prerequisite Country `EG` لاختبارات Shipping.
- إصلاح استدعاءات Platform Settings في واجهة الإدارة لتطابق مسار الـ router الفعلي.
- إصلاح fixtures القديمة التي كانت تختبر مسارات/بيانات قبل حوكمة Version A وV2، مع الحفاظ على assertions الخاصة بالأمان وعدم تسريب بيانات التكلفة.

## آخر commits مرفوعة

- `2093c88` test: align regression fixtures with governed workflows
- `1dacba6` fix(admin): align platform settings API routes
- `5ebac7f` test(shipping): seed country prerequisite
- `2edcd93` test: run registered suites with per-file watchdog
- `f86fc0e` fix(costing): enforce price UOM and preserve cable weight

## أدلة الاختبار الأخيرة

- Build production نجح: Vite، server bundle، وworker bundle.
- Design check نجح، و`git diff --check` بلا أخطاء نصية.
- Full regression النهائي: `313 files; failed 0`.
- اختبارات Commercial Offer/PDF: `5/5`، واختبارات Decision 5: `2/2`.
- Increment 12 Pricing: `21/21` ناجحة.
- Container Study B1: `14/14` ناجحة.
- Container Study B2: `11/11` ناجحة.
- Container Study B3: `8/8` ناجحة.
- Container Study B4-C وB4-D وDfb وDfc وDfd وDfe وDff: نجحت الملفات التي وصل إليها التشغيل.
- رسائل البريد في بيئة الاختبار تُحفظ في outbox لأن SMTP/Outlook غير مضبوط؛ هذا متوقع ولا يفشل إصدار المستندات.
- health الداخلي والخارجي كلاهما `200` مع PostgreSQL وPrisma، وngrok يشير إلى `http://localhost:3860`.

## المتبقي التشغيلي

1. ضبط مزود البريد (`MAIL_TRANSPORT` وبيانات SMTP/Outlook) إذا كان الإرسال الخارجي مطلوبًا؛ النظام يعمل حاليًا بنمط outbox الآمن.
2. تشغيل `npm run lint` كفحص TypeScript مستقل عند الحاجة؛ الـ full regression وproduction build وdesign check ناجحة.
3. عند نشر نسخة جديدة، استخدم `npm run start:migrate` مع متغيرات البيئة، ثم شغّل العامل والنفق حسب بيئة النشر.

## ملاحظات المتابعة

- الفرع الحالي: `feat/enterprise-admin`.
- آخر commit مرفوع: `2093c88`.
- لا تستخدم ملف `.env` من الأرشيف؛ تم استبعاده عمدًا لحماية الأسرار. يجب ضبط `DATABASE_URL` و`DATABASE_URL_UNPOOLED` عند التشغيل.
- لا يتم إيقاف النفق عند استكمال العمل في محادثة جديدة؛ استخدم الرابط الخارجي أعلاه وتحقق من `/api/health` أولًا.
