# Review checklist, from 27 December 2026

This file is the reference for what is finished. The lead and the reviewer update it.

Rules (the owner, 27 December):
- The builders are Sonnet. One standing reviewer on Opus reviews only and writes no code. Lead and reviewer repeat until the reviewer approves.
- A screen nobody opened in a browser is not "done".
- A screen whose look changed goes into `main` only after the reviewer approves and the owner has seen it beside the design and said yes.
- Owner decisions after the design win: the photo sign-in page; the VIP inquiry page without the request tracker, with the small step row.

Marks: `-` not yet, `yes`, `no (reason)`.

Already on `main` before this rule, not yet approved screen by screen: the Shape A restyle of 26-27 December, the sign-in page, the VIP inquiry page.

## Screens listed in E2-SCREENS.md

| Screen (design ids) | Title | Built | Opened in browser | Reviewer | Owner |
| --- | --- | --- | --- | --- | --- |
| thome, t_today | Technical Office manager's home | - | - | - | - |
| t_dash | Manager's dashboard, classic look | - | - | - | - |
| t_follow, t_myfollow | Team and engineer's follow-up | - | - | - | - |
| t_enghome | Engineer's home | - | - | - | - |
| t_incoming, t_received | Incoming | - | - | - | - |
| t_assign, t_assignvip | Assign a quotation or a VIP request | - | - | - | - |
| s_box | Shared Box and Tracking | - | - | - | - |
| t_box | Quotation box | - | - | - | - |
| t_quote, t_quotebox, t_quotehold, t_quoteproc, t_quoteold | Technical Office quotation | - | - | - | - |
| s_tech | Files, combined offer, question for the customer | - | - | - | - |
| t_release, t_delegate, t_returnbox, t_hold, t_toproc, t_returnsales, t_reject, s_step_assign, s_step_delegate, s_step_procreply, s_step_reject, s_step_hold, s_step_resume, s_step_return, s_step_box, s_step_proc, s_step_release, s_step_costreply, s_step_costdone, s_step_costback | Steps of the path | - | - | - | - |
| t_cutting, t_mismatch, t_discard, i_drum_choice | Cutting and drums of a cable | - | - | - | - |
| t_packing | Packing of a cable | - | - | - | - |
| t_linecable, i_cable_version, t_version | Specs, cable version, proposed cables | - | - | - | - |
| t_rematch | Rematch all cables | - | - | - | - |
| t_recalc, t_delcable, t_removetds, t_removesheet | Small confirmations | - | - | - | - |
| t_addcable, e_addcables | Add or build a cable | - | - | - | - |
| t_search | Search the cable library | - | - | - | - |
| t_proposals | Proposals for the item list | - | - | - | - |
| t_container, t_stacked, t_arrange | Container study | - | - | - | - |
| e_hub | Technical Office workspace, dashboard | - | - | - | - |
| e_vipassign | VIP assign | - | - | - | - |
| e_manager | Manager view | - | - | - | - |
| e_mywork | My work of the engineer | - | - | - | - |
| e_assignone, e_escalate, e_delegate, e_resolve | Assign, escalate, delegate, resolve | - | - | - | - |
| e_request, e_requestnew, e_requesteng, e_reason, e_reject, e_cancelreq | VIP cable request | - | - | - | - |
| e_vip | VIP custom cables | - | - | - | - |
| e_build, e_buildtake, e_reader, e_bom | VIP cables of one inquiry | - | - | - | - |
| e_queue, e_qcomments, e_qreason, e_task, e_taskto, e_taskreason, e_release | Custom cable requests, Technical Office | - | - | - | - |
| e_costq, e_costtask, e_costapprove, e_costreason | Custom cables awaiting costing | - | - | - | - |
| e_import, e_importeng, e_impdone, e_imptds, e_impreject | Cable import | - | - | - | - |
| e_config, e_confignew, e_configbad, e_send, e_sent, e_cfgcut, e_cfgdrum, e_cfgcost, e_cfgquote, e_cfgissued, e_cfgreturn | Cable configurator | - | - | - | - |
| e_mapping, e_mapedit, e_mapbulk, e_mapimport | Engineering mapping | - | - | - | - |
| e_bomgov | BOM governance | - | - | - | - |
| e_params | Master parameters | - | - | - | - |
| e_preimport | Excel pre-import of the Cable Master | - | - | - | - |
| m_packing_read | Packing data in the Technical Office | - | - | - | - |
| c_home, o_dephome, o_home_plan, o_home_fin | Department homes | - | - | - | - |
| c_box | Costing box | - | - | - | - |
| ccost, c_unset, c_price, c_refused, c_question, c_done, c_drums | Costing a quotation | - | - | - | - |
| c_price_enter, c_price_reject | Missing price, reject a price | - | - | - | - |
| c_overview, c_cable | Overview & readiness | - | - | - | - |
| c_approve | Approve pricing | - | - | - | - |
| c_validation, c_sheet | Costing validation, cost breakdown | - | - | - | - |
| c_metals, c_metal_add, c_metal_edit, c_metal_view, c_comp_add, c_comp_edit, c_comp_view, c_cur_add, c_cur_edit, c_cur_delete, c_fx_edit, c_fx_approve | Market metals, currencies, rates | - | - | - | - |
| c_raw, c_raw_edit, c_price_edit, c_price_approve | Raw materials and prices | - | - | - | - |
| c_bom, c_bom_edit | BOM Explorer | - | - | - | - |
| c_params | CostSheet parameters | - | - | - | - |
| c_rules, c_rule_new, c_rule_new_group, c_rule_view, c_rule_version, c_rule_history | Pricing rules | - | - | - | - |
| c_import, c_import_template, c_import_upload, c_import_validate, c_import_preview, c_import_errors, c_import_apply, c_import_done | Bulk import | - | - | - | - |
| c_lme | LME official prices | - | - | - | - |
| o_procurement, o_procurement_reply | Procurement box | - | - | - | - |
| o_planning | Planning box | - | - | - | - |
| o_return_request | Request return | - | - | - | - |
| o_workflow | Workflow of a quotation | - | - | - | - |
| o_release, o_release_fin, o_release_plan | Order release queue | - | - | - | - |
| o_po, o_finance, o_production, o_released, o_return | Order release: one order | - | - | - | - |
| # | Screen | - | - | - | - |
| 33 | thome, t_today, t_dash, s_box | - | - | - | - |
| 34 | e_queue, e_qcomments, e_qreason, e_task, e_taskto, e_taskreason, e_release | - | - | - | - |
| 36 | ccost | - | - | - | - |
| 37 | g_company | - | - | - | - |
| 38 | a_settings, g_preview | - | - | - | - |
| 39 | menu | - | - | - | - |

## Other screens and owner requests

| Screen (design ids) | Title | Built | Opened in browser | Reviewer | Owner |
| --- | --- | --- | --- | --- | --- |
| Sales home, New Quotation, quotation page, registers (s_*) | | - | - | - | - |
| Customer portal and product catalogue | | - | - | - | - |
| VIP inquiry, cutting and drums, container study, offer (v_*) | | - | - | - | - |
| Sign-in (owner's photo version) | | - | - | - | - |
| Costing (c_*) | | - | - | - | - |
| Procurement (o_*) | | - | - | - | - |
| Planning (o_*) | | - | - | - | - |
| Finance and Order Release (o_*) | | - | - | - | - |
| Administration tabs, Drum Master, Packing rules | | - | - | - | - |
| Shared shell: header, menu rail, page header | | - | - | - | - |
| Cutting lengths open from a button (owner) | | - | - | - | - |
| One button downloads TDS / technical sheets of all cables (owner) | | - | - | - | - |
| Row actions: one button and a menu, as designed (owner) | | - | - | - | - |

## Handover items

| Item | What | State | Reviewer |
| --- | --- | --- | --- |
| 1-7 | Browser defects, TO, Costing, Procurement screens, half-done design, e2e scripts, V2 back end removed | built, on main; screens not approved | - |
| 8 | Administration page for the inquiry field settings | not started | - |
| 9 | Small faults | built, on main | - |
| 10 | Load check | not started | - |
| 11 | Whole path by clicks, ordinary and VIP, one account per department | VIP run once (without the custom cable Assign step); ordinary not finished | - |
| 12 | Two videos | VIP recorded on the old design; Standard after the design is approved | - |
| 13 | Final report | not started | - |
| trial | Multi-drum price and quantity fix | on main, reviewed by reading, not tried by clicks | - |
| trial | Price missing after a container change until Calculate runs twice; customer cable request shows the drum count as quantity | open | - |

## Review result, 27 December (at 28942902)

- Reviewer approved, opened in a browser beside the design (13): t_incoming, t_assign, t_quote, t_release, c_box, s_new, s_offer_approve, s_offer_ready, s_issued, s_reply, o_release (list only), v_inquiries, i_inquiry. Card icons, key fact icons and cable drawings are still missing on some.
- The reviewer's must-fix on c_cost / c_done layout is done (b0d7137a), not yet re-checked by the reviewer.
- Not approved: t_cutting (Esc does nothing just after Save), c_cost, c_done, o_po, o_finance, o_production (not opened). The other screens of the table above were not reviewed.
- Open questions for the owner: the design requires a PO on "Approve offer" and ours is optional.
- Ordinary path by clicks passed from New Quotation to Sales Order.
- Standard flow video: recorded without sound (voice service unreachable); narration still to be added.
- Nothing of the design pass is on `main`; it waits for the owner's word.
