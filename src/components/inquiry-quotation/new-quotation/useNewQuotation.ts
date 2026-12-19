import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { createCommercialInquiry, uploadInquiryAttachment, type CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import { quotationFlowApi } from '../../../services/quotationFlowApiService';
import { flowActorRoles } from '../../../domain/quotationFlow';
import {
  commitIntake,
  fileToBase64,
  previewIntake,
  searchIntakeCustomers,
  type IntakeCustomerOption,
  type IntakePreviewDto,
} from '../../../services/rfqIntakeApiService';
import {
  EMPTY_DETAILS,
  chosenProposals,
  createNewQuotation,
  detailsReducer,
  initialChoices,
  intakeSendBlocker,
  readinessChecks,
  stillNeededText,
  type DetailsAction,
  type IntakeSubmitMode,
  type LineChoice,
} from './newQuotationModel';

export type CustomerSearchState = 'idle' | 'loading' | 'ready' | 'error';

/** Customer search for the picker: debounced, with loading and error states (also the Sales list's customer filter). */
export function useCustomerSearch(token: string | null, query: string, active: boolean) {
  const [options, setOptions] = useState<IntakeCustomerOption[]>([]);
  const [state, setState] = useState<CustomerSearchState>('idle');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setState('loading');
    const t = setTimeout(() => {
      searchIntakeCustomers(token, query)
        .then((found) => {
          if (!live) return;
          setOptions(found);
          setState('ready');
        })
        .catch(() => {
          if (!live) return;
          setOptions([]);
          setState('error');
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [token, query, active, retry]);
  return { options, state, retry: () => setRetry((n) => n + 1) };
}

export type CreatedHandler = (
  inquiry: CommercialInquiryDto,
  result: { mode: IntakeSubmitMode; sent: boolean; notice?: string }
) => void;

/** All state and calls of the New Quotation screen. */
export function useNewQuotation(onCreated: CreatedHandler) {
  const { jwtToken, currentUser } = useAuth();
  const canSend = currentUser ? flowActorRoles(currentUser).sales : false;
  const [details, dispatchDetails] = useReducer(detailsReducer, EMPTY_DETAILS);
  const [customerQuery, setCustomerQuery] = useState('');
  // Changing the customer starts a fresh search.
  const dispatch = useCallback((action: DetailsAction) => {
    if (action.type === 'clearCustomer') setCustomerQuery('');
    dispatchDetails(action);
  }, []);
  const search = useCustomerSearch(jwtToken, customerQuery, !details.customer);
  const [files, setFiles] = useState<File[]>([]);
  const [pasted, setPasted] = useState('');
  const [preview, setPreview] = useState<IntakePreviewDto | null>(null);
  const [choices, setChoices] = useState<Record<number, LineChoice>>({});
  const [busy, setBusy] = useState<'none' | 'reading' | IntakeSubmitMode>('none');
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);

  const readWithAgent = useCallback(async () => {
    setError(null);
    setBusy('reading');
    try {
      const payload = await Promise.all(files.map(async (f) => ({ name: f.name, contentBase64: await fileToBase64(f) })));
      const result = await previewIntake(jwtToken, { files: payload, text: pasted });
      setPreview(result);
      setChoices(initialChoices(result.proposals));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent could not read the files.');
    } finally {
      setBusy('none');
    }
  }, [files, pasted, jwtToken]);

  const setChoice = useCallback(
    (lineNo: number, patch: Partial<LineChoice>) => setChoices((c) => ({ ...c, [lineNo]: { ...c[lineNo], ...patch } })),
    []
  );

  const chosen = useMemo(() => chosenProposals(preview?.proposals || [], choices), [preview, choices]);
  const checks = readinessChecks(details, chosen, choices);
  const ready = checks.every((c) => c.ok);
  const stillNeeded = stillNeededText(checks);
  const marketRegion = details.region.region;

  const submit = async (mode: IntakeSubmitMode) => {
    if (!details.customer || !ready || !jwtToken) return;
    const blocked = intakeSendBlocker(mode, { marketRegion, question });
    if (blocked) {
      setError(blocked);
      return;
    }
    setError(null);
    setBusy(mode);
    const token = jwtToken;
    try {
      const result = await createNewQuotation(
        {
          createInquiry: (input) => createCommercialInquiry(token, input),
          commit: (inquiryId, lines) => commitIntake(token, inquiryId, lines),
          setRouting: (inquiryId, input) => quotationFlowApi.setRouting(token, inquiryId, input),
          upload: (inquiryId, file) => uploadInquiryAttachment(token, inquiryId, file),
          runAction: (inquiryId, input) => quotationFlowApi.runAction(token, inquiryId, input),
        },
        mode,
        { details, chosen, choices, files, question }
      );
      onCreated(result.inquiry, { mode, sent: result.sent, notice: result.notice });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The quotation could not be created.');
    } finally {
      setBusy('none');
    }
  };

  return {
    canSend,
    details,
    dispatch,
    customerQuery,
    setCustomerQuery,
    customerOptions: search.options,
    customerSearchState: search.state,
    retryCustomerSearch: search.retry,
    files,
    setFiles,
    pasted,
    setPasted,
    preview,
    choices,
    setChoice,
    chosen,
    checks,
    ready,
    stillNeeded,
    marketRegion,
    busy,
    question,
    setQuestion,
    error,
    setError,
    readWithAgent,
    submit,
  };
}

export type NewQuotationController = ReturnType<typeof useNewQuotation>;
