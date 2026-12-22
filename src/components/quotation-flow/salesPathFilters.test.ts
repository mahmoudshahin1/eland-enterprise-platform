import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesCreatedDay, salesDateRangeProblem, salesLinkFilterText, salesListAddress, salesListQuery, salesPathFiltersFrom, type SalesPathFilters } from './salesPathFilters';
import { cairoYmd } from '../../domain/technicalOfficeMetrics';
import { salesFiltersFromSearch } from '../dashboard/dashboardLinks';
import { salesListSearch } from '../../app/salesWorkspaceRoute';

const base: SalesPathFilters = { scope: 'mine', status: '', region: '', search: '' };

describe('Sales list filters in the address (B1)', () => {
  it('writes only what is set, and keeps the tab and the marked row', () => {
    assert.equal(salesListAddress('?tab=quotations', base, 1, 'mine'), '?tab=quotations');
    const full: SalesPathFilters = {
      ...base,
      scope: 'all',
      status: 'COSTING',
      region: 'LOCAL',
      search: ' acme ',
      customer: 'Delta Grid',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
      owner: 'u7',
      transactionType: 'Tender Inquiry',
      hasAttachments: true,
      pageSize: 50,
    };
    const address = salesListAddress('?tab=quotations&selected=q1&scope=mine', full, 3, 'mine');
    const p = new URLSearchParams(address);
    assert.equal(p.get('tab'), 'quotations');
    assert.equal(p.get('selected'), 'q1');
    assert.equal(p.get('scope'), 'all');
    assert.equal(p.get('q'), 'acme');
    assert.equal(p.get('type'), 'Tender Inquiry');
    assert.equal(p.get('attachments'), '1');
    assert.equal(p.get('pageSize'), '50');
    assert.equal(p.get('page'), '3');
  });

  it('reads back to the same filters (a reload or Back keeps them)', () => {
    const filters: SalesPathFilters = { ...base, status: 'SALES', customer: 'Delta Grid', dateFrom: '2026-12-01', dateTo: '2026-12-31', owner: 'u7', transactionType: 'Sales Quotation', hasAttachments: true, pageSize: 100, search: 'sub' };
    const read = salesFiltersFromSearch(salesListAddress('?tab=quotations', filters, 2, 'mine'));
    const again = salesPathFiltersFrom(read, 'mine');
    assert.deepEqual({ ...again, whereNow: undefined, sentFrom: undefined }, { ...filters, whereNow: undefined, sentFrom: undefined, approval: undefined, region: '', scope: 'mine' });
    assert.equal(read.page, 2);
  });

  it('leaves the scope out when it is the reader\'s default (a manager still opens on All)', () => {
    assert.equal(new URLSearchParams(salesListAddress('', { ...base, scope: 'all' }, 1, 'all')).get('scope'), null);
    assert.equal(new URLSearchParams(salesListAddress('', { ...base, scope: 'mine' }, 1, 'all')).get('scope'), 'mine');
  });

  it('ignores values a link cannot carry', () => {
    const read = salesFiltersFromSearch('?dateTo=31-12-2026&type=Barter&attachments=yes&pageSize=40&page=0');
    assert.deepEqual(read, {});
  });

  it('sends the newer filters only when set, and the chosen page size', () => {
    const q = salesListQuery({ ...base, dateTo: '2026-12-31', owner: 'u7', transactionType: 'Tender Inquiry', hasAttachments: true, pageSize: 100 }, 1);
    assert.equal(q.pageSize, 100);
    assert.equal(q.dateTo, '2026-12-31');
    assert.equal(q.owner, 'u7');
    assert.equal(q.transactionType, 'Tender Inquiry');
    assert.equal(q.hasAttachments, true);
    assert.equal('owner' in salesListQuery(base, 1), false);
    assert.equal(salesListQuery({ ...base, pageSize: 40 }, 1).pageSize, 25);
  });

  it('the approval queue link: carried in the address, sent as counter=approval, named over the list, kept on reload', () => {
    const link = salesFiltersFromSearch('?tab=technical_path&approval=1&scope=all');
    assert.equal(link.approval, true);
    const filters = salesPathFiltersFrom(link, 'all');
    assert.equal(filters.approval, true);
    assert.equal(salesListQuery(filters, 1).counter, 'approval');
    assert.equal('counter' in salesListQuery({ ...filters, approval: undefined }, 1), false);
    assert.match(salesLinkFilterText({ approval: true }), /waiting for your approval/);
    assert.equal(new URLSearchParams(salesListAddress('?tab=technical_path', filters, 1, 'all')).get('approval'), '1');
    assert.equal(salesFiltersFromSearch('?approval=yes').approval, undefined, 'only 1 is a valid value');
  });

  it('says when Created from is after Created to', () => {
    assert.equal(salesDateRangeProblem({ dateFrom: '2026-12-01', dateTo: '2026-12-31' }), null);
    assert.match(salesDateRangeProblem({ dateFrom: '2026-12-31', dateTo: '2026-12-01' }) ?? '', /on or before/);
  });

  it('Back to quotations keeps the list\'s filters and marks the quotation', () => {
    assert.equal(salesListSearch(null), '?tab=quotations');
    assert.equal(salesListSearch('q1'), '?tab=quotations&selected=q1');
    const back = new URLSearchParams(salesListSearch('q2', '?tab=quotations&selected=q1&customer=Delta+Grid&dateFrom=2026-12-01&page=2&inquiry=zz'));
    assert.equal(back.get('selected'), 'q2');
    assert.equal(back.get('customer'), 'Delta Grid');
    assert.equal(back.get('dateFrom'), '2026-12-01');
    assert.equal(back.get('page'), '2');
    assert.equal(back.get('inquiry'), null);
  });

  it('shows Created as the Cairo day, the day the Created from / to filter reads', () => {
    // 22:30 UTC on 31 December is 00:30 on 1 January in Cairo (UTC+2).
    const late = '2026-12-31T22:30:00Z';
    assert.equal(cairoYmd(new Date(late)), '2027-01-01');
    assert.equal(salesCreatedDay(late, 'en-GB'), '1 Jan 2027');
    assert.equal(salesCreatedDay('2026-12-01T10:00:00Z', 'en-GB'), '1 Dec 2026');
    // Summer time (UTC+3): 21:30 UTC is already the next Cairo day.
    assert.equal(salesCreatedDay('2026-06-15T21:30:00Z', 'en-GB'), '16 Jun 2026');
    assert.equal(salesCreatedDay(null), '—');
    assert.equal(salesCreatedDay('not a date'), '—');
  });
});
