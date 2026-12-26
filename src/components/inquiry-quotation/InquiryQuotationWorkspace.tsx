import React, { useCallback, useState, useEffect, useRef } from 'react';
import { SystemNotification } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { CommercialInquiryList } from './CommercialInquiryList';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';
import {
  createCommercialInquiry,
  CommercialInquiryDto,
} from '../../services/commercialInquiryApiService';

interface InquiryQuotationWorkspaceProps {
  title?: string;
  onAddNotification?: (notif: SystemNotification) => void;
  initialInquiryId?: string;
  /** rc7: open the inquiry on this tab (e.g. workflow_status from a sales order row). */
  initialTab?: import('./inquiryWorkspaceTabs').InquiryWorkspaceTab;
  onInitialInquiryConsumed?: () => void;
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
  /**
   * rc7: Sales creates inquiries FOR a customer (RFQ intake: customer chosen from Customer Master), so the inquiry
   * follows that customer's process (VIP / Standard), numbering and screens exactly like one the customer creates.
   */
  onNewInquiry?: () => void;
  /**
   * Told which inquiry is open (null on the list) and again after every change to it, such as a copy
   * to a new version, which opens the new version.
   */
  onOpenInquiry?: (inquiryId: string | null, changeNo: number) => void;
  /** On a Sales quotation: drop the detail's own back link (the page around it has one). */
  detailHideBackLink?: boolean;
  /** On a Sales quotation: drop the detail's header Workflow button (the page around it shows one). */
  detailHideWorkflowButton?: boolean;
  /** Changing it reloads the open quotation (for example after a send from the page around it). */
  detailReloadSignal?: number;
}

export const InquiryQuotationWorkspace: React.FC<InquiryQuotationWorkspaceProps> = ({
  onAddNotification,
  initialInquiryId,
  initialTab,
  onInitialInquiryConsumed,
  initialStatus,
  onInitialStatusConsumed,
  onNewInquiry,
  onOpenInquiry,
  detailHideBackLink = false,
  detailHideWorkflowButton = false,
  detailReloadSignal = 0,
}) => {
  const { jwtToken, currentUser } = useAuth();
  const [screen, setScreen] = useState<'home' | 'detail'>(initialInquiryId ? 'detail' : 'home');
  const [openId, setOpenId] = useState<string | undefined>(initialInquiryId);
  const [refreshKey, setRefreshKey] = useState(0);
  const onOpenInquiryRef = useRef(onOpenInquiry);
  onOpenInquiryRef.current = onOpenInquiry;
  useEffect(() => {
    onOpenInquiryRef.current?.(screen === 'detail' && openId ? openId : null, refreshKey);
  }, [screen, openId, refreshKey]);

  useEffect(() => {
    if (initialInquiryId) {
      setOpenId(initialInquiryId);
      setScreen('detail');
      onInitialInquiryConsumed?.();
    }
  }, [initialInquiryId, onInitialInquiryConsumed]);

  const handleNew = async () => {
    if (!jwtToken) {
      onAddNotification?.({
        id: `notif-${Date.now()}`,
        title: 'Sign in required',
        message: 'Please sign in with your portal credentials to create a persisted commercial inquiry.',
        timestamp: new Date().toLocaleString(),
        read: false,
        type: 'system',
      });
      return;
    }
    try {
      const inquiry = await createCommercialInquiry(jwtToken, {
        customerName: currentUser?.companyName || currentUser?.fullName || undefined,
        contactPerson: currentUser?.fullName || undefined,
        projectName: 'New Commercial Inquiry',
        currency: 'USD',
        notes: 'Created from Commercial Inquiries workspace.',
      });
      setOpenId(inquiry.id);
      setScreen('detail');
      setRefreshKey((k) => k + 1);
    } catch (err) {
      onAddNotification?.({
        id: `notif-${Date.now()}`,
        title: 'Create inquiry failed',
        message: err instanceof Error ? err.message : 'Unable to create inquiry',
        timestamp: new Date().toLocaleString(),
        read: false,
        type: 'system',
      });
    }
  };

  const handleInquiryChanged = useCallback((inquiry: CommercialInquiryDto) => {
    setOpenId(inquiry.id);
    setRefreshKey((k) => k + 1);
  }, []);

  // Item 3: the register stays mounted while an inquiry is open, so Back returns to the same
  // filters, page and expanded rows. Only its data refreshes.
  const list = (
    <div hidden={screen !== 'home'}>
      <CommercialInquiryList
        refreshKey={refreshKey}
        shown={screen === 'home'}
        initialStatus={initialStatus}
        onInitialStatusConsumed={onInitialStatusConsumed}
        onOpen={(id) => {
          setOpenId(id);
          setScreen('detail');
        }}
        onNew={() => (onNewInquiry ? onNewInquiry() : void handleNew())}
      />
    </div>
  );

  if (screen === 'home' || !openId) {
    return list;
  }

  return (
    <>
      {list}
      <CommercialInquiryDetail
        inquiryId={openId}
        portalMode="internal"
        initialTab={openId === initialInquiryId ? initialTab : undefined}
        onBack={() => {
          setScreen('home');
          setRefreshKey((k) => k + 1);
        }}
        onInquiryChanged={handleInquiryChanged}
        onAddNotification={onAddNotification}
        hideBackLink={detailHideBackLink}
        hideWorkflowButton={detailHideWorkflowButton}
        reloadSignal={detailReloadSignal}
      />
    </>
  );
};
