/** A VIP customer's requests, as a condition: they keep their own rules and are not limited by region. */
import type { Prisma } from '@prisma/client';

export const VIP_INQUIRY_WHERE: Prisma.CommercialInquiryWhereInput = {
  OR: [
    { commercialMetadata: { path: ['inquiryProcessCode'], equals: 'VIP_FAST_TRACK' } },
    { customerMaster: { is: { defaultInquiryProcessCode: 'VIP_FAST_TRACK' } } },
    { customerMaster: { is: { defaultInquiryProcessCode: null, classification: { is: { defaultInquiryProcessCode: 'VIP_FAST_TRACK' } } } } },
    { customerMaster: { is: { defaultInquiryProcessCode: null, segment: { is: { defaultInquiryProcessCode: 'VIP_FAST_TRACK' } } } } },
    { customerMaster: { is: { defaultInquiryProcessCode: null, customerGroup: { is: { defaultInquiryProcessCode: 'VIP_FAST_TRACK' } } } } },
  ],
};
