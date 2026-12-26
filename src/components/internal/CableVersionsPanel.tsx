import React, { useCallback, useEffect, useState } from 'react';
import { cableVersionApi, type CableVersionComparisonDto, type CableVersionDto } from '../../services/cableVersionApiService';
import { CABLE_VERSION_FIELDS } from '../../domain/cableVersions/cableVersionDiff';
import { CableVersionDifferences, formatVersionDate } from '../cable-versions/CableVersionDifferences';
import { Badge, Button, Field, LoadingState, Modal, Select, TBody, Td, Th, THead, Tr } from '../ui';
import { CardTable, Note } from './masterData/MasterParts';

/** R13-10A: the versions of one Cable Master cable (read only) and a comparison of any two. A version is never edited or deleted. */
export const CableVersionsPanel: React.FC<{ materialNumber: string; jwtToken?: string | null; onClose: () => void }> = ({ materialNumber, jwtToken, onClose }) => {
  const [versions, setVersions] = useState<CableVersionDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [comparison, setComparison] = useState<CableVersionComparisonDto | null>(null);

  useEffect(() => {
    if (!jwtToken) return;
    let alive = true;
    cableVersionApi
      .list(jwtToken, materialNumber)
      .then((v) => {
        if (!alive) return;
        setVersions(v);
        if (v.length >= 2) {
          setFrom(v[1].versionNo);
          setTo(v[0].versionNo);
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'The versions could not be loaded.'));
    return () => {
      alive = false;
    };
  }, [jwtToken, materialNumber]);

  const compare = useCallback(async () => {
    if (!jwtToken || from == null || to == null) return;
    setError(null);
    try {
      setComparison(await cableVersionApi.compare(jwtToken, materialNumber, from, to));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The comparison failed.');
    }
  }, [jwtToken, materialNumber, from, to]);

  return (
    <div data-testid="cable-versions-panel">
      <Modal
        open
        onClose={onClose}
        title={`Cable ${materialNumber}: versions`}
        widthClassName="max-w-5xl"
        footer={<Button variant="secondary" onClick={onClose} aria-label="Close versions">Close</Button>}
      >
        <p className="eq-muted">A change to the design or weight of a cable opens a new version. Earlier versions are kept as they were, and a quotation keeps costing with the version it was made with.</p>
        {error && <Note tone="error">{error}</Note>}
        {!versions && !error && <LoadingState inline text="Loading…" />}
        {versions && (
          <div data-testid="cable-versions-table" className="rounded-panel border border-line">
            <CardTable minWidth={860}>
              <THead>
                <Tr>
                  <Th>Version</Th>
                  <Th>Valid from / Valid to</Th>
                  <Th>Status</Th>
                  <Th numeric>Weight kg/km / Ø mm</Th>
                  <Th>BOM</Th>
                  <Th>Changed by</Th>
                  <Th>Reason</Th>
                  <Th numeric>Lines using it</Th>
                </Tr>
              </THead>
              <TBody>
                {versions.map((v) => (
                  <Tr key={v.id} data-testid={`cable-version-row-${v.versionNo}`}>
                    <Td className="font-semibold">Version {v.versionNo}</Td>
                    <Td>
                      {formatVersionDate(v.validFrom)}
                      <span className="eq-muted block">{v.validTo ? formatVersionDate(v.validTo) : '—'}</span>
                    </Td>
                    <Td>
                      <Badge tone={v.status === 'CURRENT' ? 'success' : 'neutral'}>{v.status === 'CURRENT' ? 'Current' : 'Superseded'}</Badge>
                    </Td>
                    <Td numeric>
                      {v.snapshot.weight ?? '—'}
                      <span className="eq-muted block">{v.snapshot.diameter ?? '—'}</span>
                    </Td>
                    <Td>{v.bomVersionNo != null ? `BOM ${v.bomVersionNo}` : '—'}</Td>
                    <Td>{v.createdBy ?? '—'}</Td>
                    <Td className="max-w-[240px]">
                      {v.reason}
                      {v.sourceBatch ? <span className="eq-muted block break-words">{v.sourceBatch}</span> : null}
                    </Td>
                    <Td numeric>{v.usedByInquiryLines + v.usedByQuotationLines}</Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          </div>
        )}
        {versions && versions.length >= 2 && (
          <div className="flex flex-wrap items-end gap-3" data-testid="cable-versions-compare">
            <Field label="Compare" htmlFor="cable-version-from" className="w-40">
              <Select id="cable-version-from" value={from ?? ''} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Compare from version">
                {versions.map((v) => <option key={v.id} value={v.versionNo}>Version {v.versionNo}</option>)}
              </Select>
            </Field>
            <Field label="with" htmlFor="cable-version-to" className="w-40">
              <Select id="cable-version-to" value={to ?? ''} onChange={(e) => setTo(Number(e.target.value))} aria-label="Compare to version">
                {versions.map((v) => <option key={v.id} value={v.versionNo}>Version {v.versionNo}</option>)}
              </Select>
            </Field>
            <Button onClick={() => void compare()}>Compare</Button>
          </div>
        )}
        {comparison && (
          <div data-testid="cable-versions-comparison">
            <h3 className="eq-h2">Version {comparison.from.versionNo} → Version {comparison.to.versionNo}</h3>
            <CableVersionDifferences differences={comparison.differences} bomChanged={comparison.bomChanged} fieldCount={CABLE_VERSION_FIELDS.length} />
          </div>
        )}
      </Modal>
    </div>
  );
};
