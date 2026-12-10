import React from 'react';
import { Link } from 'react-router-dom';
import { PlatformMode } from '../../types';
import { customerPathForTab } from '../../app/shellRoutes';

interface FooterProps {
  platformMode?: PlatformMode;
}

export const Footer: React.FC<FooterProps> = ({ platformMode }) => {
  if (platformMode === 'customer') {
    return (
      <footer className="mt-6 text-[12px] text-[#3373b5] bg-transparent mb-14 md:mb-0">
        <div className="w-full px-4 sm:px-6 lg:px-7 py-4 flex flex-col md:flex-row items-center justify-between gap-3">
          <p>© 2026 Energya Cables. All rights reserved.</p>
          <div className="flex items-center gap-5">
            <a href="#privacy" className="hover:text-[#0050a2]">
              Privacy Policy
            </a>
            <a href="#terms" className="hover:text-[#0050a2]">
              Terms of Service
            </a>
            <Link to={customerPathForTab('support')} className="hover:text-[#0050a2]">
              Help & Support
            </Link>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="mt-6 text-[12px] text-[#3373b5]">
      <div className="w-full px-4 sm:px-6 lg:px-7 py-4 flex flex-col md:flex-row items-center justify-between gap-3">
        <p>Energya Quotation · Energya Business Platform</p>
        <p>© 2026 Energya Cables. All rights reserved.</p>
      </div>
    </footer>
  );
};
