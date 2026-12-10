import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import {
  hasSeenCustomerTour,
  isCustomerTourDisabled,
  resolveCustomerTourTier,
  type CustomerTourPageKey,
} from '../../../domain/customerTour';
import { CUSTOMER_TOUR_STEPS, resolveTourPageKey } from './tourSteps';
import { startCustomerTour } from './runCustomerTour';

/**
 * VIP-only guided tour host. Auto-starts once per page (localStorage seen key).
 * Staff and Standard customers never auto-start; Guide button is VIP-only in Navbar.
 */
export const CustomerTourHost: React.FC = () => {
  const { currentUser } = useAuth();
  const location = useLocation();
  const running = useRef(false);

  const tier = resolveCustomerTourTier(currentUser);
  const page = resolveTourPageKey(location.pathname);
  const disabled = isCustomerTourDisabled(location.search);

  useEffect(() => {
    if (disabled || !currentUser || currentUser.userType !== 'customer' || tier !== 'vip' || !page) return;
    if (hasSeenCustomerTour(currentUser.id, page)) return;
    if (running.current) return;

    const timer = window.setTimeout(() => {
      if (running.current) return;
      const steps = CUSTOMER_TOUR_STEPS[page]?.vip || [];
      if (!steps.length) return;
      running.current = true;
      const handle = startCustomerTour({
        userId: currentUser.id,
        page,
        steps,
        onDone: () => {
          running.current = false;
        },
      });
      if (!handle) running.current = false;
    }, 700);

    return () => {
      window.clearTimeout(timer);
    };
  }, [currentUser, disabled, location.pathname, location.search, page, tier]);

  return null;
};

/** Replay current page tour (Guide button). VIP only. */
export function replayCustomerTourForPage(page: CustomerTourPageKey, userId: string): void {
  if (isCustomerTourDisabled()) return;
  const steps = CUSTOMER_TOUR_STEPS[page]?.vip || [];
  startCustomerTour({ userId, page, steps });
}

export function useCustomerTourGuideVisible(): boolean {
  const { currentUser } = useAuth();
  const tier = resolveCustomerTourTier(currentUser);
  return Boolean(currentUser?.userType === 'customer' && tier === 'vip' && !isCustomerTourDisabled());
}
