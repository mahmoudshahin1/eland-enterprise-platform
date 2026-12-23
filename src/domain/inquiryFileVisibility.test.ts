import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inquiryFileDepartmentOf,
  inquiryFileViewerOf,
  inquiryFileVisibleTo,
  isInquiryFileVisibilityValue,
  mayChooseFileVisibility,
  mayRemoveInquiryFile,
} from './inquiryFileVisibility';

const to = { userType: 'internal', roles: ['TECHNICAL_OFFICE_ENGINEER'] };
const costing = { userType: 'internal', roles: ['COSTING_USER'] };
const sales = { userType: 'internal', roles: ['SALES_REPRESENTATIVE'] };
const admin = { userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] };
const customer = { userType: 'customer', roles: ['CUSTOMER'] };

test('viewers: customer, Sales, and the technical path / admin as staff', () => {
  assert.equal(inquiryFileViewerOf(customer), 'CUSTOMER');
  assert.equal(inquiryFileViewerOf(sales), 'SALES');
  for (const actor of [to, costing, admin]) assert.equal(inquiryFileViewerOf(actor), 'STAFF');
});

test('uploading department follows the role; a customer has none', () => {
  assert.equal(inquiryFileDepartmentOf(to), 'TECHNICAL_OFFICE');
  assert.equal(inquiryFileDepartmentOf(costing), 'COSTING');
  assert.equal(inquiryFileDepartmentOf(sales), 'SALES');
  assert.equal(inquiryFileDepartmentOf(admin), 'ADMIN');
  assert.equal(inquiryFileDepartmentOf(customer), null);
});

test('only the Technical Office, Costing and administrators choose a file visibility', () => {
  assert.equal(mayChooseFileVisibility('TECHNICAL_OFFICE'), true);
  assert.equal(mayChooseFileVisibility('COSTING'), true);
  assert.equal(mayChooseFileVisibility('ADMIN'), true);
  assert.equal(mayChooseFileVisibility('SALES'), false);
  assert.equal(mayChooseFileVisibility(null), false);
});

test('an INTERNAL file is hidden from a customer and from Sales, shown to the technical path', () => {
  const file = { visibility: 'INTERNAL', uploadedByDepartment: 'TECHNICAL_OFFICE' };
  assert.equal(inquiryFileVisibleTo(file, 'CUSTOMER', { salesIssued: true }), false);
  assert.equal(inquiryFileVisibleTo(file, 'SALES', { salesIssued: true }), false);
  assert.equal(inquiryFileVisibleTo(file, 'STAFF', { salesIssued: false }), true);
});

test('a Sales-and-customer file from the Technical Office reaches Sales at once, the customer only after Sales issued', () => {
  for (const department of ['TECHNICAL_OFFICE', 'COSTING']) {
    const file = { visibility: 'SALES_AND_CUSTOMER', uploadedByDepartment: department };
    assert.equal(inquiryFileVisibleTo(file, 'SALES', { salesIssued: false }), true);
    assert.equal(inquiryFileVisibleTo(file, 'CUSTOMER', { salesIssued: false }), false);
    assert.equal(inquiryFileVisibleTo(file, 'CUSTOMER', { salesIssued: true }), true);
  }
});

test('files Sales or the customer attached stay visible to the customer, as before', () => {
  for (const department of [null, 'SALES']) {
    const file = { visibility: 'SALES_AND_CUSTOMER', uploadedByDepartment: department };
    assert.equal(inquiryFileVisibleTo(file, 'CUSTOMER', { salesIssued: false }), true);
    assert.equal(inquiryFileVisibleTo(file, 'SALES', { salesIssued: false }), true);
  }
});

test('an unknown or missing visibility hides the file from Sales and the customer (fail closed)', () => {
  for (const visibility of ['', 'PUBLIC', null, undefined, 'internal']) {
    const file = { visibility, uploadedByDepartment: null };
    assert.equal(inquiryFileVisibleTo(file, 'CUSTOMER', { salesIssued: true }), false);
    assert.equal(inquiryFileVisibleTo(file, 'SALES', { salesIssued: true }), false);
  }
});

test('visibility values: only INTERNAL and SALES_AND_CUSTOMER', () => {
  assert.equal(isInquiryFileVisibilityValue('INTERNAL'), true);
  assert.equal(isInquiryFileVisibilityValue('SALES_AND_CUSTOMER'), true);
  assert.equal(isInquiryFileVisibilityValue('internal'), false);
  assert.equal(isInquiryFileVisibilityValue(undefined), false);
});

test('a Technical Office or Costing file is removed by its own department or an administrator only', () => {
  const toFile = { uploadedByDepartment: 'TECHNICAL_OFFICE' };
  assert.equal(mayRemoveInquiryFile(toFile, 'TECHNICAL_OFFICE'), true);
  assert.equal(mayRemoveInquiryFile(toFile, 'COSTING'), false);
  assert.equal(mayRemoveInquiryFile(toFile, 'SALES'), false);
  assert.equal(mayRemoveInquiryFile(toFile, null), false);
  assert.equal(mayRemoveInquiryFile(toFile, 'ADMIN'), true);
  assert.equal(mayRemoveInquiryFile({ uploadedByDepartment: 'COSTING' }, 'COSTING'), true);
  assert.equal(mayRemoveInquiryFile({ uploadedByDepartment: 'COSTING' }, 'TECHNICAL_OFFICE'), false);
});

test('Sales and customer files keep today\u2019s removal rule (the repository checks the inquiry state)', () => {
  assert.equal(mayRemoveInquiryFile({ uploadedByDepartment: null }, null), true);
  assert.equal(mayRemoveInquiryFile({ uploadedByDepartment: 'SALES' }, 'SALES'), true);
});
