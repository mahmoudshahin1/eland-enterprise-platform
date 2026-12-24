import { SALES_REGISTER_TITLE } from '../../domain/salesQuotationNumber';

/**
 * Item 6: words on the commercial register. Inside the company it lists quotations Sales created and
 * customers' (Eland / VIP) inquiries, so it leads with Quotations and its New button makes a quotation.
 * A customer's own register keeps its inquiry wording unchanged.
 */
export interface CommercialListWording {
  title: string;
  subtitle: string;
  newLabel: string;
  openKpi: string;
  searchPlaceholder: string;
  /** Header of the number column (it shows both QUO and INQ numbers inside the company). */
  numberColumn: string | null;
  empty: string;
  emptyHint: string;
}

export function commercialListWording(isCustomer: boolean): CommercialListWording {
  if (isCustomer) {
    return {
      title: 'My Inquiries',
      subtitle: 'Track and manage all your commercial inquiries',
      newLabel: 'New Inquiry',
      openKpi: 'Open Inquiries',
      searchPlaceholder: 'Search by inquiry no., ref, project, customer…',
      numberColumn: null,
      empty: 'No inquiries found.',
      emptyHint: 'Create your first commercial inquiry to get started.',
    };
  }
  return {
    title: SALES_REGISTER_TITLE,
    subtitle: 'Every quotation Sales made and every customer inquiry, in one register',
    newLabel: 'New Quotation',
    openKpi: 'Open',
    searchPlaceholder: 'Search by number (old INQ numbers too), ref, project, customer…',
    numberColumn: 'Number',
    empty: 'No quotations or inquiries found.',
    emptyHint: 'Create your first quotation to get started.',
  };
}
