import type { Prisma } from '@prisma/client';
import { DEPARTMENTS_THAT_ADD_NO_REQUEST } from '../domain/customerRequest';

type Reader = Pick<Prisma.TransactionClient, 'commercialInquiryAttachment'>;

const REQUEST_FILE: Prisma.CommercialInquiryAttachmentWhereInput = {
  OR: [{ uploadedByDepartment: null }, { uploadedByDepartment: { notIn: [...DEPARTMENTS_THAT_ADD_NO_REQUEST] } }],
};

/** Files that carry the customer's request on this version (the server side of isCustomerRequestFile). */
export function countRequestFiles(db: Reader, inquiryId: string): Promise<number> {
  return db.commercialInquiryAttachment.count({ where: { inquiryId, ...REQUEST_FILE } });
}
