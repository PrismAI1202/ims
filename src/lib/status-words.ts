// The status codes the database keeps, in the words the screens use.
const WORDS: Record<string, string> = {
  DRAFT: "Draft", PENDING_APPROVAL: "Waiting for approval", "WAITING FOR APPROVAL": "Waiting for approval", APPROVED: "Open", PARTIAL: "Part received", CLOSED: "Closed", CANCELLED: "Cancelled", REJECTED: "Rejected",
  OVERDUE: "Overdue", LOADING: "Loading", DISPATCHED: "Sent", "NOT SENT TO QA": "Not sent to QA", "WITH QA": "With QA",
};
/** A supplier order's or a dispatch's status. */
export const statusWord = (s: string) => WORDS[s] ?? s;

const QC_WORDS: Record<string, string> = { PENDING_QC: "Waiting for QC", APPROVED: "Passed", DEVIATED: "Passed on deviation", REJECTED: "Rejected" };
/** What QA said about a lot. */
export const qcWord = (s: string) => QC_WORDS[s] ?? s;
