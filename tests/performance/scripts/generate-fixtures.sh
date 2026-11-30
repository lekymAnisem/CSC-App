#!/bin/bash
# Generate synthetic test fixtures
# Usage: ./scripts/generate-fixtures.sh <count> [output_path] [exam_id]

set -e

COUNT=${1:-100}
OUTPUT_PATH=${2:-"./tests/performance/fixtures.json"}
EXAM_ID=${3:-"default-exam-id"}

echo "Generating $COUNT synthetic fixtures to $OUTPUT_PATH..."

node -e "
const fs = require('fs');
const count = $COUNT;
const examId = '$EXAM_ID';
const fixtures = [];

for (let i = 0; i < count; i++) {
  const uuid = require('crypto').randomUUID();
  const email = 'user' + i + '@synthetic.invalid';
  const ref = 'PDE-' + (1000000 + i);
  
  fixtures.push({
    applicationId: uuid,
    reference: ref,
    key: 'key-' + i,
    email: email,
    password: 'synthetic-password',
    mobile: '+639' + (1000000000 + i % 900000000),
    firstName: 'Synthetic' + i,
    lastName: 'Applicant',
    birthDate: '1995-01-01T00:00:00.000Z',
    examId: examId,
  });
}

fs.writeFileSync('$OUTPUT_PATH', JSON.stringify(fixtures, null, 2));
console.log('Generated ' + fixtures.length + ' fixtures');
"

echo "Done. Run tests with:"
echo "  k6 run --env FIXTURES='$OUTPUT_PATH' tests/performance/scenarios/filing.js"