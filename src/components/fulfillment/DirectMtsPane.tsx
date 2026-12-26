import React, { useState } from 'react';
import { Package, Plus } from 'lucide-react';
import { createDirectMtsSalesOrderApi, formatFulfillmentError } from '../../services/commercialFulfillmentApiService';
import { integrationStatusLabel, orderFulfillmentModeLabel, orderOriginLabel } from '../../services/commercialFulfillmentWorkflow';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input } from '../ui/Form';
import { ConfirmCreateDialog, DisabledActionHint, DoneNote, FulfillmentExceptionAlert } from './FulfillmentUi';

/** A sales order for stock cable, with no quotation behind it. */
export function DirectMtsPane({
  token,
  canCreate,
  onCreated,
}: {
  token: string;
  canCreate: boolean;
  onCreated: (id: string) => void;
}) {
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerReference, setCustomerReference] = useState('');
  const [shipTo, setShipTo] = useState('');
  const [materialNumber, setMaterialNumber] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [cuttingLengthMeters, setCuttingLengthMeters] = useState('');
  const [numberOfCuts, setNumberOfCuts] = useState('');
  const [drumType, setDrumType] = useState('');
  const [drumQuantity, setDrumQuantity] = useState('');
  const [availableStockQuantity, setAvailableStockQuantity] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; message: string; kind?: string } | null>(null);
  const [lastOk, setLastOk] = useState<string | null>(null);

  if (!canCreate) {
    return (
      <Card>
        <p className="text-sm text-muted">Direct MTS requires internal Sales permissions.</p>
      </Card>
    );
  }

  const canSubmit =
    customerId.trim() && materialNumber.trim() && Number(quantity) > 0;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await createDirectMtsSalesOrderApi(token, {
        customerId: customerId.trim(),
        customerName: customerName.trim() || undefined,
        customerReference: customerReference.trim() || undefined,
        shipTo: shipTo.trim() || undefined,
        idempotencyKey: idempotencyKey.trim() || undefined,
        lines: [
          {
            materialNumber: materialNumber.trim(),
            quantity: Number(quantity),
            unitPrice: unitPrice !== '' ? Number(unitPrice) : undefined,
            cuttingLengthMeters: cuttingLengthMeters !== '' ? Number(cuttingLengthMeters) : undefined,
            numberOfCuts: numberOfCuts !== '' ? Number(numberOfCuts) : undefined,
            drumType: drumType.trim() || undefined,
            drumQuantity: drumQuantity !== '' ? Number(drumQuantity) : undefined,
            availableStockQuantity:
              availableStockQuantity !== '' ? Number(availableStockQuantity) : undefined,
          },
        ],
      });
      setLastOk(
        `Created ${result.salesOrder.salesOrderNumber} · ${orderOriginLabel(result.salesOrder.orderOrigin)} · ${orderFulfillmentModeLabel(result.salesOrder.orderFulfillmentMode)} · ${integrationStatusLabel(result.salesOrder.integrationStatus)}`
      );
      setConfirmOpen(false);
      onCreated(result.salesOrder.id);
    } catch (err) {
      setError(formatFulfillmentError(err));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-[18px]">
      <Card title="Direct MTS sales order">
        <div className="flex items-start gap-2.5 text-sm text-ink">
          <Package className="mt-0.5 h-5 w-5 shrink-0 text-brand-500" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p>No quotation or commercial commitment. Cable must be MTS or MTO_MTS (server-enforced).</p>
            <p className="text-muted">
              MTO-only cables are rejected with a clear error — use Quotation → commercial approval → sales order
              instead. Stock quantity is an optional snapshot, not live inventory.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-[14px] font-semibold text-ink">Customer</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Customer ID" required>
              <Input value={customerId} onChange={(e) => setCustomerId(e.target.value)} placeholder="Customer key / code" />
            </Field>
            <Field label="Customer name">
              <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </Field>
            <Field label="Customer PO / reference">
              <Input value={customerReference} onChange={(e) => setCustomerReference(e.target.value)} />
            </Field>
            <Field label="Ship to">
              <Input value={shipTo} onChange={(e) => setShipTo(e.target.value)} />
            </Field>
          </div>
        </fieldset>
        <fieldset className="min-w-0 mt-5">
          <legend className="mb-2 text-[14px] font-semibold text-ink">Cable</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Material number" required>
              <Input
                value={materialNumber}
                onChange={(e) => setMaterialNumber(e.target.value)}
                placeholder="MTS-eligible cable material #"
              />
            </Field>
            <Field label="Quantity" required>
              <Input type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
            <Field label="Unit price">
              <Input type="number" min={0} step="any" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
            </Field>
          </div>
        </fieldset>
        <fieldset className="min-w-0 mt-5">
          <legend className="mb-2 text-[14px] font-semibold text-ink">Cutting and drums</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Cutting length (m)">
              <Input
                type="number"
                min={0}
                step="any"
                value={cuttingLengthMeters}
                onChange={(e) => setCuttingLengthMeters(e.target.value)}
              />
            </Field>
            <Field label="Number of cuts">
              <Input type="number" min={0} value={numberOfCuts} onChange={(e) => setNumberOfCuts(e.target.value)} />
            </Field>
            <Field label="Drum type">
              <Input value={drumType} onChange={(e) => setDrumType(e.target.value)} />
            </Field>
            <Field label="Drum quantity">
              <Input type="number" min={0} step="any" value={drumQuantity} onChange={(e) => setDrumQuantity(e.target.value)} />
            </Field>
            <Field label="Available stock snapshot">
              <Input
                type="number"
                min={0}
                step="any"
                value={availableStockQuantity}
                onChange={(e) => setAvailableStockQuantity(e.target.value)}
              />
            </Field>
            <Field label="Idempotency key" hint="Optional — same key returns the same order">
              <Input value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} />
            </Field>
          </div>
        </fieldset>

        <div className="mt-4 space-y-2">
          {!canSubmit && (
            <DisabledActionHint>
              {!customerId.trim()
                ? 'Direct MTS unavailable: Customer ID is required.'
                : !materialNumber.trim()
                  ? 'Direct MTS unavailable: material number is required. MTO-only cables are rejected by the server — create an approved quotation first for those.'
                  : !(Number(quantity) > 0)
                    ? 'Direct MTS unavailable: quantity must be greater than zero.'
                    : 'Direct MTS unavailable: complete required fields.'}
            </DisabledActionHint>
          )}
          <div className="flex justify-end">
            <Button
              variant="primary"
              leadingIcon={Plus}
              disabled={!canSubmit || busy}
              onClick={() => setConfirmOpen(true)}
            >
              Create Direct MTS order
            </Button>
          </div>
        </div>
      </Card>

      {error && <FulfillmentExceptionAlert title={error.title} message={error.message} kind={error.kind as never} />}
      {lastOk && <DoneNote>{lastOk}</DoneNote>}

      <ConfirmCreateDialog
        open={confirmOpen}
        title="Confirm Direct MTS order"
        confirmLabel="Create sales order"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void submit()}
        summary={
          <>
            <p>
              Create MTS order for <strong>{materialNumber}</strong> × {quantity} for customer{' '}
              <strong>{customerId}</strong>
              {customerName ? ` (${customerName})` : ''}.
            </p>
            <p>No commercial commitment will be created. MTO-only cables will be rejected by the server.</p>
          </>
        }
      />
    </div>
  );
}
