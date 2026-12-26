import React from 'react';
import { caseTypeLabel } from '../../domain/supportChat';
import type { CaseReferenceInquiry, CaseReferenceLine, CustomerServiceMeta } from '../../services/customerServiceApiService';
import { Button, Card, Input, KeyFacts, Select, Textarea } from '../ui';
import { casePriorityLabel } from './supportCenterPresentation';

export interface SupportCaseFormValues {
  subject: string;
  description: string;
  categoryId: string;
  priority: string;
  issueDate: string;
  inquiryId: string;
  inquiryLineId: string;
  caseType: string;
  requestedResolution: string;
  affectedQuantity: string;
  affectedQuantityUom: string;
  affectedLengthMeters: string;
}

interface SupportCaseFormProps {
  form: SupportCaseFormValues;
  setForm: React.Dispatch<React.SetStateAction<SupportCaseFormValues>>;
  setFormFile: (file: File | null) => void;
  meta: CustomerServiceMeta | null;
  inquiries: CaseReferenceInquiry[];
  lines: CaseReferenceLine[];
  /** What the server found for the chosen inquiry and line. */
  related: Record<string, unknown> | null;
  saving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}

const GRID = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-4';

/** New complaint or support request: what happened, the related inquiry, what the customer needs. */
export function SupportCaseForm({ form, setForm, setFormFile, meta, inquiries, lines, related, saving, onSubmit, onCancel }: SupportCaseFormProps) {
  const relatedCable = related?.cable as { materialNumber?: string; description?: string } | undefined;
  const relatedQuotation = related?.quotation as { quotationNumber?: string } | undefined;
  const relatedOrder = related?.salesOrder as { salesOrderNumber?: string } | undefined;
  const relatedDrum = related?.drum as { drumCode?: string } | undefined;
  const relatedShipment = related?.shipment as { groupCode?: string } | undefined;
  return (
    <form onSubmit={onSubmit} className="space-y-[18px]">
      <Card title="What happened">
        <div className={GRID}>
          <label className="eq-label min-w-0 sm:col-span-2 lg:col-span-4">
            Subject *
            <Input required value={form.subject} onChange={(e) => setForm((p) => ({ ...p, subject: e.target.value }))} />
          </label>
          <label className="eq-label min-w-0 sm:col-span-2 lg:col-span-4">
            Description *
            <Textarea required rows={4} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
          </label>
          <label className="eq-label min-w-0">
            Case type
            <Select value={form.caseType} onChange={(e) => setForm((p) => ({ ...p, caseType: e.target.value }))}>
              <option value="">Select type</option>
              {(meta?.caseTypes || [
                { code: 'COMPLAINT', label: caseTypeLabel('COMPLAINT') },
                { code: 'TECHNICAL_SUPPORT', label: caseTypeLabel('TECHNICAL_SUPPORT') },
                { code: 'GENERAL_SUPPORT', label: caseTypeLabel('GENERAL_SUPPORT') },
                { code: 'INFORMATION_REQUEST', label: caseTypeLabel('INFORMATION_REQUEST') },
              ]).map((t) => (
                <option key={t.code} value={t.code}>{t.label}</option>
              ))}
            </Select>
          </label>
          <label className="eq-label min-w-0">
            Category *
            <Select required value={form.categoryId} onChange={(e) => setForm((p) => ({ ...p, categoryId: e.target.value }))}>
              <option value="">Select category</option>
              {(meta?.categories || []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </label>
          <label className="eq-label min-w-0">
            Priority
            <Select value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
              {(meta?.priorities || []).map((p) => (
                <option key={p.code} value={p.code}>{casePriorityLabel(p.code)}</option>
              ))}
            </Select>
          </label>
          <label className="eq-label min-w-0">
            Issue date
            <Input type="date" value={form.issueDate} onChange={(e) => setForm((p) => ({ ...p, issueDate: e.target.value }))} />
          </label>
        </div>
      </Card>

      <Card title="Related inquiry">
        <div className={GRID}>
          <label className="eq-label min-w-0 sm:col-span-2">
            Related inquiry *
            <Select required value={form.inquiryId} onChange={(e) => setForm((p) => ({ ...p, inquiryId: e.target.value, inquiryLineId: '' }))}>
              <option value="">Select your inquiry</option>
              {inquiries.map((inq) => (
                <option key={inq.id} value={inq.id}>
                  {inq.inquiryNumber}{inq.projectName ? ` — ${inq.projectName}` : ''}
                </option>
              ))}
            </Select>
          </label>
          <label className="eq-label min-w-0 sm:col-span-2">
            Inquiry line
            <Select value={form.inquiryLineId} onChange={(e) => setForm((p) => ({ ...p, inquiryLineId: e.target.value }))} disabled={!form.inquiryId}>
              <option value="">All lines / header</option>
              {lines.map((line) => (
                <option key={line.id} value={line.id}>
                  Line {line.lineNumber}{line.materialNumber ? ` — ${line.materialNumber}` : ''} {line.cableDescription}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {related && (
          <KeyFacts
            className="mt-4"
            label="Related documents"
            facts={[
              { label: 'Cable', value: relatedCable?.materialNumber || relatedCable?.description || 'Not resolved yet' },
              { label: 'Quotation', value: relatedQuotation?.quotationNumber || 'None yet' },
              { label: 'Sales order', value: relatedOrder?.salesOrderNumber || 'None yet' },
              { label: 'Drum', value: relatedDrum?.drumCode || (related?.drumType as string) || 'None yet' },
              { label: 'Shipment', value: relatedShipment?.groupCode || 'None yet' },
            ]}
          />
        )}
      </Card>

      <Card title="What you need">
        <div className={GRID}>
          <label className="eq-label min-w-0">
            Requested resolution
            <Select value={form.requestedResolution} onChange={(e) => setForm((p) => ({ ...p, requestedResolution: e.target.value }))}>
              <option value="">Select option</option>
              {(meta?.requestedResolutions || []).map((r) => (
                <option key={r.code} value={r.code}>{r.label}</option>
              ))}
            </Select>
          </label>
          <label className="eq-label min-w-0">
            Affected qty
            <Input value={form.affectedQuantity} onChange={(e) => setForm((p) => ({ ...p, affectedQuantity: e.target.value }))} />
          </label>
          <label className="eq-label min-w-0">
            UoM
            <Input value={form.affectedQuantityUom} onChange={(e) => setForm((p) => ({ ...p, affectedQuantityUom: e.target.value }))} />
          </label>
          <label className="eq-label min-w-0">
            Affected length (m)
            <Input value={form.affectedLengthMeters} onChange={(e) => setForm((p) => ({ ...p, affectedLengthMeters: e.target.value }))} />
          </label>
          <label className="eq-label min-w-0 sm:col-span-2 lg:col-span-4">
            Attachment
            <input type="file" className="block w-full text-[13px] font-normal" onChange={(e) => setFormFile(e.target.files?.[0] || null)} />
          </label>
        </div>
      </Card>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Submitting…' : 'Submit case'}
        </Button>
      </div>
    </form>
  );
}
