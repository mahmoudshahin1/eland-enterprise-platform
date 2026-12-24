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
  type IntakeProposalDto,
} from '../../../services/rfqIntakeApiService';
import {
  EMPTY_DETAILS,
  addCatalogPicks,
  materialsOnList,
  chosenProposals,
  createNewQuotation,
  detailsReducer,
  filesToKeep,
  acceptExactMaterialNumbers,
  initialChoices,
  intakeSendBlocker,
  isReadyToSave,
  readinessChecks,
  stillNeededText,
  type DetailsAction,
  type IntakeSubmitMode,
  type CatalogPick,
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
  /** Lines Sales picked in the cable catalog before saving (kept when the agent reads again). */
  const [catalogLines, setCatalogLines] = useState<IntakeProposalDto[]>([]);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'none' | 'reading' | IntakeSubmitMode>('none');
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);

  const readWithAgent = useCallback(async () => {
    setError(null);
    setBusy('reading');
    try {
      const payload = await Promise.all(files.map(async (f) => ({ name: f.name, contentBase64: await fileToBase64(f) })));
      const result = await previewIntake(jwtToken, { files: payload, text: pasted, ...(details.customer ? { customerMasterId: details.customer.id } : {}) });
      setPreview(result);
      // The agent's lines are read afresh; the catalog lines and their quantities stay.
      setChoices((c) => {
        const kept: Record<number, LineChoice> = {};
        for (const l of catalogLines) if (c[l.lineNo]) kept[l.lineNo] = c[l.lineNo];
        return { ...initialChoices(result.proposals), ...kept };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent could not read the files.');
    } finally {
      setBusy('none');
    }
  }, [files, pasted, jwtToken, catalogLines, details.customer]);

  /** Adds the cables picked in the catalog as lines of the draft (each cable once); Sales enters each quantity. */
  const addFromCatalog = useCallback(
    (picks: CatalogPick[]) => {
      const onList = materialsOnList([...(preview?.proposals || []), ...catalogLines], choices);
      const result = addCatalogPicks(catalogLines, picks, onList, choices);
      setCatalogLines(result.lines);
      setChoices((c) => ({ ...c, ...result.choices }));
      setCatalogNotice(result.skipped.length ? `Already on the list: ${result.skipped.join(', ')}.` : null);
    },
    [catalogLines, preview, choices]
  );

  /** The one button that takes every line whose file names a material number of the library (nothing else is chosen). */
  const acceptExact = useCallback(() => setChoices((c) => acceptExactMaterialNumbers(preview?.proposals || [], c)), [preview]);

  const setChoice = useCallback(
    (lineNo: number, patch: Partial<LineChoice>) => setChoices((c) => ({ ...c, [lineNo]: { ...c[lineNo], ...patch } })),
    []
  );

  const lines = useMemo(() => [...(preview?.proposals || []), ...catalogLines], [preview, catalogLines]);
  const chosen = useMemo(() => chosenProposals(lines, choices), [lines, choices]);
  const requestFiles = filesToKeep(files, pasted);
  const checks = readinessChecks(details, chosen, choices, requestFiles.length);
  const ready = isReadyToSave(checks);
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
        { details, chosen, choices, files: requestFiles, question }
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
    lines,
    catalogLines,
    catalogNotice,
    addFromCatalog,
    choices,
    setChoice,
    acceptExact,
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
