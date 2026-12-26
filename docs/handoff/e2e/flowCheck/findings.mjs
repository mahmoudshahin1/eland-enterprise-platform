// What the flow check found in the application, in the owner's words. A check that differs for one of these reasons is
// shown as "known" and does not fail the run. When the application is fixed, take the entry out: the check is strict
// again, because lib.mjs accepts a known difference only while its finding is listed here. `in: 'data'`: seen while the
// data is entered, not in a scenario. `sometimes`: does not happen in every run.
export const FINDINGS = {
  F2: { level: 'high', title: 'المكتب الفني يقدر يبعت أطوال الكوستنج هيرفضها', what: 'شاشة الدرامات قالت للمهندس إن الدرام ياخد لحد 3,060 متر واختارت قطعة 3,030، والكوستنج رفضها لأن في حد إنتاج مكتوب في الكود (هنا 2,500 متر) والمهندس مش شايفه.', fix: 'نفس الحد يظهر ويتطبق في شاشة الدرامات، بعد ما تأكدوا أرقام الحدود: 1,500 و2,500 و4,000 و6,000 متر حسب الكابل.' },
  F10: { level: 'high', title: 'الشحن مكتوب صفر في عرض التصدير', what: 'عميل التصدير شروطه DAP يعني الشحن علينا، وأسعار الشحن متسجلة، والـ container study طلّع 4 containers. ومع كده ملف العرض اللي بيروح للعميل كاتب Shipping (DAP) = 0.00، ومفيش أي تنبيه.', fix: 'محتاج قرار: الشحن يدخل في سعر الكابل، ولا يتكتب سطر لوحده في العرض؟ ولحد ما يتحدد، السيستم ينبّه إن الشحن ناقص.' },
  F3: { level: 'medium', title: 'هالك القطع محسوب مرة واحدة مهما كان عدد الدرامات', what: 'الشاشة بتقول "أمتار بتضيع في كل قطعة"، والحساب بيعدّها مرة واحدة للسطر كله. الفرق صغير في التجربة، وبيكبر مع عدد الدرامات.', fix: 'محتاج قرار: يتضرب في عدد القطع، ولا ده اللي بتحسبوه فعلًا؟' },
  F8: { level: 'medium', title: 'السيلز شايف إجمالي تكلفة الكابل', what: 'خانة Value في Files & cables عند السيلز فيها تكلفة الكابل كاملة. تفاصيل التكلفة مستخبية زي ما اتفقنا، بس الإجمالي ظاهر.', fix: 'محتاج قرار: الإجمالي يستخبى، ولا الخانة تبقى سعر البيع؟' },
  F7: { level: 'low', title: 'غلطة داخلية في المتصفح بعد قفل الـ 3D', what: 'لما المهندس يفتح الـ container study ويرجع لتاب الكابلات، المتصفح بيسجل غلطة. الصفحة بتكمل عادي.', fix: 'تتصلح في خطوة التنضيف بتاعة الشاشة دي.' },
};
/** What a person asks for and this run does not press. */
export const NOT_COVERED = ['طلبات الـ VIP', 'الطلب المستعجل (Urgent)', 'الـ Lagging والبالتات (Packing)', 'رد العميل من بوابة العملاء', 'الإشعارات جوه السيستم (الجرس)', 'ملف PDF أو صورة من العميل بدل الإكسيل', 'سؤال للكوستنج من غير ترجيع', 'أقل مارجن وحد خصم خاص بالقاعدة', 'هالك من طول الدرام', 'ترتيب الـ containers بالإيد', 'التصدير لأفريقيا', 'الكابلات والأسعار الحقيقية'];
