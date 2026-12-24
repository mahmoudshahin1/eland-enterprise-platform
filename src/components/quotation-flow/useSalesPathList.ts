import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { canChangeSalesOwner } from '../../domain/quotationSalesOwner';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { flowErrorMessage, quotationFlowApi, type SalesFlowPage } from '../../services/quotationFlowApiService';
import { listSalesUsersApi } from '../../services/salesWorkbenchApiService';
import { useCustomerSearch } from '../inquiry-quotation/new-quotation/useNewQuotation';
import { salesFiltersFromSearch, type SalesLinkFilters } from '../dashboard/dashboardLinks';
import {
  salesDateRangeProblem,
  salesListAddress,
  salesListQuery,
  salesPathFiltersFrom,
  type SalesPathFilters,
  type SalesPathScope,
} from './salesPathFilters';

/**
 * The Sales quotations list's data (one hook for the screen): the filters and their page address, the page of rows,
 * Open by number, the pickers' choices (customers; Sales users for a manager) and the result of a Take.
 */
export function useSalesPathList(initialFilters: SalesLinkFilters | undefined, onOpenQuotation: (inquiryId: string) => void) {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken ?? '';
  const location = useLocation();
  const navigate = useNavigate();
  const isManager = canChangeSalesOwner(currentUser);
  const defaultScope: SalesPathScope = isManager ? 'all' : 'mine';

  const [filters, setFilters] = useState<SalesPathFilters>(() => salesPathFiltersFrom(initialFilters, defaultScope));
  const [page, setPage] = useState(initialFilters?.page ?? 1);
  const [searchText, setSearchText] = useState(filters.search);

  // A new link (a dashboard card clicked while the list is open) brings new starting filters. The list's own
  // address writes (below) are marked as applied, so they never reset what is on screen.
  const startKey = JSON.stringify(initialFilters ?? {});
  const appliedStartKey = useRef(startKey);
  useEffect(() => {
    if (appliedStartKey.current === startKey) return;
    appliedStartKey.current = startKey;
    const next = salesPathFiltersFrom(initialFilters, defaultScope);
    setFilters(next);
    setSearchText(next.search);
    setPage(initialFilters?.page ?? 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);

  // The signed-in user can arrive after the first render: open on their default scope until they pick one.
  const scopePicked = useRef(false);
  useEffect(() => {
    if (scopePicked.current || initialFilters?.scope) return;
    setFilters((f) => (f.scope === defaultScope ? f : { ...f, scope: defaultScope }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultScope]);

  // The address keeps the filters (B1): Back from a quotation, a reload or a copied link reopen the list as it was.
  useEffect(() => {
    if (!currentUser) return;
    const next = salesListAddress(location.search, filters, page, defaultScope);
    if (next === location.search || (!next && !location.search)) return;
    appliedStartKey.current = JSON.stringify(salesFiltersFromSearch(next));
    navigate({ pathname: location.pathname, search: next }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, page, defaultScope, Boolean(currentUser)]);

  // Debounced search box (a page from the address stays until the search really changes).
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  useEffect(() => {
    const t = setTimeout(() => {
      if (filtersRef.current.search === searchText) return;
      setFilters((f) => ({ ...f, search: searchText }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const [list, setList] = useState<SalesFlowPage | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const listSeq = useRef(0);
  const rangeProblem = salesDateRangeProblem(filters);

  const loadList = useCallback(async () => {
    if (!token || rangeProblem) return;
    const seq = ++listSeq.current;
    setListLoading(true);
    setListError(null);
    try {
      const result = await quotationFlowApi.salesList(token, salesListQuery(filters, page));
      if (seq === listSeq.current) setList(result);
    } catch (e) {
      if (seq === listSeq.current) setListError(flowErrorMessage(e, 'The list could not be loaded.'));
    } finally {
      if (seq === listSeq.current) setListLoading(false);
    }
  }, [token, filters, page, rangeProblem]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Live refresh (item 8): the list follows changes by others.
  useLiveRefresh([liveTopics.quotations], () => void loadList(), { enabled: Boolean(token) });

  const updateFilter = (patch: Partial<SalesPathFilters>) => {
    if ('scope' in patch) scopePicked.current = true;
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  // Open by number: the server finds the quotation (any of its numbers), then its page opens.
  const [openNumber, setOpenNumber] = useState('');
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const openByNumber = async () => {
    const value = openNumber.trim();
    if (!value || !token) return;
    setOpenBusy(true);
    setOpenError(null);
    try {
      const found = await quotationFlowApi.detail(token, value);
      onOpenQuotation(found.inquiryId);
    } catch (err) {
      setOpenError(flowErrorMessage(err, `No quotation ${value} was found.`));
    } finally {
      setOpenBusy(false);
    }
  };

  // The pickers: customers as the user types; the Sales users for a manager's owner filter.
  const [customerQuery, setCustomerQuery] = useState('');
  const customerSearch = useCustomerSearch(token || null, customerQuery, Boolean(customerQuery.trim()) && !filters.customer);
  const [salesUsers, setSalesUsers] = useState<Array<{ userId: string; name: string }> | null>(null);
  useEffect(() => {
    if (!isManager || !token || salesUsers) return;
    listSalesUsersApi(token)
      .then(setSalesUsers)
      .catch(() => setSalesUsers([]));
  }, [isManager, token, salesUsers]);

  // Take (B1): the row's button reports here; the list reloads to show the new owner.
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const onTaken = (label: string) => {
    setNotice({ text: `${label} is now yours.`, tone: 'ok' });
    void loadList();
  };
  const onTakeFailed = (message: string) => setNotice({ text: message, tone: 'error' });

  return {
    token,
    isManager,
    filters,
    updateFilter,
    page,
    setPage,
    searchText,
    setSearchText,
    list,
    listLoading,
    listError,
    rangeProblem,
    openNumber,
    setOpenNumber,
    openBusy,
    openError,
    openByNumber,
    customerQuery,
    setCustomerQuery,
    customerSearch,
    salesUsers,
    notice,
    clearNotice: () => setNotice(null),
    reload: () => void loadList(),
    onTaken,
    onTakeFailed,
  };
}

export type SalesPathList = ReturnType<typeof useSalesPathList>;
