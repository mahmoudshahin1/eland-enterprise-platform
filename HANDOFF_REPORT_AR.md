# تقرير تسليم Eland Enterprise Platform

تاريخ التقرير: 2026-12-11

## الحالة التشغيلية

- التطبيق الداخلي: http://localhost:3860
- الرابط الخارجي الحالي: https://upstart-acetone-unplowed.ngrok-free.dev
- قاعدة البيانات: PostgreSQL محلي داخل Docker على المنفذ 5434، وتعمل مع Prisma.
- فحص الصحة الداخلي والخارجي: HTTP 200 عند آخر تحقق.
- تم ترك التطبيق والـ worker وngrok يعملون. تم إيقاف regression فقط.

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

## آخر commits مرفوعة

- `5ebac7f` test(shipping): seed country prerequisite
- `2edcd93` test: run registered suites with per-file watchdog
- `f71193f` test(costing): align governed FX and pricing fixtures
- `f86fc0e` fix(costing): enforce price UOM and preserve cable weight
- `6cb350e` test(catalog): align fixtures with production isolation

## أدلة الاختبار الأخيرة

- Build production نجح.
- Increment 12 Pricing: `21/21` ناجحة.
- Container Study B1: `14/14` ناجحة.
- Container Study B2: `11/11` ناجحة.
- Container Study B3: `8/8` ناجحة.
- Container Study B4-C وB4-D وDfb وDfc وDfd وDfe وDff: نجحت الملفات التي وصل إليها التشغيل.
- الـ regression الكامل القديم: 2174 اختبارًا، 2074 نجاح، 26 فشل، 70 إلغاء بسبب watchdog القديم 5 ثوانٍ.
- تم تشغيل regression جديد بالـ runner المحسن، ثم أوقفه المالك عند أول فرصة لتجهيز هذا التسليم؛ لذلك لا توجد نتيجة نهائية كاملة للـ runner الجديد بعد.

## المتبقي في الخطة

1. إكمال regression الجديد وجمع قائمة failures النهائية بعد watchdog الجديد.
2. إصلاح fixtures/صلاحيات customer التي ظهرت كـ 403 بدل 200 في V2 portal/search.
3. مراجعة `workflowRuntime.test.ts` و`standardWorkflowOrchestrator.test.ts` بعد ظهور failures في hooks/fixtures.
4. إعادة اختبار B4-B بعد seed Country EG.
5. إكمال parity/golden transcripts لكل VIP وStandard وcustom-cable actions وorder release.
6. تشغيل performance/security/browser checks المطلوبة في الخطة، ومراجعة `npm run lint` و`npm run check:design`.
7. استكمال documentation/deployment/backup evidence ورفع أي إصلاحات جديدة على `feat/enterprise-admin`.

## ملاحظات المتابعة

- الفرع الحالي: `feat/enterprise-admin`.
- لا تستخدم ملف `.env` من الأرشيف؛ تم استبعاده عمدًا لحماية الأسرار. يجب ضبط `DATABASE_URL` و`DATABASE_URL_UNPOOLED` عند التشغيل.
- لا يتم إيقاف النفق عند استكمال العمل في محادثة جديدة؛ استخدم الرابط الخارجي أعلاه وتحقق من `/api/health` أولًا.
