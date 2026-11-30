#!/bin/bash
# Reconcile test data after performance runs
# Usage: ./scripts/reconcile.sh <run_id> <expected_submissions>

set -e

RUN_ID=${1:-"unknown"}
EXPECTED=${2:-0}
REPORT_FILE="tests/performance/reports/reconciliation-${RUN_ID}.md"

echo "# Data Reconciliation Report - Run $RUN_ID" > "$REPORT_FILE"
echo "Generated: $(date)" >> "$REPORT_FILE"
echo "" >> "$REPORT_FILE"

echo "## Expected vs Actual Submission Counts" >> "$REPORT_FILE"
echo "- Expected submissions: $EXPECTED" >> "$REPORT_FILE"
echo "" >> "$REPORT_FILE"

echo "## Database Reconciliation" >> "$REPORT_FILE"
echo '```sql' >> "$REPORT_FILE"

# Query database for application counts
# Note: Replace with actual database connection
echo "-- Total applications:" >> "$REPORT_FILE"
echo "SELECT COUNT(*) FROM applications WHERE metadata->>'testRunId' = '$RUN_ID';" >> "$REPORT_FILE"

echo "-- Pending applications:" >> "$REPORT_FILE"
echo "SELECT COUNT(*) FROM applications WHERE status = 'pending' AND metadata->>'testRunId' = '$RUN_ID';" >> "$REPORT_FILE"

echo "-- Completed applications:" >> "$REPORT_FILE"
echo "SELECT COUNT(*) FROM applications WHERE status = 'completed' AND metadata->>'testRunId' = '$RUN_ID';" >> "$REPORT_FILE"

echo '```' >> "$REPORT_FILE"

echo "" >> "$REPORT_FILE"
echo "## Recommendations" >> "$REPORT_FILE"
echo "Review any discrepancies between expected and actual counts." >> "$REPORT_FILE"

echo "Reconciliation report written to $REPORT_FILE"
cat "$REPORT_FILE"