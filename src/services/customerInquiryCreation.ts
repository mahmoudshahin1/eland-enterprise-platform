import { createCommercialInquiry, type CommercialInquiryDto } from './commercialInquiryApiService';

type InquiryCreator = Pick<{ companyName?: string | null; fullName?: string | null }, 'companyName' | 'fullName'>;

/**
 * Creates the draft inquiry shown in the Inquiry Builder (`/customer/inquiries/:id`).
 * Shared by Customer Home ("New Inquiry" quick action) and the inquiry list so both
 * start the same single, standard journey.
 */
export async function createCustomerInquiry(
  token: string,
  user: InquiryCreator | null | undefined,
  create: typeof createCommercialInquiry = createCommercialInquiry
): Promise<CommercialInquiryDto> {
  return create(token, {
    customerName: user?.companyName || user?.fullName || undefined,
    contactPerson: user?.fullName || undefined,
    projectName: 'Customer Cable Inquiry',
    currency: 'USD',
    notes: 'Created from customer inquiry workspace.',
  });
}
