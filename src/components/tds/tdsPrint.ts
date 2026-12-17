import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';
import { TDS_CSS, TDS_LOGO_PATH, TdsDocument } from './TdsDocument';
import { printIsolatedHtml } from '../../utils/isolatedPrint';

/** Complete standalone HTML document of the sheet (one A4 page), ready to print or "Save as PDF". */
export function buildTdsHtmlDocument(sheet: TdsSheet, logoSrc: string): string {
  const body = renderToStaticMarkup(React.createElement(TdsDocument, { sheet, logoSrc }));
  const title = `${sheet.documentNumber} Rev ${sheet.revision}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;padding:0;background:#fff}${TDS_CSS}</style></head><body>${body}</body></html>`;
}

/** Opens the browser print dialog for the sheet (choose "Save as PDF" for a file). */
export function printTds(sheet: TdsSheet) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  printIsolatedHtml(buildTdsHtmlDocument(sheet, `${origin}${TDS_LOGO_PATH}`));
}
