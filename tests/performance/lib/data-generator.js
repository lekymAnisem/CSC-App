/**
 * Synthetic Data Generator for Performance Testing
 * Generates realistic synthetic applicant identities and test data
 */

import { randomString, randomUUID } from 'k6/crypto';

/**
 * Generate a unique synthetic email
 */
export function generateEmail(index, domain = 'synthetic.invalid') {
  return `load-${randomUUID().slice(0, 8)}-${index}@${domain}`;
}

/**
 * Generate realistic name components
 */
export function generateName(index) {
  const firstNames = ['Synthetic', 'Test', 'Load', 'Virtual', 'Applicant', 'Demo', 'QA', 'Perf'];
  const lastNames = ['User', 'Testcase', 'Loadtest', 'Virtual', 'Applicant', 'Demo', 'QA', 'Perf'];
  
  return {
    firstName: firstNames[index % firstNames.length],
    middleName: '',
    lastName: lastNames[Math.floor(index / firstNames.length) % lastNames.length],
  };
}

/**
 * Generate realistic mobile number (Philippine format)
 */
export function generateMobile(index) {
  const prefixes = ['0917', '0918', '0919', '0925', '0927', '0928', '0932', '0943', '0944', '0945'];
  const suffix = String(1000000 + (index % 9000000));
  return `${prefixes[index % prefixes.length]}${suffix}`;
}

/**
 * Generate applicant profile data
 */
export function generateProfile(index) {
  return {
    firstName: generateName(index).firstName,
    middleName: '',
    lastName: generateName(index).lastName,
    suffix: '',
    mobile: generateMobile(index),
    birthDate: '1995-01-01T00:00:00.000Z',
  };
}

/**
 * Generate applicant details for application form
 */
export function generateDetails(index, regionId) {
  return {
    birthplace: 'Quezon City',
    sex: 'Unspecified',
    civilStatus: 'Single',
    citizenship: 'Filipino',
    address: 'Synthetic address',
    region: regionId || 'SYNTHETIC-REGION',
    province: 'SYNTHETIC-PROVINCE',
    city: 'SYNTHETIC-CITY',
    barangay: 'SYNTHETIC-BARANGAY',
    zip: '1101',
    education: 'Undergraduate',
    employment: 'Student',
    previousExam: '',
    answers: {},
  };
}

/**
 * Generate synthetic document content
 */
export function generateDocument(index, type = 'pdf') {
  const sizes = {
    small: 50 * 1024,  // 50KB - ID photo
    medium: 200 * 1024, // 200KB - certificate
    large: 1024 * 1024, // 1MB - transcript
  };
  
  const mimeTypes = {
    pdf: 'application/pdf',
    jpeg: 'image/jpeg',
    png: 'image/png',
  };
  
  return {
    bytes: sizes.small,
    mime: mimeTypes[type] || mimeTypes.pdf,
  };
}

/**
 * Generate a complete synthetic fixture
 */
export function generateFixture(index, options = {}) {
  const uuid = randomUUID();
  const regionId = options.regionId || 'SYNTHETIC-REGION';
  
  return {
    applicationId: uuid,
    reference: `CSE-${randomString(20, 'hex').toUpperCase()}`,
    key: randomUUID(),
    cookie: `access=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` + 
            `refresh=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...`,
    email: generateEmail(index),
    profile: generateProfile(index),
    details: generateDetails(index, regionId),
    document: generateDocument(index),
    examId: options.examId || randomUUID(),
    scheduleId: options.scheduleId || randomUUID(),
  };
}

/**
 * Generate batch of synthetic fixtures
 */
export function generateFixtures(count, options = {}) {
  const fixtures = [];
  for (let i = 0; i < count; i++) {
    fixtures.push(generateFixture(i, options));
  }
  return fixtures;
}