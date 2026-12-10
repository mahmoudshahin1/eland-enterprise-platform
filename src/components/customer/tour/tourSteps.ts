import type { CustomerTourPageKey, CustomerTourTier } from '../../../domain/customerTour';

export type CustomerTourStepDef = {
  element: string;
  title: string;
  description: string;
  /** When true, step is only included if the element is visible (e.g. Approve). */
  optional?: boolean;
};

type TierSteps = Record<CustomerTourTier, CustomerTourStepDef[]>;

/**
 * Step configs keyed by page and tier. Standard steps are stubs for later;
 * Standard auto-tour and Guide stay off for now.
 */
export const CUSTOMER_TOUR_STEPS: Record<CustomerTourPageKey, TierSteps> = {
  home: {
    vip: [
      {
        element: '[data-tour="customer-home-welcome"]',
        title: 'Welcome',
        description:
          'Welcome to Energya Quotation. This quick tour shows you how to get a price and place an order. You can replay it anytime from the Guide button.',
      },
      {
        element: '[data-tour="nav-products"]',
        title: 'Products',
        description: "Browse Energya's approved cables and add them straight to an inquiry.",
      },
      {
        element: '[data-tour="nav-inquiries"]',
        title: 'Inquiries',
        description: 'All your requests live here: new inquiries, prices, and quotations waiting for your approval.',
      },
      {
        element: '[data-tour="nav-sales-orders"]',
        title: 'Sales Orders',
        description: "After you approve a quotation, your order appears here until Energya confirms it.",
        optional: true,
      },
      {
        element: '[data-tour="tour-guide"]',
        title: 'Guide',
        description: 'Click here anytime to see this tour again.',
      },
    ],
    standard: [],
  },
  products: {
    vip: [
      {
        element: '[data-tour="products-search"]',
        title: 'Search',
        description: 'Search by material number or cable description.',
      },
      {
        element: '[data-tour="products-add-cart"]',
        title: 'Add to Cart',
        description: 'Collect cables in the cart, then send them to a new or existing inquiry. Open View for details and Add to Inquiry.',
        optional: true,
      },
    ],
    standard: [],
  },
  inquiry: {
    vip: [
      {
        element: '[data-tour="inquiry-header-cards"]',
        title: 'Order details',
        description: 'Your order details. Fill in the destination and Incoterm before you calculate.',
      },
      {
        element: '[data-tour="inquiry-metal-prices"]',
        title: 'Metal prices',
        description:
          'Prefilled with the latest LME price (date shown). As a VIP customer you can enter your own agreed price, and the calculation will use it.',
      },
      {
        element: '[data-tour="inquiry-lines-item-code"]',
        title: 'Item Code',
        description: 'Each line is one cable, identified by its Item Code.',
      },
      {
        element: '[data-tour="inquiry-line-length"]',
        title: 'Length',
        description: 'Enter the total length you need. No need to plan drums: Calculate splits it onto drums automatically.',
      },
      {
        element: '[data-tour="inquiry-add-cable"]',
        title: 'Add Cable Line',
        description:
          "Add a cable: pick an approved cable from the catalog for an instant price, or choose Build via Parameters to describe a custom cable. Custom cables go to our Technical Office, and you'll get an email when the price is ready.",
      },
      {
        element: '[data-tour="inquiry-calculate"]',
        title: 'Calculate',
        description: 'Get your price instantly. Drums are distributed automatically.',
      },
      {
        element: '[data-tour="inquiry-container-study"]',
        title: 'Container Study',
        description: 'See how your drums fit into containers.',
        optional: true,
      },
      {
        element: '[data-tour="inquiry-quotation-approve"]',
        title: 'Approve quotation',
        description: 'When Energya issues your quotation, review it and click Approve to place your order.',
        optional: true,
      },
    ],
    standard: [],
  },
  sales_orders: {
    vip: [
      {
        element: '[data-tour="so-awaiting"]',
        title: 'Awaiting confirmation',
        description: "Orders you approved wait here for Energya's confirmation.",
        optional: true,
      },
      {
        element: '[data-tour="so-confirmed"]',
        title: 'Confirmed',
        description: 'Confirmed orders with their order number.',
        optional: true,
      },
    ],
    standard: [],
  },
};

export function resolveTourPageKey(pathname: string): CustomerTourPageKey | null {
  if (/\/customer\/?$/.test(pathname) || /\/customer\/dashboard/.test(pathname) || pathname === '/customer') {
    return 'home';
  }
  if (pathname.includes('/customer/products')) return 'products';
  if (/\/customer\/inquiries\/[^/]+/.test(pathname)) return 'inquiry';
  if (pathname.includes('/customer/sales-orders')) return 'sales_orders';
  // Customer home often sits on /customer with dashboard tab
  if (pathname.startsWith('/customer') && !pathname.includes('/customer/')) return 'home';
  return null;
}
