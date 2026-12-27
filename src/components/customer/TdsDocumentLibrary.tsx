import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { CustomerPageHero } from './CustomerPageHero';
import { Button, Card, Input } from '../ui';
import { TdsViewerModal } from '../tds/TdsViewer';
import { useAuth } from '../../context/AuthContext';
import { fetchCustomerCableProducts } from '../../services/customerCableCatalogApiService';
import { CableArt } from '../ui/art3d/CableArt';

/**
 * Technical Data Sheets are generated from Cable Master for the cable you ask for (PDF via the browser's
 * Print / Save as PDF). Only cables visible to your account can be opened.
 */
export const TdsDocumentLibrary: React.FC = () => {
  const [code, setCode] = useState('');
  const [openFor, setOpenFor] = useState<string | null>(null);
  const trimmed = code.trim();
  const { jwtToken } = useAuth();
  // The cable typed, when the account can see it: drawn beside the form.
  const [cable, setCable] = useState<{ materialNumber: string; description: string } | null>(null);
  useEffect(() => {
    setCable(null);
    if (!jwtToken || trimmed.length < 6) return;
    let live = true;
    const timer = setTimeout(() => {
      fetchCustomerCableProducts(jwtToken, { q: trimmed, pageSize: 5 })
        .then((res) => {
          const match = res.cables.find((c) => c.materialNumber === trimmed);
          if (live && match) setCable(match);
        })
        .catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [jwtToken, trimmed]);

  return (
    <div className="space-y-[18px]">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Documents' }]}
        title="Technical offer & Documents"
        subtitle="Open the Technical Data Sheet of a cable and save it as PDF."
      />

      <div className="flex flex-wrap items-stretch gap-[18px]">
      <Card className="min-w-0 flex-[2] basis-[28rem]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed) setOpenFor(trimmed);
          }}
        >
          <label className="eq-label max-w-md">
            Cable code (material number)
            <Input type="text" value={code} onChange={(event) => setCode(event.target.value)} placeholder="e.g. 10009491" />
          </label>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <p className="eq-muted min-w-0 max-w-2xl flex-1 basis-72">
              The sheet is a product document: it carries the cable&apos;s construction, electrical and packing data and is marked DRAFT until the
              Technical Office has approved the cable. It does not contain any customer name or logo.
            </p>
            <Button type="submit" disabled={!trimmed} leadingIcon={FileText}>
              View / Download TDS (PDF)
            </Button>
          </div>
        </form>
      </Card>
      {cable && (
        <Card className="flex-1 basis-64 text-center">
          <p className="text-left text-[15px] font-semibold text-ink">{cable.materialNumber}</p>
          <CableArt description={cable.description} className="mx-auto mt-2 h-40 w-64" />
          <p className="mt-2 text-[13px] text-muted">{cable.description}</p>
        </Card>
      )}
      </div>

      <TdsViewerModal isOpen={Boolean(openFor)} materialNumber={openFor} onClose={() => setOpenFor(null)} />
    </div>
  );
};
