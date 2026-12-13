import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BulkDeleteLinesConfirmModal,
  CableLinesSelectionBar,
  CableLinesToolbarLeft,
  executeDeleteSelectedLines,
} from './CommercialInquiryDetail';

describe('T20/T21 Cable Lines toolbar and bulk delete', () => {
  it('omits Add from Template, Import from Excel, and duplicate header Delete (N) buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(CableLinesToolbarLeft, {
        isEditable: true,
        isCustomer: true,
        canExport: true,
        hasSingleSelection: false,
        onAddLine: () => {},
        onExportExcel: () => {},
        onEditSelected: () => {},
        onDuplicateSelected: () => {},
        onMoveUp: () => {},
        onMoveDown: () => {},
      })
    );
    assert.match(html, /Add Cable Line/);
    assert.match(html, /Export Excel/);
    assert.doesNotMatch(html, /Add from Template/);
    assert.doesNotMatch(html, /Import from Excel/);
    assert.doesNotMatch(html, /Delete \(/);
  });

  it('renders Delete Selected in the selection bar and confirmation modal for multi-line delete', () => {
    const barHtml = renderToStaticMarkup(
      React.createElement(CableLinesSelectionBar, {
        selectedCount: 2,
        hasSingleSelection: false,
        deleting: false,
        onEditSelected: () => {},
        onOpenCuttingDrums: () => {},
        onDuplicateSelected: () => {},
        onMoveUp: () => {},
        onMoveDown: () => {},
        onRequestTo: () => {},
        onDeleteSelected: () => {},
      })
    );
    assert.match(barHtml, /2 selected/);
    assert.match(barHtml, /Delete Selected/);

    const modalHtml = renderToStaticMarkup(
      React.createElement(BulkDeleteLinesConfirmModal, {
        count: 2,
        busy: false,
        onCancel: () => {},
        onConfirm: () => {},
      })
    );
    assert.match(modalHtml, /Delete 2 cable lines\? This cannot be undone\./);
  });

  it('deletes all checked lines sequentially via executeDeleteSelectedLines, reloads once, clears selection, and notifies summary', async () => {
    const deleted: string[] = [];
    let reloadCount = 0;
    let cleared = false;
    const notices: string[] = [];

    const count = await executeDeleteSelectedLines({
      jwtToken: 'tok',
      inquiryId: 'inq-1',
      lineIds: ['line-1', 'line-2'],
      deleteLineApi: async (_token, _inqId, lineId) => {
        deleted.push(lineId);
      },
      reload: async () => {
        reloadCount += 1;
      },
      clearSelection: () => {
        cleared = true;
      },
      notify: (msg) => {
        notices.push(msg);
      },
    });

    assert.equal(count, 2);
    assert.deepEqual(deleted, ['line-1', 'line-2']);
    assert.equal(reloadCount, 1);
    assert.equal(cleared, true);
    assert.deepEqual(notices, ['2 lines deleted.']);
  });
});
