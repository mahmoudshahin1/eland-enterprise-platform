# تقرير حالة جزء الإدارة (Admin) والمكتب الفني (Technical Office) + دليل التجربة اليدوية

**الفرع:** `feat/enterprise-admin` (الإصدار `v0.1.2`)  
**البيئة الحيّة المستهدفة للتجربة:** الحاوية الجديدة على **`http://localhost:3861`** المتصلة بقاعدة **`energya_quotation`** (مع بقاء حاوية **`3860`** / `1.0.0-rc8` شغالة بدون أي مساس).

هذا التقرير يلخّص ما يعمل فعليًا الآن في **إدارة المنصة (Administration Hub)** و**المكتب الفني (Technical Office)**، ثم يقدّم **دليل تجربة يدوية خطوة بخطوة** على بورت **`3861`** يشمل: **الأدمن، المكتب الفني (تعيين + مطابقة + رفع فردي + اعتماد)، ومسار المبيعات الكامل `Standard Workflow Quotation`**.

---

## 1) حالة جزء "الأدمن" (Administration Hub)

**المسار في الواجهة:** `http://localhost:3861/internal/administration` (أو `/internal/admin`)  
**المكوّن الرئيسي:** `src/components/internal/AdministrationHub.tsx`  
**الـ APIs الفعّالة:** `/api/admin/*` (`src/server/adminIdentityRoutes.ts`), `/api/admin/platform/*` (`src/server/platformAdminRoutes.ts`), `/api/org/*` (`src/server/orgStructureRoutes.ts`), `/api/admin/customer-users/*`, `/api/v2/workflows/*`.

### أ. الموجود وشغال فعليًا الآن (9 تبويبات كاملة)

1. **`Overview`**: بطاقات KPI مباشرة (`Active users`, `Inactive users`, `Locked accounts`, `Active roles`, `Unassigned users`, `Failed logins 24h`).
2. **`Users`**: بحث، فلاتر (`status`, `role`, `department`, `customerId`)، ترتيب، ترقيم صفحات، إنشاء مستخدم (`POST /api/admin/users`)، تعديل (`PATCH`)، تفعيل/تعطيل، قفل/فك قفل، إعادة تعيين كلمة المرور (`reset-password` مع `resetToken`)، وإدارة أدوار المستخدم.
3. **`Customers`** (`AdministrationCustomersPanel.tsx` -> `CustomerMasterAdminPanel.tsx`): إدارة العملاء، العناوين، جهات الاتصال، قواعد التوصيل، وتصدير Excel.
4. **`Customer users`**: ربط مستخدمي البوابة بالعملاء وإلغاء الربط (`/api/admin/customer-users`).
5. **`Organization`** (`OrganizationAdmin.tsx`): إدارة فرق العمل (`OrgTeam`) ضمن `TECHNICAL_OFFICE` و`SALES` و`COSTING`، مناصب الأعضاء (`MANAGER`, `SUPERVISOR`, `ENGINEER`)، وربط العملاء بالفرق.
6. **`Roles & Permissions`**: استعراض الأدوار الـ 14، إنشاء/تعديل/تفعيل/تعطيل دور، ومصفوفة الصلاحيات الكاملة المجمّعة حسب الـ Module (`PUT /api/admin/roles/:id/permissions`).
7. **`Security summary`**: ملخص الأمان الفعلي من `GET /api/admin/security`.
8. **`Platform settings`**: محرر إعدادات جدول `AdminSetting` في PostgreSQL للمفاتيح الـ 9 المعرّفة في `src/server/platform/settingsRegistry.ts` (`security.autoUnlockMinutes`, `notifications.emailEnabled`, `storage.maxImportBytes`, `storage.maxDocumentBytes`, `workflow.emergencyPublishEnabled`, `workflow.engine.*`).
9. **`Workflow governance`** (`WorkflowAdministrationPanel.tsx`): قوالب `/api/v2/workflows/templates`، محاكاة الانتقالات (`Transition simulator`)، ودورة `Propose -> Approve/Reject -> Publish`.

### ب. ملاحظات ومحدوديات معروفة في جزء الأدمن

1. **إدارة الصلاحيات عبر الدور فقط:** لا توجد شاشة لإعطاء صلاحية منفردة لمستخدم خارج دوره؛ التعديل يتم عبر مصفوفة الدور.
2. **تعطيل بدل الحذف الفعلي:** الأدوار/المستخدمون المرتبطون بسجلات يدعمون `deactivate` و`lock` لحفظ الـ Audit Trail.
3. **بعض واجهات `platformAdminRouter` تعمل كـ API بدون تبويب مستقل في الواجهة:** مثل `/api/admin/platform/jobs`, `/costing/metal-rates`, `/costing/logistics-rules`, `/costing/packing-rules`, `/fields`, `/notifications/rules`, `/reports`.
4. **إعدادات الإيميل الحقيقي:** تعتمد على متغيرات بيئة SMTP (`MAIL_TRANSPORT`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) وتفعيل `notifications.emailEnabled` (عند عدم ضبط SMTP تبقى الرسائل في الـ Outbox).
5. **أزرار `Workflow governance`:** تستخدم `window.prompt` لإدخال التعليق أو سبب الطوارئ.

---

## 2) حالة جزء "المكتب الفني" (Technical Office)

**المسار في الواجهة:** `http://localhost:3861/internal/technical-office` (مع دعم `?tab=my_work|design|release|custom_cables|governance&request=<id>`)  
**المكوّن الرئيسي:** `src/components/internal/TechnicalOffice.tsx`

### أ. الشاشات والميزات الشغالة فعليًا (5 تبويبات)

1. **`My work`** (`TeMyWork.tsx`): بطاقات KPI وطابور العمل المطلوب للمستخدم الحالي (أو الفريق للمشرف `orgMe?.isSupervisor`).
2. **`Design workbench`** (`TeDesignWorkbench.tsx` + `DesignBomMatchingPanel.tsx` + `CustomCableBomForm.tsx`):
   - **تبديل العرض العلوي:** **`Ticket Design`** و **`Uploaded Cables & Matching`**.
   - **في `Ticket Design`:** مواصفات العميل، الرسم المقطعي، الحسابات الهندسية، ثم لوحة **`Uploaded cable matches & single-ticket import`**:
     - **`Suggest matches`** (**Option 1**): مطابقة ضد `DesignBom` وحساب السكور التفصيلي.
     - **`Explain differences` / `Hide differences`**: جدول مقارنة الفروق بين طلب العميل والكابل المرشح.
     - **`Link match`**: ربط المرشح بالتذكرة (`InquiryLineCableMatch`).
     - **`Start from this match`** (**Option 2**): تعبئة نموذج `CustomCableBomForm` تلقائيًا بالمواصفات والقطر والوزن وسطور الـ BOM.
     - **`Upload cable file (single ticket)`** (**Option 3**): رفع `.xlsx` أو `.csv` على تذكرة واحدة عبر `POST /api/custom-cable-requests/:id/ticket-upload` وترويج `DesignBom` بحالة `PENDING_APPROVAL` مباشرة بدون انتظار بوابة Maker-Checker الخاصة بـ Import Center.
   - **نموذج `CustomCableBomForm`:** استكمال `Item Code` والمكونات من `RawMaterialCombobox` -> **`Save cable & BOM`** -> **`Send for approval`** (`mark_cable_created`).
   - **في `Uploaded Cables & Matching`:** كتالوج الكابلات والـ `DesignBom` المرفوعة (`GET /api/custom-cable-requests/design-boms`) مع بحث وفلاتر الحالة وزر `Start from this match`.
3. **`Approval & release`** (`TeApprovalRelease.tsx` — **مخفي عن `TECHNICAL_OFFICE_ENGINEER` ويظهر للمدير/المشرف/الأدمن فقط**): مقارنة مع `Nearest cable` وأزرار **`Approve`** (تنقل التذكرة إلى التكاليف وتعتمد `DesignBom` إلى `APPROVED`) و**`Return to engineer`** و**`Reject`** (تحوّل `DesignBom` المرفوعة للتذكرة إلى `REJECTED`).
4. **`All Requests Queue`** (`CustomCableQueue.tsx` مع `stage="technical_office"`): عرض كل الطلبات، فلاتر الحالة، **`CoworkerFilter`**، التوزيع **`Assign to` / `Take`** (للمشرفين فقط)، الدرج الجانبي، التعليقات الداخلية، ورسائل العميل.
5. **`Governance & KPIs`** (**للمدير/المشرف/الأدمن فقط**): `Engineering mapping` و`BOM governance` و`Ticket KPIs` (للمشرف فقط).

### ب. وضع البيانات الحالي في `energya_quotation`

- **الماستر داتا (سليمة ولم تمس):** `CableMaster = 432`, `DrumMaster = 103`, `RawMaterial = 80`.
- **فريق المكتب الفني مهيأ وجاهز:** فريق **`DEMO-TO`** (`Technical Office — Test team`) مربوط بقسم `TECHNICAL_OFFICE` ويضم `to.manager@energya.local` (`MANAGER`) و`to.engineer@energya.local` (`ENGINEER`)؛ أي أن قائمة **`Assign to`** جاهزة للعمل فورًا.
- **سجل `DesignBom` فارغ حاليًا (`0` صفوف):** لذا تظهر أول نتائج مطابقة بمجرد رفع كابل تجريبي عبر **`Upload cable file (single ticket)`** أو عبر Import Center في `/internal/master-data`.
- **تذاكر قائمة حالية في `energya_quotation`:**
  - `TCR-2026-000002` (`SUBMITTED_TO_TO` — غير معيّنة، جاهزة للتعيين!)
  - `TCR-2026-000001` (`TO_IN_REVIEW`)

---

## 3) دليل التجربة اليدوية الكامل على `http://localhost:3861`

### حسابات الاختبار الجاهزة (`seedTestAccounts.ts` على `energya_quotation`)

> **ملاحظة أمنية:** لا تُكتب كلمة المرور في أي ملف أو تقرير؛ كلمة المرور المشتركة لحسابات `*.energya.local` هي `TEST_ACCOUNTS_PASSWORD` المضبوطة في بيئة الحاوية وتُرسل فقط عبر الإيميل.

| الوظيفة | البريد الإلكتروني / الدخول | الدور (`Role`) | ملاحظات |
|---|---|---|---|
| **Admin** | `admin.test@energya.local` (`admin.test`) | `SYSTEM_ADMINISTRATOR` | كل صلاحيات الإدارة |
| **TO Manager** | `to.manager@energya.local` (`to.manager`) | `TECHNICAL_OFFICE_MANAGER` | `MANAGER` في فريق `DEMO-TO` |
| **TO Engineer** | `to.engineer@energya.local` (`to.engineer`) | `TECHNICAL_OFFICE_ENGINEER` | `ENGINEER` في فريق `DEMO-TO` |
| **Sales Rep** | `sales.rep@energya.local` (`sales.rep`) | `SALES_REPRESENTATIVE` | إنشاء/متابعة عروض المبيعات |
| **Sales Manager** | `sales.manager@energya.local` (`sales.manager`) | `SALES_MANAGER` | اعتماد وإصدار عروض المبيعات |
| **Costing Manager** | `costing.manager@energya.local` (`costing.manager`) | `COSTING_MANAGER` | التسعير واعتماد التكاليف |
| **Standard Customer** | `customer.std@energya.local` (`customer.std`) | `CUSTOMER_USER` (`C-TEST-STD`) | مسار `STANDARD_WORKFLOW` |
| **VIP Customer** | `customer.vip@energya.local` (`customer.vip`) | `CUSTOMER_USER` (`C-ELAND`) | مسار `VIP_FAST_TRACK` |

---

### التجربة 1: مسار Sales — إنشاء واختبار Quotation Standard من الأول للآخر (`C-TEST-STD`)

هذا المسار يثبت دورة الـ **Standard Workflow** لعميل غير VIP (`C-TEST-STD` — `Energya Test Customer (Standard)`):

1. **خطوة العميل أو المبيعات — إنشاء وتقديم الاستعلام (Inquiry):**
   - **إما كعميل Standard:** افتح `http://localhost:3861/login` وسجّل الدخول بـ `customer.std@energya.local` -> انتقل إلى `/customer/inquiries` -> أنشئ استعلامًا جديدًا -> أضف كابل من الكتالوج (من الـ 432 كابل الموجودين) -> أكمل الحقول المطلوبة واضغط **`Submit`**.
   - **أو من داخل المبيعات مباشرة (Sales):** افتح `http://localhost:3861/login` وسجّل الدخول بـ `sales.rep@energya.local` (أو `sales.manager@energya.local`) -> اذهب إلى `http://localhost:3861/internal/quotations` -> اضغط **`New Inquiry`** -> اختر العميل **`C-TEST-STD` (`Energya Test Customer (Standard)`)** -> أضف بند كابل من الكتالوج وحدد الكمية والتاريخ المطلوب -> احفظ ثم اضغط **`Submit`**.
   - **تأكيد المسار:** لأن العميل `STANDARD_WORKFLOW`، الاستعلام ينتقل إلى حالة **`SUBMITTED`** (وليس مسار VIP `Calculate` الفوري)، ويظهر في قائمة المبيعات والتكاليف.
2. **خطوة التسعير وبناء عرض السعر (Costing & V2 Quotation):**
   - افتح الاستعلام نفسه داخل `http://localhost:3861/internal/quotations` (بحساب `sales.manager@energya.local` أو بعد خطوة Costing بحساب `costing.manager@energya.local` على `/internal/costing` عند وجود بنود تحتاج تسعير).
   - في قسم **`V2 quotation actions`** داخل تفاصيل الاستعلام:
     1. اضغط **`Create draft`** لإنشاء مسودة العرض (`Quotation`).
     2. اضغط **`Price`** لتشغيل محرك التسعير وحساب الهوامش.
     3. سجّل الدخول بحساب `costing.manager@energya.local` أو `sales.manager@energya.local` (حسب صلاحية الاعتماد) واضغط **`Approve pricing`**.
     4. بحساب المبيعات (`sales.manager@energya.local` / `sales.rep@energya.local`) اضغط **`Issue`** لإصدار العرض رسميًا (`QUOTED`).
3. **النتيجة المتوقعة:**
   - عند دخول العميل `customer.std@energya.local` إلى `/customer/quotations` يرى العرض المصدر الرسمي جاهزًا للقبول أو المراجعة.

---

### التجربة 2: جزء الأدمن — تعديل صلاحية + مراجعة الفريق (`DEMO-TO`)

1. سجّل الدخول على `http://localhost:3861/login` بحساب **`admin.test@energya.local`**.
2. افتح `http://localhost:3861/internal/administration`.
3. **اختبار الصلاحيات:**
   - افتح تبويب **`Roles & Permissions`** -> اختر مثلاً `TECHNICAL_OFFICE_ENGINEER` -> عدّل أي صلاحية من المصفوفة -> اضغط **`Save permissions`**.
4. **مراجعة فريق المكتب الفني (`Organization`):**
   - افتح تبويب **`Organization`** -> ستجد فريق **`DEMO-TO`** (`Technical Office — Test team`) يضم بالفعل `Test TO Manager` (`MANAGER`) و`Test TO Engineer` (`ENGINEER`)؛ ويمكنك ربط عميل (`C-ELAND` أو `C-TEST-STD`) بالفريق عبر **`Link customer`** إذا أردت حصر الرؤية على الفريق.

---

### التجربة 3: مدير المكتب الفني — تعيين تذكرة لمهندس (`to.manager@energya.local`)

1. سجّل الدخول بحساب **`to.manager@energya.local`** على `http://localhost:3861/login`.
2. افتح `http://localhost:3861/internal/technical-office?tab=custom_cables` (`All Requests Queue`).
3. ستجد التذكرة الحية **`TCR-2026-000002`** بحالة **`SUBMITTED_TO_TO`** (غير معيّنة).
4. في أداة **`Assign to`** على بطاقة `TCR-2026-000002`، اختر **`Test TO Engineer`** (`to.engineer@energya.local`) ونفّذ التعيين.
5. **النتيجة المتوقعة:**
   - تتحول التذكرة إلى **`In review` (`TO_IN_REVIEW`)**.
   - عند الدخول بحساب **`to.engineer@energya.local`** على `http://localhost:3861/internal/technical-office?tab=my_work` ستظهر التذكرة مباشرة مع إشعار في الجرس (وإذا أعيد التعيين لاحقًا يصل إشعار للمهندس السابق وللمهندس الجديد).

---

### التجربة 4: المهندس — الرفع الفردي (Option 3) + المطابقة (Option 1) + التعبئة التلقائية (Option 2) + اعتماد المدير

1. أنشئ ملف CSV صغير على جهازك باسم `test-ticket-cable.csv` (أعمدة `c2_cable` متوافقة مع `fieldCatalog.ts` و`sheetTypeDetector.ts`):
   ```csv
   Material No.,Designation,Type,Status,Family,Cores,Outer Diameter mm,Weight kg/km
   899001,Cu / XLPE/CTS/AWA / PVC 0.6/1 kV 1X16/1.5 mm2 IEC 60502-1,CABLE,Valid,CU,1,18.5,520
   ```
2. سجّل الدخول بحساب **`to.engineer@energya.local`** على `http://localhost:3861/login`.
3. افتح `http://localhost:3861/internal/technical-office?tab=design` واختر **`TCR-2026-000002`**.
4. **الرفع الفردي (Option 3):**
   - في لوحة **`Uploaded cable matches & single-ticket import`**، اضغط **`Upload cable file (single ticket)`** واختر `test-ticket-cable.csv`.
   - يظهر إشعار الترويج المباشر في الـ Batch (تجاوز Maker-Checker الخاص بـ Import Center)، ويظهر الكابل مربوطًا بالتذكرة وبشارة **`PENDING_APPROVAL`** داخل شاشة التبديل العلوية **`Uploaded Cables & Matching`**.
5. **المطابقة + التعبئة التلقائية (Option 1 + Option 2):**
   - في وضع **`Ticket Design`** اضغط **`Suggest matches`** ثم **`Explain differences`** لمراجعة الفروق لكل خاصية.
   - اضغط **`Start from this match`** فتتعبأ حقول `CustomCableBomForm` تلقائيًا (`Material No.`, `Description`, `Outer diameter`, `Weight`, والمواصفات).
   - أدخل **`Item Code`** (مثلاً `ITEM-899001`)، وأضف سطر خامة في الـ BOM (من خامات `energya_quotation` الـ 80)، ثم اضغط **`Save cable & BOM`** وبعدها **`Send for approval`**.
6. **الاعتماد النهائي للمدير (`Approval & release`):**
   - سجّل الخروج وادخل بحساب **`to.manager@energya.local`**.
   - افتح `http://localhost:3861/internal/technical-office?tab=release` -> راجع **`Nearest cable`** -> اضغط **`Approve`** (فتنتقل التذكرة إلى `COSTING_IN_PROGRESS` وتصبح `DesignBom` بحالة **`APPROVED`**؛ أو جرب **`Reject`** على تذكرة تجريبية أخرى لتتحول `DesignBom` إلى **`REJECTED`**).
