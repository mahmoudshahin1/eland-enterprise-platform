import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { orderFigures, orderLineKm } from './salesOrderReleaseService';

describe('order line km: a part release states its part, any other order its metres', () => {
  // An older part release: 2 km of a 4000 m line that kept the whole length.
  const part = { quantity: 2, quantityUom: 'KM', lengthMeters: 4000 };
  // An older direct order: 4 drums stated as the quantity of a 1000 m line.
  const drums = { quantity: 4, quantityUom: 'KM', lengthMeters: 1000 };
  it('reads the quantity of an agreement release and the metres of a direct order', () => {
    assert.equal(orderLineKm({ agreementReleaseId: 'r1' }, part), 2);
    assert.equal(orderLineKm({ agreementReleaseId: null }, drums), 1);
    assert.equal(orderLineKm({}, { quantity: 1, lengthMeters: 500 }), 0.5);
    const figures = orderFigures({ currency: 'USD', paymentTerms: null, createdAt: new Date(), agreementReleaseId: 'r1', lines: [part] } as never);
    assert.equal(figures.totalQuantityKm, 2);
  });
});
