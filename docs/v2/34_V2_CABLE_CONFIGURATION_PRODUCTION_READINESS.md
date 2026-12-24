# V2 Cable Configuration Production Readiness

Status: **PARTIAL / NOT production-ready**. The V2 path is implemented and observable, but costing remains blocked until BOM governance findings are resolved and the remaining acceptance evidence is complete.

## 1. Scope
This document records the production-readiness boundary for the V2 cable configuration path.

## 2. Routes
The V2 hub uses the cable search, master-catalog, and evaluation routes.

## 3. Cable master authority
Authoritative cable-master reads and writes are separated from customer-facing search.

## 4. Technical parameter engine
The server evaluates technical parameters before downstream handoff.

## 5. Flow states
Validation outcomes are mapped to governed configuration flow states.

## 6. Configuration snapshot
Snapshots preserve cable identity, parameters, engineering status, and actor context.

## 7. Customer RBAC
Customer search/evaluation and master-data writes have different authorization boundaries.

## 8. Internal RBAC
Technical-office processing requires the internal technical-office permission.

## 9. Customer isolation
Customer filters and the commercial customer scope are part of the isolation boundary; this remains a PARTIAL acceptance area until the full parity suite is green.

## 10. BOM governance boundary
Unresolved duplicate observations block the costing path. This is an intentional **BLOCKED** gate.

## 11. Cutting-length handoff
Cutting length is enabled only for valid, authoritative configurations; draft/LS data is not authoritative.

## 12. Drum-selection handoff
Drum selection is gated separately and follows the frozen drum rules.

## 13. Costing handoff
Costing is blocked while BOM governance is unresolved; validation alone does not authorize costing.

## 14. LS inventory
LS inventory classifications distinguish UI state, cache, non-authoritative data, and prohibited use.

## 15. Server audit
Technical-office requests are persisted; an LS mirror is not treated as authoritative.

## 16. UX clarity
Authority labels and flow-state badges expose whether a result is usable downstream.

## 17. V1 exclusion
The V2 path does not import the V1 SmartConfigurator or legacy modal configurator.

## 18. Error handling
Invalid configurations stop downstream gates and return actionable validation outcomes.

## 19. Permission failures
Unauthorized master-data and technical-office actions fail server-side, independently of UI visibility.

## 20. Auditability
Evaluation and handoff decisions retain actor and configuration context for review.

## 21. Data quality
Authoritative catalog records are preferred over customer-provided or LS-only values.

## 22. Migration compatibility
The V2 path remains compatible with existing catalog records while the migration and parity work continues.

## 23. Operational checks
Before release, run the focused V2 readiness tests, the workflow suite, build, health checks, and the full regression command.

## 24. Release decision
Release decision: **NOT production-ready** for full costing. It may be exercised for bounded V2 search/evaluation testing, but production costing requires closure of the BLOCKED BOM gate and completion of the remaining acceptance evidence.
