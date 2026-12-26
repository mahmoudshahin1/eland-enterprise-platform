/** The V2 platform pages: the module navigator, the module pages, the ownership list and the access explanation. */
import React, { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { EffectiveAccessPanel } from './EffectiveAccessPanel';
import { MasterDataOwnershipPanel } from './MasterDataOwnershipPanel';
import { V2Frame } from './V2Frame';
import { V2Home } from './V2Home';
import { V2ModuleSurfacePage, V2ModuleWorkspacePage } from './V2ModulePages';
import { V2Breadcrumbs } from './V2Navigator';

export function V2Shell() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (currentUser?.userType === 'customer') {
      navigate('/customer', { replace: true });
    }
  }, [currentUser, navigate]);

  if (!currentUser || currentUser.userType === 'customer') {
    return <Navigate to="/customer" replace />;
  }

  return (
    <V2Frame>
      <V2Breadcrumbs />
      <Routes>
        <Route path="/v2" element={<V2Home filter={filter} onFilter={setFilter} />} />
        <Route path="/v2/security" element={<EffectiveAccessPanel />} />
        <Route path="/v2/master-data" element={<MasterDataOwnershipPanel />} />
        <Route path="/v2/modules/:moduleId" element={<V2ModuleWorkspacePage />} />
        <Route path="/v2/modules/:moduleId/:surface" element={<V2ModuleSurfacePage />} />
        <Route path="/v2/modules/:moduleId/:surface/:entity" element={<V2ModuleSurfacePage />} />
        <Route path="/v2/*" element={<Navigate to="/v2" replace />} />
      </Routes>
    </V2Frame>
  );
}
