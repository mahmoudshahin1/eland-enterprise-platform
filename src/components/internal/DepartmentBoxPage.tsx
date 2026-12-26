import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { flowActorRoles } from '../../domain/quotationFlow';
import { DepartmentQuotationBox } from '../quotation-flow/DepartmentQuotationBox';
import { AccessRestricted } from '../common/AccessRestricted';
import { PageHeader } from '../ui/PageHeader';

type BoxDepartment = 'procurement' | 'planning';

const TEXT: Record<BoxDepartment, { title: string; description: string; module: string }> = {
  procurement: {
    title: 'Procurement',
    description: 'Give Costing the prices it asks for, and answer the Technical Office.',
    module: 'Procurement box',
  },
  planning: {
    title: 'Planning',
    description: 'Follow the quotations the Technical Office released.',
    module: 'Planning',
  },
};

/**
 * /internal/procurement and /internal/planning: each department's own page for its box on the Technical
 * Office path (feedback item 29). `?inquiry=<id>` opens one quotation, as the path's notifications do.
 */
export const DepartmentBoxPage: React.FC<{ department: BoxDepartment }> = ({ department }) => {
  const { currentUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const roles = flowActorRoles({ roles: currentUser?.roles || [], role: currentUser?.role || '' });
  const text = TEXT[department];
  // The overview's late card opens the box on "Late only" (?late=1).
  const lateParam = searchParams.get('late') === '1';
  if (!roles[department]) return <AccessRestricted moduleName={text.module} />;

  const select = (id: string | null) => setSearchParams(id ? { inquiry: id } : {}, { replace: true });
  return (
    <div className="space-y-4">
      <PageHeader title={text.title} description={text.description} className="mb-0" />
      <DepartmentQuotationBox key={`${department}:${lateParam}`} department={department} initialLate={lateParam} selectedId={searchParams.get('inquiry')} onSelect={select} />
    </div>
  );
};
