# Administrator manual

## Examination setup

In **Exam catalog**, create an event with a filing window, level, fee, and hold period. Add testing centers, rooms, schedules, and requirement types before publishing. Use a reviewed PSP adapter for a paid production event. Account for typical review and correction times when specifying hold durations. Calendar input is Philippine time.

Policy JSON allows optional `minimumAge`, `citizenships`, `questions`, and `requiredEducation`. Questions use stable IDs and may specify an expected boolean response. A mismatch adds an internal review concern. Supply approved policies for each event. Address imports are arrays of records with `code`, `parentCode`, `level`, and `name`. Import in groups of up to 500 with the ancestors present first.

## Review and decisions

Filter applications by reference or status, then open a submitted record. Open the scanned files, verify individual requirements, and use **Request correction** when replacements are needed. Write an applicant-facing explanation for rejections and corrections. Internal notes remain visible to reviewers. Approving a fully reviewed application converts its slot hold to a confirmed slot, subject to payment timing and hold expiration.

## Payment, permits, and attendance

Use **Payments** to inspect transactions. For over-the-counter payment, verify the receipt against the cashier ledger before posting it. Late settlements need operator and PSP follow-up. In **Seating**, choose a room at the testing center and a seat within capacity. The system issues the permit after assignment. Staff use the signed permit QR link and record attendance once identity has been checked. Proctors can access their assigned rooms. Check-in begins two hours before the scheduled examination.

## Roles and data

Super administrators assign staff roles after the account owner verifies email and enables an authenticator. Regional administrators, reviewers, finance officers, coordinators, and proctors are limited to assigned regions. Support staff can respond to support tickets. Auditors can view audit logs and scoped, masked data. Use **Reports** to export CSV, Excel, and PDF files. Exports should be stored in approved encrypted locations and disposed of under the controller’s retention schedule.
