export type Profile = {
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  mobile: string;
  birthDate: string;
  lockedAt: string | null;
};
export type User = {
  id: string;
  email: string;
  roleId: string;
  profile: Profile | null;
  permissions: string[];
  mfaEnabled: boolean;
};
export type Region = { id: string; name: string };
export type Room = {
  id: string;
  name: string;
  building: string;
  capacity: number;
};
export type Center = {
  id: string;
  name: string;
  regionId: string;
  region: Region;
  address: string;
  rooms?: Room[];
};
export type Schedule = {
  id: string;
  date: string;
  center: Center;
  inventory: { capacity: number; allocated: number } | null;
};
export type Requirement = {
  id: string;
  label: string;
  kind: string;
  required: boolean;
  mimeTypes: string[];
  maxBytes: number;
};
export type Policy = {
  minimumAge?: number;
  citizenships?: string[];
  questions?: { id: string; label: string }[];
  requiredEducation?: string[];
};
export type Exam = {
  id: string;
  title: string;
  description: string;
  level: string;
  opensAt: string;
  closesAt: string;
  open: boolean;
  feeCentavos: number;
  paymentMethods: string[];
  suspended: boolean;
  published: boolean;
  policy: Policy;
  requirements: Requirement[];
  schedules: Schedule[];
  instructions: string;
};
export type Doc = {
  id: string;
  requirementId: string;
  name: string;
  status: string;
  remarks?: string;
};
export type Payment = {
  id: string;
  reference: string;
  method: string;
  amount: number;
  state: string;
};
export type History = {
  from: string;
  to: string;
  remarks?: string;
  internal?: boolean;
  createdAt: string;
};
export type Application = {
  id: string;
  reference: string;
  status: string;
  exam: Exam;
  schedule: Schedule;
  details: Record<string, unknown>;
  documents: Doc[];
  documentUploadsEnabled?: boolean;
  history: History[];
  payments: Payment[];
  submittedAt: string | null;
  reservation: { expiresAt: string; state: string } | null;
  assignment: { seat: number; room: Room; permit?: unknown } | null;
  applicant?: { email: string; profile: Profile };
};
