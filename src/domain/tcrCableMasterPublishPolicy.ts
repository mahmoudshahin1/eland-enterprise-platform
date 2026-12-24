/**
 * TCR -> Cable Master publish policy.
 *
 * TEST PHASE: cables approved by the Technical Office must NOT be written into Cable Master.
 * Approving a TCR only records the decision on the request itself (status + audit event).
 *
 * The publish path (`approveAndPublishNewCableToMaster`) is kept intact for later.
 * Flip this switch to `true` only after the business confirms that approved cables are real
 * and should become official Cable Master records.
 */
export const TCR_CABLE_MASTER_PUBLISH_ENABLED = false;
