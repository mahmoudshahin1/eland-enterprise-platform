import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { checkDatabase } from './src/server/db';
import { applyCors, applySecurityHeaders, createRequestRateLimit, trustedProxyHops, singleSlashes } from './src/server/httpSecurity';
import { masterDataRouter, platformDbRouter } from './src/server/masterDataRoutes';
import { importCenterRouter } from './src/server/importCenter/routes';
import { marketMetalImportRouter } from './src/server/marketMetalImportRoutes';
import { marketPriceRouter } from './src/server/market/marketPriceRoutes';
import { masterDataCutoverRouter } from './src/server/masterDataCutoverRoutes';
import { masterDataExportRouter } from './src/server/masterDataExportRoutes';
import { cableAuthorityRouter, technicalOfficeRouter } from './src/server/cableAuthorityRoutes';
import { tdsRouter } from './src/server/tds/tdsRoutes';
import { salesOrderRouter } from './src/server/salesOrderCreationRoutes';
import { technicalOfficeRequestRouter } from './src/server/technicalOfficeRequestRoutes';
import { outlookBridgeRouter } from './src/server/email/outlookBridgeRoutes';
import { customCableRouter } from './src/server/customCableRequestRoutes';
import { salesWorkbenchRouter } from './src/server/salesWorkbenchRoutes';
import { orgStructureRouter } from './src/server/orgStructureRoutes';
import { costingRouter } from './src/server/costingRoutes';
import { costingAdminRouter } from './src/server/costingAdminRoutes';
import { costingCostSheetAdminRouter } from './src/server/costingCostSheetAdminRoutes';
import { platformAdminRouter } from './src/server/platformAdminRoutes';
import { v2PlatformRouter } from './src/server/v2PlatformRoutes';
import { v2InquiryConfigurationRouter } from './src/server/v2InquiryConfigurationRoutes';
import { v2CableSearchRouter } from './src/server/v2CableSearchRoutes';
import { containerStudyRouter } from './src/server/containerStudyRoutes';
import { shippingCostRouter } from './src/server/shippingCostRoutes';
import { customerShippingCostRouter } from './src/server/customerShippingCostRoutes';
import { shipmentCostSnapshotRouter } from './src/server/shipmentCostSnapshotRoutes';
import { financialOfferSnapshotRouter } from './src/server/financialOfferSnapshotRoutes';
import { workflowRouter } from './src/server/workflowRoutes';
import { notificationRouter } from './src/server/notificationRoutes';
import { inquiriesRouter, quotationsRouter } from './src/server/commercialRoutes';
import { customerServiceRouter } from './src/server/customerServiceRoutes';
import { pricingMasterRouter, commercialPricingRouter, attachQuotationPricingRoutes } from './src/server/commercialPricingRoutes';
import {
  attachCommercialApprovalRoutes,
  agreementReleasesRouter,
  commercialCommitmentsRouter,
  epcSalesOrdersRouter,
  salesAgreementsRouter,
} from './src/server/commercialCommitmentRoutes';
import { identityAuthRouter } from './src/server/identityAuthRoutes';
import { adminIdentityRouter } from './src/server/adminIdentityRoutes';
import { adminCustomerRouter } from './src/server/adminCustomerRoutes';
import { masterReferenceRouter } from './src/server/masterReferenceRoutes';
import { customerCableRequestRouter } from './src/server/customerCableRequestRoutes';
import { rfqIntakeRouter } from './src/server/rfqIntakeRoutes';
import { cableImportRouter } from './src/server/cableLibrary/cableImportRoutes';
import { cableVersionRouter } from './src/server/cableVersions/cableVersionRoutes';
import { salesOrderRevisionRouter } from './src/server/salesOrderRevisions/salesOrderRevisionRoutes';
import { crmRouter } from './src/server/crmRoutes';
import { crmModuleRouter } from './src/server/crmModuleRoutes';
import { salesOrderReleaseRouter } from './src/server/salesOrderReleaseRoutes';
import { logisticsRouter } from './src/server/logisticsRoutes';
import { inquiryLifecycleRouter } from './src/server/inquiryLifecycleRoutes';
import { customerPortalRouter } from './src/server/customerPortalRoutes';
import { fileRouter } from './src/server/fileRoutes';
import { bomVersionRouter } from './src/server/bomVersionRoutes';
import { technicalClarificationRouter } from './src/server/technicalClarificationRoutes';
import { quotationFlowRouter } from './src/server/quotationFlowRoutes';
import { packingRouter } from './src/server/packing/packingRoutes';
import { liveRouter } from './src/server/live/liveRoutes';
import { postAiAssistant } from './src/server/aiAssistantHandler';
import { createCompanyInactiveGate } from './src/server/companyInactiveGuard';
import { createAccessGate } from './src/server/accessGate';
import { actorFromAuthorizationHeader } from './src/server/auth';
import { answerUnhandledError, createBodyReader } from './src/server/requestBody';
import { hideInternalErrorText } from './src/server/errorDetailGuard';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3847;

app.disable('x-powered-by');
app.set('trust proxy', trustedProxyHops());
app.use(singleSlashes);
app.use(applySecurityHeaders);
app.use(applyCors);
// How large a request may be depends on who sends it and where (src/server/requestBody.ts).
// Normalize URL path if serverless proxy or rewrite stripped the /api prefix (Vercel serverless only)
if (process.env.VERCEL) {
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith('/api') && !req.url.startsWith('/health')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
    next();
  });
}

app.use(hideInternalErrorText);
app.use(createRequestRateLimit((authorization) => actorFromAuthorizationHeader(authorization).id));
app.use(createBodyReader());

// A6: a customer of an INACTIVE company gets 403 COMPANY_INACTIVE on every /api request except sign-in, refresh,
// logout, password reset and health (src/server/companyInactiveGuard.ts).
app.use('/api', createCompanyInactiveGate());
// One table says which department calls which part of the server, and nobody without a session (src/domain/accessPolicy.ts).
app.use('/api', createAccessGate());
app.use('/api/auth', identityAuthRouter);
app.use('/api/admin', adminIdentityRouter);
app.use('/api/admin', adminCustomerRouter);
app.use('/api/master', masterReferenceRouter);

app.post('/api/ai/assistant', postAiAssistant);

app.get(['/health', '/api/health', '/api/platform/health'], async (_req, res) => {
  const db = await checkDatabase();
  res.status(200).json({
    ok: true,
    service: 'energya-connect',
    architecture: 'modular-monolith',
    // Yes or no only: anybody can read this page, and the reason (server, port, path) is in the server's own log.
    database: { ok: db.ok, postgresql: db.postgresql, prisma: db.prisma },
  });
});

app.get('/api/platform/status', async (_req, res) => {
  const db = await checkDatabase();
  res.json({
    persistence: db.ok ? 'POSTGRESQL_SOT_WITH_LOCALSTORAGE_COMPAT' : 'BROWSER_LOCAL_AND_PROCESS_MEMORY',
    postgresql: db.ok,
    nestjs: false,
    prisma: Boolean(process.env.DATABASE_URL),
    d365DomainAdapters: 'NOT_IMPLEMENTED',
    note: 'GET /api/d365/sync-status remains a prototype stub and must not be treated as live ERP connectivity. localStorage remains until each domain is fully cut over.',
    database: db,
  });
});

app.use('/api/platform', platformDbRouter);
app.use('/api/master', masterDataRouter);
app.use('/api/import-center', importCenterRouter);
app.use('/api/master', marketMetalImportRouter);
app.use('/api/market-prices', marketPriceRouter);
app.use('/api/master', masterDataCutoverRouter);
app.use('/api/master', masterDataExportRouter);
app.use('/api/master/commercial-pricing-rules', pricingMasterRouter);
app.use('/api/mail/bridge', outlookBridgeRouter);
app.use('/api/cables', tdsRouter);
app.use('/api/cables', cableAuthorityRouter);
app.use('/api/technical-office', technicalOfficeRouter);
app.use('/api/customer/cable-requests', customerCableRequestRouter);
app.use('/api/customer', customerPortalRouter);
app.use('/api/files', fileRouter);
app.use('/api/admin/bom-versions', bomVersionRouter);
app.use('/api/custom-cable-requests', customCableRouter);
app.use('/api/sales-workbench', salesWorkbenchRouter);
app.use('/api/quotation-flow', quotationFlowRouter);
app.use('/api/packing', packingRouter);
app.use('/api/org', orgStructureRouter);
app.use('/api/costing', costingRouter);
app.use('/api/admin/costing/costsheet', costingCostSheetAdminRouter);
app.use('/api/admin/costing', costingAdminRouter);
app.use('/api/admin/platform', platformAdminRouter);
app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
app.use('/api/v2/cables', v2CableSearchRouter);
app.use('/api/v2/workflows', workflowRouter);
app.use('/api/notifications', notificationRouter);
app.use('/api/live', liveRouter);
app.use('/api/v2', containerStudyRouter);
app.use('/api/v2', shippingCostRouter);
app.use('/api/v2', customerShippingCostRouter);
app.use('/api/v2', shipmentCostSnapshotRouter);
app.use('/api/v2', financialOfferSnapshotRouter);
app.use('/api/v2', v2PlatformRouter);
app.use('/api/commercial-pricing', commercialPricingRouter);
app.use('/api/inquiry-lifecycle', inquiryLifecycleRouter);
app.use('/api/inquiries', salesOrderRouter);
app.use('/api/inquiries', technicalOfficeRequestRouter);
app.use('/api/inquiries', inquiriesRouter);
app.use('/api/customer-service', customerServiceRouter);
attachQuotationPricingRoutes(quotationsRouter);
attachCommercialApprovalRoutes(quotationsRouter);
app.use('/api/quotations', quotationsRouter);
app.use('/api/commercial-commitments', commercialCommitmentsRouter);
app.use('/api/commercial/clarifications', technicalClarificationRouter);
app.use('/api/sales-orders', salesOrderRevisionRouter);
app.use('/api/sales-orders', epcSalesOrdersRouter);
app.use('/api/sales-agreements', salesAgreementsRouter);
app.use('/api/agreement-releases', agreementReleasesRouter);
app.use('/api/rfq-intake', rfqIntakeRouter);
app.use('/api/cable-library', cableImportRouter);
app.use('/api/cable-versions', cableVersionRouter);
app.use('/api/crm', crmRouter);
app.use('/api/crm', crmModuleRouter);
app.use('/api/order-release', salesOrderReleaseRouter);
app.use('/api/logistics', logisticsRouter);

// Enterprise Integrations Status API
app.get('/api/d365/sync-status', (_req, res) => {
  res.json({
    connected: false,
    status: 'NOT_CONNECTED',
    erpSystem: 'Microsoft Dynamics 365 Finance & Operations',
    lastSync: null,
    entityCounts: null,
    syncHealth: 'NOT_CONNECTED',
    note: 'D365 F&O is not integrated. Domain adapters return NOT_IMPLEMENTED. This endpoint must not report connected:true.',
  });
});

app.get('/api/advaris/mes-status', (_req, res) => {
  res.json({
    connected: false,
    status: 'NOT_CONNECTED',
    mesSystem: 'Advaris Cable MES',
    activeProductionLines: null,
    efficiencyOEE: null,
    liveJobs: null,
    syncHealth: 'NOT_CONNECTED',
    note: 'Advaris MES is not connected. Shop-floor metrics are not live.',
  });
});

// A request of the API that failed on the way gets a plain answer; startServer() does the same for the pages.
app.use('/api', answerUnhandledError);

// A failure nobody waited for is written in the log: one bad request must not stop the server for everybody.
process.on('unhandledRejection', (reason) => console.error('[server] unhandled rejection', reason));

// Setup Vite Development or Static Production Middleware
async function startServer() {
  // Unmatched /api/* requests must never fall through to Vite or the SPA index.html.
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API route not found.',
      hint: 'If this route was recently added, restart the dev server (npm run dev) or rebuild production (npm run build). Express does not hot-reload new API routes.',
      method: req.method,
      path: req.originalUrl,
    });
  });

  // Source workbooks are only served through GET /api/master/source-files/:name (authenticated, allow-listed).
  // The old public /source/* URLs must answer 404, never the SPA index.html.
  app.use('/source', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const viteModule = await (Function('return import("vite")')() as Promise<{
      createServer: (options: any) => Promise<any>;
    }>);
    const vite = await viteModule.createServer({
      server: { middlewareMode: true, allowedHosts: true, host: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({
          error: 'API route not found.',
          hint: 'Rebuild production (npm run build) so server.cjs includes the latest API routes.',
          method: req.method,
          path: req.originalUrl,
        });
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(answerUnhandledError);

  // Bind IPv6 unspecified so ::1 and 127.0.0.1 both work (Cursor Preview often uses IPv6 localhost).
  const HOST = process.env.HOST || '0.0.0.0';

  app.listen(PORT, HOST, () => {
    console.log(`Energya Connect Platform running on http://${HOST}:${PORT}`);
    // rc8: say at boot whether notification e-mails are really sent (no secrets are printed).
    void import('./src/server/email/mailConfig').then(({ readMailConfig }) => {
      const mail = readMailConfig();
      if (mail.transport === 'smtp') console.log(`[email] ON — SMTP ${mail.host}:${mail.port} (${mail.security})${mail.testTo.length ? ' · TEST MODE' : ''}`);
      else if (mail.transport === 'outlook')
        console.log(`[email] ON — Outlook bridge${mail.bridgeToken ? '' : ' · MAIL_BRIDGE_TOKEN missing or shorter than 32 characters: the bridge will be refused'}`);
      else console.log('[email] OFF — notifications stay in the outbox. Set MAIL_TRANSPORT=smtp (SMTP_*) or MAIL_TRANSPORT=outlook (MAIL_BRIDGE_TOKEN) to send.');
    });
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export default app;
export { app };


