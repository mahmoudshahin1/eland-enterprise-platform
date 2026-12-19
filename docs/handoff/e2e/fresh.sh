#!/bin/bash
# Reset the e2e quotations and run the given steps (default: all, in plan order).
ORDER_DEFAULT=appBoot,allAccountsSignIn,salesCreate,salesSendTO,salesSendCosting,salesNewQuotationFromCatalog,toBox,toPage,toDecisionsQa,procurementReply,toReleaseQa,toQbExport,toQbReturnToSales,toQcReject,managerDashboard,engineerDelegate,costingBox,costingPreview,costingScrap,salesQuotationPage,salesListFilters,salesTakeOwnership,planningView,salesBack,salesVersions,elandView,elandStageTrack,marketRefresh,salesOfferHeader,fullPathApproved,salesCustomerReplyOnBehalf,fullPathNewCable,r2SalesManager,r2ManagerApprovePricing,r2Finance,r2Admin,r2CostProc,r2Customer,r2VipInternal,r2TOManager
# Rebuild the run bundle from the worktree first: the normal bundle (no E2E_NODE_BUILTINS=lenient) unless that
# flag is set on purpose. E2E_SKIP_BUILD=1 reuses the existing bundle (the harness still refuses a lenient one).
if [ "$E2E_SKIP_BUILD" != "1" ]; then node /home/user/e2e-scripts/build.mjs || exit 1; fi
cd /home/user/wt-ui && source /home/user/e2eenv.sh && npx tsx /home/user/e2e-scripts/resetFlow.mts || exit 1; npx tsx /home/user/e2e-scripts/seedMasters.mts > /dev/null || exit 1; npx tsx /home/user/e2e-scripts/seedUnownedQuotation.mts > /dev/null || exit 1; rm -f /home/user/e2e-scripts/state.json
cd /home/user/e2e-scripts && source /home/user/e2epw.sh && E2E_ORDER=${E2E_ORDER:-$ORDER_DEFAULT} node run.mjs "$@"
