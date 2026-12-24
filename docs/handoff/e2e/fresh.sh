#!/bin/bash
# Reset the e2e quotations and run the given steps (default: all, in plan order). Paths and env files: env.sh.
# elandStageTrack reads the Eland customer's own requests, and only r2Customer makes one (resetFlow.mts below
# removes every quotation first): keep it after r2Customer (scripts/e2eStepOrder.test.ts).
ORDER_DEFAULT=appBoot,allAccountsSignIn,salesCreate,salesSendTO,salesSendCosting,salesNewQuotationFromCatalog,toBox,toPage,toDecisionsQa,procurementReply,toReleaseQa,toQbExport,toQbReturnToSales,toQcReject,managerDashboard,engineerDelegate,costingBox,costingPreview,costingScrap,salesQuotationPage,salesListFilters,salesTakeOwnership,planningView,salesBack,salesVersions,elandView,marketRefresh,salesOfferHeader,fullPathApproved,salesCustomerReplyOnBehalf,fullPathNewCable,r2SalesManager,r2ManagerApprovePricing,r2Finance,r2Admin,r2CostProc,r2Customer,r2VipInternal,elandStageTrack,r2TOManager,r13OwnEngineer,r13OwnManager,r13OwnCosting,r13OwnSales,r13OwnPlanning,r13OwnAdmin,r13PlanningFollow,r13ProfileSwitch,r13ManagerPilots,r13UrgentSales,r13UrgentManager,r13UrgentTO,r13UrgentSalesFiles,r13UrgentCosting,r13UrgentAdmin,r13CuttingRow,r13ToPilotEngineer,r13ToPilotManager,r13LateEngineer,r13LateManager,r13LateCosting,r13LateProcurement,r13LateSales,r13LatePlanning,r13LateAdmin,r13PackingEngineer,r13PackingManager,r13PackingEngineerAfter,r13PackingCosting,r13PackingSales,r13PackingCostingScreen,r13LaggingEngineer,r13LaggingOther,r13LaggingCostingScreen,r13LaggingManager,r13LaggingSales,r13ContainersEngineer,r13ContainersOther,r13ContainersManager,r13ContainersEngineerFinal,r13ContainersDrumChange,r13ContainersArrange,r13ContainersArrangeReader,r13MatchingEngineer,r13MatchingReader,r13MatchingSales,r13ImportEngineer,r13ImportOwnBatch,r13ImportManager,r13ImportAdmin,r13ImportAfter,r13DrumsEngineer,r13DrumsManager,r13DrumsQuotation,r13VersionsReader,r13VersionsEngineer,r13VersionsMaster,r13SoPlanning,r13SoManager,r13SoOtherRep,r13SoOwner,r13SoPlanningAfter,r13ApprovedTdsEngineer,r13ApprovedTdsIssue
source "$(dirname "${BASH_SOURCE[0]}")/env.sh" || exit 1
e2e_check_db || exit 1
# The steps drive only the server server.sh (or cleanInstall.sh) started, never another one on the port.
e2e_require_server || exit 1
[ -n "$TEST_ACCOUNTS_PASSWORD" ] || { echo "[e2e] TEST_ACCOUNTS_PASSWORD is not set (in the shell, or in E2E_PW_FILE)." >&2; exit 1; }
# Rebuild the run bundle from the app first: the normal bundle (no E2E_NODE_BUILTINS=lenient) unless that
# flag is set on purpose. E2E_SKIP_BUILD=1 reuses the existing bundle (the harness still refuses a lenient one).
if [ "$E2E_SKIP_BUILD" != "1" ]; then node "$E2E_SCRIPTS/build.mjs" || exit 1; fi
cd "$E2E_APP_ROOT" || exit 1
npx tsx "$E2E_SCRIPTS/resetFlow.mts" || exit 1
npx tsx "$E2E_SCRIPTS/seedMasters.mts" > /dev/null || exit 1
npx tsx "$E2E_SCRIPTS/seedUnownedQuotation.mts" > /dev/null || exit 1
rm -f "${E2E_STATE:-$E2E_WORK/state.json}"
cd "$E2E_SCRIPTS" && E2E_ORDER=${E2E_ORDER:-$ORDER_DEFAULT} node run.mjs "$@"
