import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CustomerPortalTab, SalesOrderStatus, SystemNotification } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { fetchV2Inquiries, type V2InquiryDto } from '../../services/v2InquiryConfigurationApiService';
import { listCustomerSalesOrders } from '../../services/customerPortalApiService';
import { fetchCommercialQuotations, type CommercialQuotationListDto } from '../../services/commercialInquiryApiService';
import { customerFirstName } from '../../app/customerPortalNav';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { createCustomerInquiry } from '../../services/customerInquiryCreation';
import { CustomerHomeHero } from './CustomerHomeHero';
import { CustomerHomeOfferCard } from './CustomerHomeOfferCard';
import { CustomerHomeKpis } from './CustomerHomeKpis';
import { offersWaitingForCustomer } from './customerWaitingOffers';
import { CustomerHomeInquiryTrend } from './CustomerHomeInquiryTrend';
import { CustomerHomeRecentInquiries } from './CustomerHomeRecentInquiries';
import { CustomerHomeQuickActions } from './CustomerHomeQuickActions';
import { CustomerHomeAnnouncements } from './CustomerHomeAnnouncements';
import { CustomerHomeProductCategories } from './CustomerHomeProductCategories';
import { Card } from '../ui/Card';

interface CustomerDashboardProps {
  onNavigateTab: (
    tab: CustomerPortalTab,
    options?: { inquiryId?: string; status?: string; orderStatus?: SalesOrderStatus }
  ) => void;
  selectedCableCode?: string;
  notifications?: SystemNotification[];
}

const OPEN_ORDER_STATUSES = new Set(['DRAFT', 'CONFIRMED', 'OPEN']);
const DELIVERED_ORDER_STATUSES = new Set(['DELIVERED']);

export const CustomerDashboard: React.FC<CustomerDashboardProps> = ({ onNavigateTab, notifications }) => {
  const { currentUser, jwtToken } = useAuth();
  const [inquiries, setInquiries] = useState<V2InquiryDto[]>([]);
  const [inquiryTotal, setInquiryTotal] = useState(0);
  const [openOrders, setOpenOrders] = useState(0);
  const [deliveredOrders, setDeliveredOrders] = useState(0);
  const [submittedOffers, setSubmittedOffers] = useState<CommercialQuotationListDto[]>([]);
  const [offersRead, setOffersRead] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const navigate = useNavigate();
  const [creatingInquiry, setCreatingInquiry] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const firstName = customerFirstName(currentUser?.fullName);

  /** One standard journey: New Inquiry opens the Inquiry Builder directly. */
  const handleNewInquiry = useCallback(async () => {
    if (!jwtToken || creatingInquiry) return;
    setCreatingInquiry(true);
    setCreateError(null);
    try {
      const inquiry = await createCustomerInquiry(jwtToken, currentUser);
      navigate(customerInquiryDetailPath(inquiry.id));
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create inquiry');
    } finally {
      setCreatingInquiry(false);
    }
  }, [jwtToken, creatingInquiry, currentUser, navigate]);

  useEffect(() => {
    if (!jwtToken) {
      setLoading(false);
      setInquiryTotal(0);
      setInquiries([]);
      setSubmittedOffers([]);
      setOpenOrders(0);
      setDeliveredOrders(0);
      setError('Sign in to view your inquiries.');
      return;
    }
    setLoading(true);
    Promise.all([
      fetchV2Inquiries(jwtToken, { pageSize: 50 }),
      listCustomerSalesOrders(jwtToken).catch(() => []),
      // The Quotations tab's list. The home still opens when it cannot be read.
      fetchCommercialQuotations(jwtToken, { isCurrent: true, bucket: 'SUBMITTED' }).catch(() => null),
    ])
      .then(([inquiryRes, salesOrders, offers]) => {
        setSubmittedOffers(offers ? offers.quotations || [] : []);
        setOffersRead(Boolean(offers));
        setInquiries(inquiryRes.inquiries);
        setInquiryTotal(inquiryRes.total);
        setOpenOrders(salesOrders.filter((row) => OPEN_ORDER_STATUSES.has(String(row.status || '').toUpperCase())).length);
        setDeliveredOrders(
          salesOrders.filter((row) => DELIVERED_ORDER_STATUSES.has(String(row.status || '').toUpperCase())).length
        );
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load inquiries'))
      .finally(() => setLoading(false));
  }, [jwtToken]);

  return (
    <div className="space-y-[18px] pb-6">
      <CustomerHomeHero
        firstName={firstName}
        onNewInquiry={handleNewInquiry}
        creatingInquiry={creatingInquiry}
        error={createError}
      />

      <CustomerHomeOfferCard
        quotations={submittedOffers}
        onOpen={(inquiryId) => navigate(customerInquiryDetailPath(inquiryId), { state: { tab: 'quotation' } })}
        onViewAll={() => onNavigateTab('price_estimation', { status: 'QUOTED' })}
      />

      <CustomerHomeKpis
        loading={loading}
        values={{ totalInquiries: inquiryTotal, quotations: offersRead ? offersWaitingForCustomer(submittedOffers, new Date()).length : null, openOrders, deliveredOrders }}
        onNavigateTab={onNavigateTab}
      />

      {!loading && !error && inquiryTotal === 0 ? (
        <Card title="Next step">
          <p className="text-sm text-ink">Create your first inquiry, or look through the product catalog.</p>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-[18px] lg:grid-cols-5">
        <div className="min-w-0 space-y-[18px] lg:col-span-3">
          <CustomerHomeInquiryTrend inquiries={inquiries} loading={loading} />
          <CustomerHomeProductCategories />
        </div>
        <div className="min-w-0 space-y-[18px] lg:col-span-2">
          <CustomerHomeRecentInquiries
            inquiries={inquiries}
            loading={loading}
            error={error}
            onViewAll={() => onNavigateTab('price_estimation')}
            onCreate={() => onNavigateTab('price_estimation')}
          />
          <CustomerHomeAnnouncements notifications={notifications} onViewAll={() => onNavigateTab('support')} />
        </div>
      </div>

      <CustomerHomeQuickActions onNavigateTab={onNavigateTab} />
    </div>
  );
};
