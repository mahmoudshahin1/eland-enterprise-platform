import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isUnconfirmedContactRecord,
  isUnverifiedCustomerRecord,
  safeContactDisplayName,
  safeCustomerDisplayName,
  UNCONFIRMED_CONTACT_DISPLAY,
  UNVERIFIED_CUSTOMER_DISPLAY,
} from './safeDisplayLabels';

describe('safeDisplayLabels', () => {
  it('masks confirmed unverified customer records using stable business keys even with synthetic CUIDs', () => {
    const customerA = {
      id: 'synthetic-cuid-staging-001',
      code: 'C-TEST-STD',
      name: 'Energya Test Customer (Standard)',
    };
    const customerB = {
      id: 'synthetic-cuid-staging-002',
      code: 'TEST-STANDARD-001',
      name: 'Energya Standard Test Customer',
    };

    assert.equal(isUnverifiedCustomerRecord(customerA), true);
    assert.equal(safeCustomerDisplayName(customerA), UNVERIFIED_CUSTOMER_DISPLAY);
    assert.equal(isUnverifiedCustomerRecord(customerB), true);
    assert.equal(safeCustomerDisplayName(customerB), UNVERIFIED_CUSTOMER_DISPLAY);
  });

  it('masks confirmed unconfirmed inquiry contacts using business keys with synthetic CUIDs', () => {
    const vipInquiry = {
      inquiryId: 'synthetic-inq-vip-999',
      inquiryNumber: 'INQ26-00003',
      customerCode: 'C-ELAND',
      contactPerson: 'Test VIP Customer (ELAND Cables)',
    };
    const stdInquiry = {
      inquiryId: 'synthetic-inq-std-999',
      inquiryNumber: 'INQ26-00005',
      customerCode: 'C-TEST-STD',
      contactPerson: 'Test Standard Customer',
    };

    assert.equal(isUnconfirmedContactRecord(vipInquiry), true);
    assert.equal(safeContactDisplayName(vipInquiry), UNCONFIRMED_CONTACT_DISPLAY);
    assert.equal(isUnconfirmedContactRecord(stdInquiry), true);
    assert.equal(safeContactDisplayName(stdInquiry), UNCONFIRMED_CONTACT_DISPLAY);
  });

  it('auto-reveals updated verified names without mutating input objects', () => {
    const updatedCustomer = {
      id: 'cmxhd8szt003ny8j4i6gyru0g',
      code: 'C-TEST-STD',
      name: 'Delta Industrial Cables Ltd',
    };
    const updatedContact = {
      inquiryId: 'cmxn1485a001jn4011oa63ome',
      inquiryNumber: 'INQ26-00003',
      customerCode: 'C-ELAND',
      contactPerson: 'Eng. David Smith',
    };
    const frozenInput = Object.freeze({
      id: 'synthetic-id',
      code: 'C-TEST-STD',
      name: 'Energya Test Customer (Standard)',
    });

    assert.equal(safeCustomerDisplayName(updatedCustomer), 'Delta Industrial Cables Ltd');
    assert.equal(safeContactDisplayName(updatedContact), 'Eng. David Smith');
    assert.equal(safeCustomerDisplayName(frozenInput), UNVERIFIED_CUSTOMER_DISPLAY);
    assert.equal(frozenInput.name, 'Energya Test Customer (Standard)');
  });

  it('does NOT mask legitimate customer or contact names containing Test, Demo, Sample, or Pending', () => {
    const legitimateCustomers = [
      { id: 'c-1', code: 'C-LABS', name: 'Global Testing Labs Ltd' },
      { id: 'c-2', code: 'C-DEMO', name: 'Demolition & Power Engineering Co' },
      { id: 'c-3', code: 'C-SAMP', name: 'SampleWorks Cable Infrastructure' },
      { id: 'c-4', code: 'C-PEND', name: 'Pendingham Contracting PLC' },
      { id: 'c-5', code: 'C-TEST-STD', name: 'Real Test Engineering Co' },
    ];
    for (const c of legitimateCustomers) {
      assert.equal(isUnverifiedCustomerRecord(c), false, `Unexpected mask for ${c.name}`);
      assert.equal(safeCustomerDisplayName(c), c.name);
    }

    const legitimateContacts = [
      { inquiryId: 'i-1', inquiryNumber: 'INQ26-00999', customerCode: 'C-LABS', contactPerson: 'Testa Rossi' },
      { inquiryId: 'i-2', inquiryNumber: 'INQ26-00998', customerCode: 'C-DEMO', contactPerson: 'Demosthenes Papadopoulos' },
      { inquiryId: 'i-3', inquiryNumber: 'INQ26-00997', customerCode: 'C-SAMP', contactPerson: 'Sam Sampleton' },
      { inquiryId: 'i-4', inquiryNumber: 'INQ26-00996', customerCode: 'C-PEND', contactPerson: 'Arthur Pendelton' },
    ];
    for (const q of legitimateContacts) {
      assert.equal(isUnconfirmedContactRecord(q), false, `Unexpected mask for ${q.contactPerson}`);
      assert.equal(safeContactDisplayName(q), q.contactPerson);
    }
  });
});
