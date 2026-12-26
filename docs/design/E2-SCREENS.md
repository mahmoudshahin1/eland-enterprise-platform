# Screens still to restyle (block E2): which design page belongs to which component

Taken from the design map of 26 December 2026, checked in the code at 262b7f22. Paths are under `src/components/`.
The approved pages (shape A): https://claude.ai/artifact/KvfdMh3BuXBShmoM2dgpjZ (opens with the owner's Claude account).
What to use for each piece of a screen: [SHAPE_A.md](SHAPE_A.md). Read only the rows of the screens you were given.

Where a note says a shell is E3's, that page was restyled already; only the inside of the tab is left.

| Design screens | Title | Component | Route or how it opens | Notes |
|---|---|---|---|---|
| thome, t_today | Technical Office manager's home | home/HomePage.tsx > quotation-flow/TechnicalOfficeManagerDashboard.tsx > dashboard/look/OfficeManagerLook.tsx (OfficeWork, OfficeFlow, StateCards) | /internal (Technical Office manager) | t_today is the period switch on Today |
| t_dash | Manager's dashboard, classic look | quotation-flow/TechnicalOfficeManagerDashboard.tsx (ManagerDashboardParts, ManagerTodayPanel, ManagerEngineersPanel, BottleneckPanel) | Same page with the New design switch off | Goes if the classic look is dropped |
| t_follow, t_myfollow | Team and engineer's follow-up | dashboard/TeamFollowUpPage.tsx, dashboard/FollowUpSections.tsx | ?follow=office, team:&lt;id&gt;, engineer:&lt;id&gt;; engineer ?tab=quotations&follow=me |  |
| t_enghome | Engineer's home | home/EngineerHomePanel.tsx > dashboard/look/EngineerLook.tsx, quotation-flow/EngineerBoxCards.tsx | /internal (engineer) |  |
| t_incoming, t_received | Incoming | quotation-flow/TechnicalOfficeIncomingPage.tsx (IncomingParts, ToFlowFilters, ToFlowParts) | /internal/technical-office?tab=incoming (+ filters) |  |
| t_assign, t_assignvip | Assign a quotation or a VIP request | quotation-flow/AssignParts.tsx | Incoming, Assign | Dashboard Assign uses FlowActionDialog instead |
| s_box | Shared Box and Tracking | quotation-flow/SharedBoxTracking.tsx | Under Incoming (manager), in the box (engineer) | Listed under Technical Office in the design |
| t_box | Quotation box | quotation-flow/TechnicalOfficeQuotationBox.tsx > EngineerQuotationBox.tsx | /internal/technical-office?tab=quotations |  |
| t_quote, t_quotebox, t_quotehold, t_quoteproc, t_quoteold | Technical Office quotation | quotation-flow/TechnicalOfficeQuotationEntry.tsx > TechnicalOfficeQuotationPilot.tsx (or classic TechnicalOfficeQuotationPage.tsx), TechQuoteCablesTab.tsx, TechQuoteCableGrid.tsx, TechQuotePilotHeader.tsx | /internal/technical-office/quotations/:id | One page, the state decides |
| s_tech | Files, combined offer, question for the customer | quotation-flow/QuotationFilesPanel.tsx, CombinedOfferPanel.tsx, ClarificationPanel.tsx | Same page | Blocks of t_quote |
| t_release, t_delegate, t_returnbox, t_hold, t_toproc, t_returnsales, t_reject, s_step_assign, s_step_delegate, s_step_procreply, s_step_reject, s_step_hold, s_step_resume, s_step_return, s_step_box, s_step_proc, s_step_release, s_step_costreply, s_step_costdone, s_step_costback | Steps of the path | quotation-flow/FlowActionDialog.tsx | Buttons of TechQuoteActionBar.tsx, TechQuoteDecisions.tsx, CostingTechnicalView.tsx, DepartmentQuotationBox.tsx | One window, drawn twice in the design (t_* and s_step_*) |
| t_cutting, t_mismatch, t_discard, i_drum_choice | Cutting and drums of a cable | quotation-flow/TechQuoteCuttingRow.tsx, TechQuoteDrumRows.tsx, TechQuoteDiscardDialog.tsx, common/DrumSelectionWorkflowPanel.tsx | Open row of a cable |  |
| t_packing | Packing of a cable | quotation-flow/TechQuotePackingPanel.tsx, TechQuotePackingManual.tsx | Button Packing |  |
| t_linecable, i_cable_version, t_version | Specs, cable version, proposed cables | quotation-flow/TechQuoteLineCablePanel.tsx, cable-versions/LineCableVersion.tsx, CableVersionDifferences.tsx, cable-matching/ProposedCableCard.tsx | Open row, cable part |  |
| t_rematch | Rematch all cables | quotation-flow/TechQuoteRematchAll.tsx | Button Rematch all |  |
| t_recalc, t_delcable, t_removetds, t_removesheet | Small confirmations | quotation-flow/TechQuoteCablesTab.tsx, TechQuoteConfirmModal.tsx | Line actions |  |
| t_addcable, e_addcables | Add or build a cable | quotation-flow/TechQuoteAddCable.tsx (cable-build/CableFileImport, CableMasterBrowser, CableSpecRematchPanel; cable-upload/QuotationCableUpload, CableReviewBom) | Button Add cable | e_addcables is the same window drawn as a page. The C2 upload with BOM review of this branch has no drawing of its own |
| t_search | Search the cable library | quotation-flow/TechQuoteCableSearch.tsx | Line action |  |
| t_proposals | Proposals for the item list | quotation-flow/TechQuoteItemProposals.tsx | Cables tab |  |
| t_container, t_stacked, t_arrange | Container study | quotation-flow/TechQuoteContainerStudy.tsx, TechQuoteContainerStacking.tsx, TechQuoteContainerArrange.tsx, TechQuoteArrangeScene.tsx, inquiry-quotation/VipContainerVisualizer.tsx | Container tab |  |
| e_hub | Technical Office workspace, dashboard | internal/TechnicalOffice.tsx > technical-office/TechnicalOfficeDashboardS1.tsx | /internal/technical-office?tab=dashboard (administrator, Section Head) |  |
| e_vipassign | VIP assign | technical-office/TechnicalOfficeDispatchQueueS2.tsx | ?tab=queue |  |
| e_manager | Manager view | technical-office/TechnicalManagerOverviewS5.tsx | ?tab=overview |  |
| e_mywork | My work of the engineer | technical-office/TechnicalOfficeMyWorkS6.tsx | ?tab=my-work |  |
| e_assignone, e_escalate, e_delegate, e_resolve | Assign, escalate, delegate, resolve | technical-office/TechnicalOfficeRowMenu.tsx, TechnicalOfficeAssignControl.tsx, TechnicalOfficeDispatchQueueS2.tsx, TechnicalOfficeRequestDetailS3.tsx | Row menu, request page |  |
| e_request, e_requestnew, e_requesteng, e_reason, e_reject, e_cancelreq | VIP cable request | technical-office/TechnicalOfficeRequestDetailS3.tsx, TechnicalOfficeRequestHeader.tsx, CustomerMessagesPanel.tsx | /internal/technical-office/requests/:id |  |
| e_vip | VIP custom cables | technical-office/vip-cables/VipCustomCablesList.tsx | /internal/technical-office/vip-cables |  |
| e_build, e_buildtake, e_reader, e_bom | VIP cables of one inquiry | technical-office/vip-cables/VipCableBuildPage.tsx, VipCableBuildCard.tsx, VipCableDocumentReader.tsx, VipCableDesignFiles.tsx, custom-cable/CustomCableBomForm.tsx | /internal/technical-office/vip-cables/:groupKey |  |
| e_queue, e_qcomments, e_qreason, e_task, e_taskto, e_taskreason, e_release | Custom cable requests, Technical Office | custom-cable/CustomCableQueue.tsx stage="technical_office", CustomCableRequestDrawer.tsx | NOT REACHABLE: no page mounts this stage | Do not build; its work is on VIP assign, the request page and VIP custom cables |
| e_costq, e_costtask, e_costapprove, e_costreason | Custom cables awaiting costing | custom-cable/CustomCableQueue.tsx stage="costing", CostingRequestDrawer.tsx, CostingInputsForm.tsx | Top of /internal/costing (workspace view) | A block above the workspace, hidden when empty |
| e_import, e_importeng, e_impdone, e_imptds, e_impreject | Cable import | technical-office/cable-import/TechnicalOfficeCableImport.tsx (CableImportUpload, CableImportBatch, CableImportDecide, CableImportDrums, CableImportDrumReview, CableImportRowReview, CableImportRowTds) | /internal/technical-office?tab=cable-import |  |
| e_config, e_confignew, e_configbad, e_send, e_sent, e_cfgcut, e_cfgdrum, e_cfgcost, e_cfgquote, e_cfgissued, e_cfgreturn | Cable configurator | cable-configurator/v2/components/CableConfiguratorV2.tsx (CableResultPanelV2, SendToTechnicalOfficeDialog, CuttingLengthSectionV2, DrumSelectionSectionV2, CostingSectionV2, QuotationSectionV2) | No page: /internal/cable-parameters redirects. Opens inside TechQuoteAddCable, InquiryLineEditorModal, CableSearchSelectModal | Draw it as a window, not a page |
| e_mapping, e_mapedit, e_mapbulk, e_mapimport | Engineering mapping | cable-configurator/v2/components/TechnicalOfficeMappingQueue.tsx | /internal/master-data?tab=engineering-mapping | Shell internal/MasterDataHub.tsx is E3's |
| e_bomgov | BOM governance | cable-configurator/v2/components/TechnicalOfficeBomGovernanceQueue.tsx, technical-office/IdenticalBomsPanel.tsx | /internal/master-data?tab=bom-governance | same |
| e_params | Master parameters | cable-configurator/v2/components/TechnicalOfficeMasterParams.tsx | /internal/master-data?tab=params | same |
| e_preimport | Excel pre-import of the Cable Master | cable-configurator/v2/components/TechnicalOfficeExcelPreImport.tsx | /internal/master-data?tab=import, Legacy templates | same |
| m_packing_read | Packing data in the Technical Office | internal/packing/TechnicalOfficePackingData.tsx | /internal/technical-office?tab=packing-data | Reuses E3's packing panels |
| c_home, o_dephome, o_home_plan, o_home_fin | Department homes | home/HomePage.tsx > home/DepartmentHomePanel.tsx | /internal (Costing, Procurement, Planning, Finance) |  |
| c_box | Costing box | internal/CostingHub.tsx > quotation-flow/DepartmentQuotationBox.tsx department="costing" | /internal/costing?tab=quotation_box |  |
| ccost, c_unset, c_price, c_refused, c_question, c_done, c_drums | Costing a quotation | quotation-flow/CostingTechnicalView.tsx, CostPreviewPanel.tsx, CostPreviewTable.tsx, CostPreviewBom.tsx, CostPreviewDrums.tsx, CostPreviewFreightLine.tsx, CostPreviewRateStrip.tsx | /internal/costing?tab=quotation_box&inquiry=&lt;id&gt; | The freight line of this branch must be kept (design: a column, "Freight & insurance") |
| c_price_enter, c_price_reject | Missing price, reject a price | quotation-flow/CostPreviewPriceEntry.tsx | In the preview |  |
| c_overview, c_cable | Overview & readiness | costing/v3/panels/DashboardPanel.tsx, ReadinessWorkbenchPanel.tsx, ProductionReadinessPanel.tsx | /internal/costing?tab=dashboard, readiness, production_readiness | Three pages in the app, one in the design |
| c_approve | Approve pricing | inquiry-quotation/StaffApprovePricingControl.tsx | /internal/costing?approvePricing=&lt;quotation id&gt; | A bar above the workspace |
| c_validation, c_sheet | Costing validation, cost breakdown | costing/v3/panels/ValidationPanel.tsx, costing/costsheet/CostSheetBreakdownView.tsx | ?tab=validation |  |
| c_metals, c_metal_add, c_metal_edit, c_metal_view, c_comp_add, c_comp_edit, c_comp_view, c_cur_add, c_cur_edit, c_cur_delete, c_fx_edit, c_fx_approve | Market metals, currencies, rates | costing/v3/panels/MarketMetalPricingPanel.tsx, MetalCostComponentsPanel.tsx, CurrenciesPanel.tsx, ExchangeRatesPanel.tsx | ?tab=market_metal_pricing, metal_cost_components, currencies, exchange_rates | Four pages in the app |
| c_raw, c_raw_edit, c_price_edit, c_price_approve | Raw materials and prices | costing/v3/panels/RawMaterialsPanel.tsx, RawMaterialPricesPanel.tsx, MetalClassificationPanel.tsx | ?tab=raw_materials, raw_material_prices, metal_classification | Three pages in the app |
| c_bom, c_bom_edit | BOM Explorer | costing/v3/panels/BomPanel.tsx | ?tab=bom |  |
| c_params | CostSheet parameters | costing/v3/panels/CostSheetParametersPanel.tsx, costing/costsheet/parameters/* | ?tab=costsheet_parameters |  |
| c_rules, c_rule_new, c_rule_new_group, c_rule_view, c_rule_version, c_rule_history | Pricing rules | costing/v3/panels/PricingRulesPanel.tsx | ?tab=pricing_rules |  |
| c_import, c_import_template, c_import_upload, c_import_validate, c_import_preview, c_import_errors, c_import_apply, c_import_done | Bulk import | costing/v3/panels/BulkImportPanel.tsx | ?tab=bulk_import | Steps of one page |
| c_lme | LME official prices | internal/MarketMetalImportPanel.tsx | /internal/master-data?tab=metals | Tab of MasterDataHub (E3 shell) |
| o_procurement, o_procurement_reply | Procurement box | internal/DepartmentBoxPage.tsx > quotation-flow/DepartmentQuotationBox.tsx, PriceRequestsPanel.tsx, FlowActionDialog.tsx | /internal/procurement (?inquiry=&lt;id&gt;) |  |
| o_planning | Planning box | internal/DepartmentBoxPage.tsx > quotation-flow/DepartmentQuotationBox.tsx, PlanningFilters.tsx | /internal/planning (?inquiry=&lt;id&gt;) |  |
| o_return_request | Request return | quotation-flow/QuotationChat.tsx | Department boxes |  |
| o_workflow | Workflow of a quotation | quotation-flow/WorkflowButton.tsx > WorkflowPanel.tsx | Department boxes | Same window as s_workflow |
| o_release, o_release_fin, o_release_plan | Order release queue | internal/OrderReleasePage.tsx > fulfillment/OrderReleaseWorkspace.tsx | /internal/order-release?stage=PO_VALIDATION, FINANCIAL_RELEASE, TECHNICAL_RELEASE, RELEASED | Finance also has crm/module/CrmFinanceView.tsx under it |
| o_po, o_finance, o_production, o_released, o_return | Order release: one order | fulfillment/OrderReleaseWorkspace.tsx, OrderReleaseStagePanels.tsx | /internal/order-release?order=&lt;id&gt; |  |

## In the design, with nothing or something else behind it

Kind: N = no server data; W = the same thing under another name or place; C = worked out from data the page already has.

| # | Screen | Element | Kind | Nearest in the app | Suggestion |
|---|---|---|---|---|---|
| 33 | thome, t_today, t_dash, s_box | Card "Time in the Technical Office": in the box, with the engineer, on hold | N | Total only: `avgDaysPerQuotation` per department (`BottleneckPanel`). The follow-up page has average hours to take. No average for hold | Show the total; add the split on the server if wanted |
| 34 | e_queue, e_qcomments, e_qreason, e_task, e_taskto, e_taskreason, e_release | Custom cable requests page for the Technical Office | W | `CustomCableQueue` can do it, but no page mounts that stage. Work is on VIP assign, the request page, VIP custom cables | Do not build. Its release step is in the Sales windows as "Notify Customer" |
| 36 | ccost | Share of each part in the total, in % | C | The parts are in the preview's totals | Build on the page |
| 37 | g_company | Late, returned beside each department's count | C | The same numbers are in the sections' cards | Build on the page |
| 38 | a_settings, g_preview | "Look of the application", pilot switch | W | `ui.pilotR13Enabled` and the user's New design switch | Remove when the new look is the only one |
| 39 | menu | Order Release not on Procurement's menu; Sales Orders not on Finance's | W | Both are in `domain/internalNavPolicy.ts` (PROCUREMENT_MANAGER, FINANCE_MANAGER) | First is decided. The second is not: ask before removing it |

No dark mode anywhere in the design's approved look; the app still passes `darkMode` through `App.tsx` and `layout/Navbar.tsx` without a button: drop it.
