import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import {
  Bell,
  CalendarDays,
  CircleHelp,
  ClipboardList,
  FileDown,
  Files,
  LogOut,
  UserRound,
} from 'lucide-react';
import {
  api,
  Button,
  date,
  Field,
  money,
  Notice,
  patch,
  post,
  pretty,
  Skeleton,
  useResource,
} from './ui';
import { ExamCard } from './public';
import type { Application, Doc, Exam, User } from './types';
const editable = (app: Application) =>
  ['DRAFT', 'FOR_CORRECTION'].includes(app.status);
const applicationLink = (app: Application) =>
  (editable(app) ? '/apply/' : '/applications/') + app.id;
function submissionKey() {
  // getRandomValues is available during HTTP development on a LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4),
    hex.slice(4, 6),
    hex.slice(6, 8),
    hex.slice(8, 10),
    hex.slice(10),
  ]
    .map((group) => group.join(''))
    .join('-');
}
type Ticket = {
  id: string;
  subject: string;
  message: string;
  response: string | null;
  status: string;
};
type Notification = {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};
export function Dashboard({
  user,
  onAuth,
  logout,
}: {
  user: User;
  onAuth: () => void;
  logout: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'applications';
  const apps = useResource<Application[]>('/applications');
  const examinations = useResource<Exam[]>(
    tab === 'exams' ? '/public/exams' : null,
  );
  const notices = useResource<Notification[]>(
    tab === 'notifications' ? '/notifications' : null,
  );
  const tickets = useResource<Ticket[]>(tab === 'support' ? '/tickets' : null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(false),
    [secret, setSecret] = useState('');
  const act = async (fn: () => Promise<unknown>, success: string) => {
    setMessage('');
    try {
      await fn();
      setError(false);
      setMessage(success);
    } catch (e) {
      setError(true);
      setMessage((e as Error).message);
    }
  };
  const tabs = [
    ['applications', 'Applications', ClipboardList],
    ['exams', 'Examinations', CalendarDays],
    ['profile', 'Profile', UserRound],
    ['notifications', 'Notifications', Bell],
    ['support', 'Support', CircleHelp],
  ] as const;
  return (
    <main className="shell page" id="main">
      <div className="page-heading">
        <div>
          <div className="eyebrow dark">
            <span /> APPLICANT DASHBOARD
          </div>
          <h1>
            Welcome
            {user.profile?.firstName ? ', ' + user.profile.firstName : ''}
          </h1>
          <p>Manage your applications, account, and examination schedules.</p>
        </div>
        <Button variant="outline" onClick={logout}>
          <LogOut size={17} /> Sign out
        </Button>
      </div>
      <div className="workspace">
        <nav aria-label="Applicant dashboard" className="sidebar">
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              className={tab === id ? 'selected' : ''}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => {
                setParams(id === 'applications' ? {} : { tab: id });
                setMessage('');
              }}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>
        <div>
          {message ? <Notice error={error}>{message}</Notice> : null}
          {tab === 'applications' ? (
            <div className="panel">
              <h2>Your applications</h2>
              {apps.error ? (
                <Notice error>{apps.error}</Notice>
              ) : apps.data ? (
                apps.data.length ? (
                  <div className="schedule-list">
                    {apps.data.map((app) => (
                      <div className="schedule-row" key={app.id}>
                        <div>
                          <strong>{app.exam.title}</strong>
                          <p>
                            {app.reference} · {app.schedule.center.name} ·{' '}
                            {date(app.schedule.date)}
                          </p>
                        </div>
                        <span className="status">{pretty(app.status)}</span>
                        <Button asChild variant="outline">
                          <Link to={applicationLink(app)}>
                            {editable(app) ? 'Continue' : 'View details'}
                          </Link>
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <p>You have no applications yet.</p>
                    <Button asChild>
                      <Link to="/#examinations">Browse examinations</Link>
                    </Button>
                  </>
                )
              ) : (
                <Skeleton />
              )}
            </div>
          ) : null}
          {tab === 'exams' ? (
            examinations.error ? (
              <Notice error>{examinations.error}</Notice>
            ) : examinations.data ? (
              <div className="exam-grid">
                {examinations.data.map((exam) => (
                  <ExamCard key={exam.id} exam={exam} />
                ))}
              </div>
            ) : (
              <Skeleton />
            )
          ) : null}
          {tab === 'profile' ? (
            <>
              <div className="panel">
                <h2>Applicant profile</h2>
                <dl className="details-grid">
                  <div>
                    <dt>Legal name</dt>
                    <dd>
                      {user.profile?.firstName} {user.profile?.middleName}{' '}
                      {user.profile?.lastName} {user.profile?.suffix}
                    </dd>
                  </div>
                  <div>
                    <dt>Email address</dt>
                    <dd>{user.email}</dd>
                  </div>
                  <div>
                    <dt>Date of birth</dt>
                    <dd>{user.profile?.birthDate?.slice(0, 10)}</dd>
                  </div>
                </dl>
                <form
                  className="form-stack compact"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    void act(async () => {
                      await patch('/auth/profile', {
                        mobile: form.get('mobile'),
                      });
                      onAuth();
                    }, 'Profile saved.');
                  }}
                >
                  <Field label="Mobile number">
                    <input
                      type="tel"
                      name="mobile"
                      required
                      defaultValue={user.profile?.mobile}
                    />
                  </Field>
                  <Button>Save profile</Button>
                </form>
                <p>Contact support to correct verified identity information.</p>
              </div>
              <div className="panel">
                <h2>Two-factor authentication</h2>
                {user.mfaEnabled ? (
                  <p>Authenticator verification is enabled.</p>
                ) : secret ? (
                  <form
                    className="form-stack compact"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      void act(async () => {
                        await post('/auth/mfa/enable', {
                          code: form.get('code'),
                        });
                        setSecret('');
                        onAuth();
                      }, 'Two-factor authentication enabled.');
                    }}
                  >
                    <p>
                      Enter this key in your authenticator app, then enter the
                      current code.
                    </p>
                    <code>{secret}</code>
                    <Field label="Authenticator code">
                      <input name="code" inputMode="numeric" required />
                    </Field>
                    <Button>Enable two-factor authentication</Button>
                  </form>
                ) : (
                  <form
                    className="form-stack compact"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      void act(async () => {
                        const v = await post('/auth/mfa/setup', {
                          password: form.get('password'),
                        });
                        setSecret(v.secret);
                      }, 'Authenticator key generated.');
                    }}
                  >
                    <Field label="Current password">
                      <input
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                      />
                    </Field>
                    <Button>Set up two-factor authentication</Button>
                  </form>
                )}
              </div>
            </>
          ) : null}
          {tab === 'notifications' ? (
            <div className="panel">
              <h2>Notifications</h2>
              {notices.error ? (
                <Notice error>{notices.error}</Notice>
              ) : notices.data ? (
                notices.data.length ? (
                  notices.data.map((item) => (
                    <article className="list-item" key={item.id}>
                      <h3>{item.title}</h3>
                      <p>{item.message}</p>
                      <small>{date(item.createdAt, true)}</small>
                      {!item.readAt ? (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void act(async () => {
                              await patch('/notifications/' + item.id, {});
                              notices.reload();
                            }, 'Notification marked as read.')
                          }
                        >
                          Mark as read
                        </Button>
                      ) : null}
                    </article>
                  ))
                ) : (
                  <p>No notifications yet.</p>
                )
              ) : (
                <Skeleton />
              )}
            </div>
          ) : null}
          {tab === 'support' ? (
            <div className="panel">
              <h2>Support tickets</h2>
              <form
                className="form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const data = Object.fromEntries(new FormData(form));
                  void act(async () => {
                    await post('/tickets', data);
                    form.reset();
                    tickets.reload();
                  }, 'Support ticket sent.');
                }}
              >
                <Field label="Subject">
                  <input name="subject" required maxLength={180} />
                </Field>
                <Field label="How can we help?">
                  <textarea name="message" maxLength={3000} required />
                </Field>
                <Button>Send support ticket</Button>
              </form>
              {tickets.error ? (
                <Notice error>{tickets.error}</Notice>
              ) : tickets.data ? (
                tickets.data.map((ticket) => (
                  <article className="list-item" key={ticket.id}>
                    <h3>
                      {ticket.subject}{' '}
                      <span className="status">{pretty(ticket.status)}</span>
                    </h3>
                    <p>{ticket.message}</p>
                    {ticket.response ? (
                      <p>
                        <strong>Reply</strong> {ticket.response}
                      </p>
                    ) : null}
                  </article>
                ))
              ) : (
                <Skeleton />
              )}
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}

const steps = [
  'Examination',
  'Personal information',
  'Education and work',
  'Eligibility',
  'Requirements',
  'Review and declaration',
];
const personal = [
  ['birthplace', 'Place of birth'],
  ['sex', 'Sex'],
  ['civilStatus', 'Civil status'],
  ['citizenship', 'Citizenship'],
  ['address', 'Residential street address'],
] as const;
const education = [
  ['education', 'Highest educational attainment'],
  ['school', 'School or university'],
  ['course', 'Course or degree'],
  ['graduated', 'Year graduated'],
  ['employment', 'Employment status'],
  ['employer', 'Employer name'],
  ['occupation', 'Current occupation'],
  ['previousExam', 'Previous examination history'],
] as const;
type Address = { code: string; name: string };
function Addresses({
  values,
  onChange,
}: {
  values: Record<string, unknown>;
  onChange: (data: Record<string, unknown>) => void;
}) {
  const region = useResource<Address[]>('/public/addresses'),
    province = useResource<Address[]>(
      values.region
        ? '/public/addresses?parent=' +
            encodeURIComponent(String(values.region))
        : null,
    ),
    city = useResource<Address[]>(
      values.province
        ? '/public/addresses?parent=' +
            encodeURIComponent(String(values.province))
        : null,
    ),
    barangay = useResource<Address[]>(
      values.city
        ? '/public/addresses?parent=' + encodeURIComponent(String(values.city))
        : null,
    );
  const rows = [
    ['region', 'Region', region],
    ['province', 'Province or district', province],
    ['city', 'City or municipality', city],
    ['barangay', 'Barangay', barangay],
  ] as const;
  return (
    <>
      {rows.map(([key, label, choices], index) => (
        <Field key={key} label={label}>
          <select
            value={String(values[key] ?? '')}
            required
            disabled={!choices.data}
            onChange={(e) =>
              onChange(
                Object.fromEntries(
                  rows
                    .slice(index)
                    .map(([field], i) => [field, i ? '' : e.target.value]),
                ),
              )
            }
          >
            <option value="">
              {choices.error
                ? 'Unable to load choices'
                : 'Select ' + label.toLowerCase()}
            </option>
            {choices.data?.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>
      ))}
    </>
  );
}
function newest(docs: Doc[], requirementId: string) {
  return docs.find((doc) => doc.requirementId === requirementId);
}
export function Wizard({ id, user }: { id?: string; user: User }) {
  const navigate = useNavigate(),
    location = useLocation();
  const appId = id ?? null;
  const [app, setApp] = useState<Application | null>(null),
    [values, setValues] = useState<Record<string, unknown>>({}),
    [step, setStep] = useState(0),
    [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<Record<string, number>>({}),
    [previews, setPreviews] = useState<Record<string, string>>({}),
    [queue, setQueue] = useState<{
      position: number;
      waitSeconds: number;
    } | null>(null);
  const previewsRef = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    writes = useRef<Promise<unknown>>(Promise.resolve()),
    filled = useRef<Record<string, unknown>>({}),
    mounted = useRef(true);
  const submission = useRef<{ id: string; key: string } | null>(null);
  const publicExams = useResource<Exam[]>('/public/exams', 15000);
  const selectedSchedule = new URLSearchParams(location.search).get('schedule');
  const showDocuments = app?.documentUploadsEnabled !== false;
  const visibleSteps = showDocuments
    ? steps
    : steps.filter((label) => label !== 'Requirements');
  const isDocumentStep = showDocuments && step === 4;
  const isReviewStep = step === visibleSteps.length - 1;
  function remember(data: Record<string, unknown>) {
    filled.current = { ...filled.current, ...data };
    setValues(filled.current);
    setStatus('Saving draft…');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void save().catch((e) => setError(e.message));
    }, 550);
  }
  function save() {
    clearTimeout(timer.current);
    if (!appId) return Promise.resolve();
    const snapshot = Object.fromEntries(
      Object.entries(filled.current).filter(([, v]) => v !== ''),
    );
    const textFields = [
      ...personal.map((v) => v[0]),
      ...education.map((v) => v[0]),
      'region',
      'province',
      'city',
      'barangay',
      'zip',
    ];
    for (const key of textFields)
      if (filled.current[key] === '') snapshot[key] = '';
    writes.current = writes.current
      .catch(() => undefined)
      .then(() => patch('/applications/' + appId, { details: snapshot }))
      .then(() => {
        if (mounted.current) setStatus('Draft saved');
      });
    return writes.current;
  }
  useEffect(() => {
    mounted.current = true;
    if (!appId && selectedSchedule) {
      post('/applications', { scheduleId: selectedSchedule })
        .then((record) => {
          if (mounted.current)
            navigate('/apply/' + record.id, { replace: true });
        })
        .catch((e) => setError(e.message));
    }
    if (appId)
      api<Application>('/applications/' + appId)
        .then((record) => {
          if (!mounted.current) return;
          if (!editable(record)) {
            navigate('/applications/' + record.id, { replace: true });
            return;
          }
          filled.current = record.details;
          setValues(record.details);
          setApp(record);
        })
        .catch((e) => setError(e.message));
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      Object.values(previewsRef.current).forEach((url) =>
        URL.revokeObjectURL(url),
      );
    };
  }, [appId, selectedSchedule, navigate]);
  useEffect(() => {
    if (!isDocumentStep || !appId) return;
    const refresh = setInterval(() => {
      void api<Application>('/applications/' + appId)
        .then(setApp)
        .catch((e) => setError(e.message));
    }, 3000);
    return () => clearInterval(refresh);
  }, [isDocumentStep, appId]);
  async function selectSchedule(scheduleId: string) {
    if (!appId) return;
    setError('');
    try {
      await save();
      await patch('/applications/' + appId, { scheduleId });
      setApp(await api('/applications/' + appId));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function upload(file: File, requirementId: string) {
    if (!appId) return;
    setError('');
    setProgress((v) => ({ ...v, [requirementId]: 0 }));
    const grant = app?.exam.requirements.find((v) => v.id === requirementId);
    if (
      !grant ||
      file.size > grant.maxBytes ||
      !grant.mimeTypes.includes(file.type)
    ) {
      setError('Select a file that matches the allowed types and size.');
      return;
    }
    if (file.type.startsWith('image/')) {
      if (previewsRef.current[requirementId])
        URL.revokeObjectURL(previewsRef.current[requirementId]);
      previewsRef.current = {
        ...previewsRef.current,
        [requirementId]: URL.createObjectURL(file),
      };
      setPreviews(previewsRef.current);
    }
    try {
      const { id, url } = await post('/documents/upload', {
        applicationId: appId,
        requirementId,
        name: file.name,
        mime: file.type,
        bytes: file.size,
      });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url);
        xhr.timeout = 120000;
        xhr.setRequestHeader('Content-Type', file.type);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable)
            setProgress((v) => ({
              ...v,
              [requirementId]: Math.round((e.loaded / e.total) * 100),
            }));
        };
        xhr.onload = () =>
          xhr.status >= 200 && xhr.status < 300
            ? resolve()
            : reject(new Error('Storage rejected the upload. Try again.'));
        xhr.onerror = xhr.ontimeout = () =>
          reject(new Error('Upload interrupted. Try again.'));
        xhr.send(file);
      });
      await post('/documents/' + id + '/complete');
      setApp(await api('/applications/' + appId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress((v) => {
        const next = { ...v };
        delete next[requirementId];
        return next;
      });
    }
  }
  async function advance(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await save();
      if (!isReviewStep) {
        setStep((n) => n + 1);
        return;
      }
      if (!appId) return;
      if (
        !['declaration', 'privacy', 'terms'].every(
          (name) => form.get(name) === 'on',
        )
      )
        throw new Error('Confirm all three declarations.');
      if (submission.current?.id !== appId)
        submission.current = { id: appId, key: submissionKey() };
      let gate = await post('/waiting-room');
      while (gate.position > 0 && mounted.current) {
        setQueue(gate);
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            Math.min(55000, Math.max(3000, gate.waitSeconds * 800)) +
              Math.random() * 1000,
          ),
        );
        if (!mounted.current) return;
        gate = await post('/waiting-room');
      }
      const headers: Record<string, string> = {
        'Idempotency-Key': submission.current.key,
      };
      if (gate.token) headers['X-Admission-Token'] = gate.token;
      await post(
        '/applications/' + appId + '/submit',
        { declaration: true, privacy: true, terms: true },
        headers,
      );
      navigate('/applications/' + appId, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setQueue(null);
    }
  }
  if (!app)
    return (
      <main id="main" className="shell page">
        {error ? (
          <Notice error>{error}</Notice>
        ) : selectedSchedule || appId ? (
          <Skeleton />
        ) : (
          <Notice>
            Choose an examination and testing center to start.{' '}
            <Link to="/#examinations">Browse examinations</Link>
          </Notice>
        )}
      </main>
    );
  const visibleExam = publicExams.data?.find((exam) => exam.id === app.exam.id);
  const answers = (values.answers ?? {}) as Record<string, boolean>;
  const profile = user.profile;
  const input = (key: string, label: string, required = false) => (
    <Field key={key} label={label + (required ? '' : ' (optional)')}>
      <input
        value={String(values[key] ?? '')}
        maxLength={180}
        required={required}
        onChange={(e) => remember({ [key]: e.target.value })}
      />
    </Field>
  );
  return (
    <main id="main" className="shell page">
      <Link className="text-link" to="/dashboard">
        Your applications
      </Link>
      <div className="page-heading">
        <div>
          <h1>
            {app.status === 'FOR_CORRECTION'
              ? 'Correct application'
              : 'Examination application'}
          </h1>
          <p>
            {app.exam.title} · {app.reference}
          </p>
        </div>
        <span aria-live="polite" className="status">
          {status || pretty(app.status)}
        </span>
      </div>
      {app.status === 'FOR_CORRECTION' && app.history[0]?.remarks ? (
        <Notice>{app.history[0].remarks}</Notice>
      ) : null}
      {error ? <Notice error>{error}</Notice> : null}
      {queue ? (
        <Notice>
          Queue position {queue.position.toLocaleString()}. Estimated wait{' '}
          {queue.waitSeconds} seconds. Keep this page open.
        </Notice>
      ) : null}
      <div className="workspace wizard">
        <nav className="sidebar" aria-label="Application progress">
          {visibleSteps.map((label, index) => (
            <button
              key={label}
              className={index === step ? 'selected' : ''}
              aria-current={index === step ? 'step' : undefined}
              disabled={busy || index > step}
              onClick={() => setStep(index)}
            >
              <span className="step-number">{index + 1}</span>
              {label}
            </button>
          ))}
        </nav>
        <form className="panel form-stack" onSubmit={advance} key={step}>
          <h2>{visibleSteps[step]}</h2>
          {step === 0 ? (
            <>
              <p>
                Select an available testing center and schedule. The filing
                window closes on {date(app.exam.closesAt)}.
              </p>
              <Field label="Testing center and schedule">
                <select
                  value={app.schedule.id}
                  disabled={app.status === 'FOR_CORRECTION' || !visibleExam}
                  onChange={(e) => void selectSchedule(e.target.value)}
                >
                  {(visibleExam?.schedules ?? [app.schedule]).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.center.name} · {s.center.region.name} ·{' '}
                      {date(s.date, true)} ·{' '}
                      {s.inventory
                        ? s.inventory.capacity - s.inventory.allocated
                        : 0}{' '}
                      slots
                    </option>
                  ))}
                </select>
              </Field>
            </>
          ) : null}
          {step === 1 ? (
            <>
              <dl className="details-grid">
                <div>
                  <dt>Legal name</dt>
                  <dd>
                    {profile?.firstName} {profile?.middleName}{' '}
                    {profile?.lastName} {profile?.suffix}
                  </dd>
                </div>
                <div>
                  <dt>Date of birth</dt>
                  <dd>{profile?.birthDate.slice(0, 10)}</dd>
                </div>
                <div>
                  <dt>Email address</dt>
                  <dd>{user.email}</dd>
                </div>
                <div>
                  <dt>Mobile number</dt>
                  <dd>{profile?.mobile}</dd>
                </div>
              </dl>
              <div className="form-grid">
                {personal.map(([key, label]) => input(key, label, true))}
                <Addresses values={values} onChange={remember} />
                <Field label="ZIP code">
                  <input
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    value={String(values.zip ?? '')}
                    required
                    onChange={(e) => remember({ zip: e.target.value })}
                  />
                </Field>
              </div>
            </>
          ) : null}
          {step === 2 ? (
            <div className="form-grid">
              {education.map(([key, label]) =>
                input(
                  key,
                  label,
                  ['education', 'employment'].includes(key) ||
                    app.exam.policy.requiredEducation?.includes(key),
                ),
              )}
            </div>
          ) : null}
          {step === 3 ? (
            <>
              <p>
                Answer the eligibility questions configured for this
                examination. A reviewer may follow up.
              </p>
              {app.exam.policy.minimumAge !== undefined ? (
                <p>
                  Minimum age on examination day is {app.exam.policy.minimumAge}
                  .
                </p>
              ) : null}
              {app.exam.policy.citizenships?.length ? (
                <p>
                  Eligible citizenships{' '}
                  {app.exam.policy.citizenships.join(', ')}.
                </p>
              ) : null}
              {app.exam.policy.questions?.map((q) => (
                <Field key={q.id} label={q.label}>
                  <select
                    value={
                      answers[q.id] === undefined ? '' : String(answers[q.id])
                    }
                    required
                    onChange={(e) => {
                      if (e.target.value)
                        remember({
                          answers: {
                            ...answers,
                            [q.id]: e.target.value === 'true',
                          },
                        });
                    }}
                  >
                    <option value="">Choose an answer</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                </Field>
              ))}
            </>
          ) : null}
          {isDocumentStep ? (
            <>
              <p>
                Files must pass a content and malware check before submission.
              </p>
              {app.exam.requirements.map((req) => {
                const doc = newest(app.documents, req.id);
                return (
                  <div className="upload-row" key={req.id}>
                    <div>
                      <Field
                        label={req.label + (req.required ? '' : ' (optional)')}
                      >
                        <input
                          type="file"
                          accept={req.mimeTypes.join(',')}
                          disabled={progress[req.id] !== undefined}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void upload(file, req.id);
                            e.target.value = '';
                          }}
                        />
                      </Field>
                      <small>
                        {(req.maxBytes / 1048576).toFixed(1)} MB maximum
                      </small>
                      {doc ? (
                        <p>
                          {doc.name} · {pretty(doc.status)} {doc.remarks}
                        </p>
                      ) : null}
                      {doc && ['CLEAN', 'VERIFIED'].includes(doc.status) ? (
                        <a
                          href={'/api/documents/' + doc.id}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open scanned document
                        </a>
                      ) : null}
                      {progress[req.id] !== undefined ? (
                        <progress
                          aria-label={req.label + ' upload'}
                          max={100}
                          value={progress[req.id]}
                        />
                      ) : null}
                    </div>
                    {previews[req.id] ? (
                      <img
                        src={previews[req.id]}
                        alt={req.label + ' preview'}
                      />
                    ) : null}
                  </div>
                );
              })}
            </>
          ) : null}
          {isReviewStep ? (
            <>
              <p>
                Review your details before submitting. A slot is reserved after
                submission. Your dashboard shows the reservation and any
                required payment.
              </p>
              <dl className="details-grid">
                {[...personal, ...education].map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{String(values[key] || '—')}</dd>
                  </div>
                ))}
                <div>
                  <dt>Testing center</dt>
                  <dd>{app.schedule.center.name}</dd>
                </div>
                <div>
                  <dt>Examination fee</dt>
                  <dd>{money(app.exam.feeCentavos)}</dd>
                </div>
              </dl>
              <label className="checkbox">
                <input type="checkbox" name="declaration" required /> I declare
                that my information and documents are accurate.
              </label>
              <label className="checkbox">
                <input type="checkbox" name="privacy" required />
                <span>
                  I accept the{' '}
                  <Link to="/privacy" target="_blank">
                    privacy notice
                  </Link>
                  .
                </span>
              </label>
              <label className="checkbox">
                <input type="checkbox" name="terms" required />
                <span>
                  I accept the{' '}
                  <Link to="/terms" target="_blank">
                    examination terms
                  </Link>
                  .
                </span>
              </label>
            </>
          ) : null}
          <div className="form-actions">
            {step > 0 ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setStep((n) => n - 1)}
              >
                Back
              </Button>
            ) : null}
            <Button disabled={busy || Object.keys(progress).length > 0}>
              {busy
                ? 'Working…'
                : isReviewStep
                  ? 'Submit application'
                  : 'Continue'}
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}
export function ApplicationView({ id }: { id: string }) {
  const {
    data: app,
    error,
    reload,
  } = useResource<Application>('/applications/' + id);
  const [message, setMessage] = useState(''),
    [operationError, setOperationError] = useState(false),
    [pay, setPay] = useState<{
      payment: { reference: string };
      sandbox: boolean;
      checkoutUrl?: string;
    } | null>(null),
    [busy, setBusy] = useState(false);
  async function act(work: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage('');
    try {
      await work();
      setOperationError(false);
      setMessage(success);
      reload();
    } catch (e) {
      setOperationError(true);
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main" className="shell page">
      <Link className="text-link" to="/dashboard">
        Your applications
      </Link>
      {error ? (
        <Notice error>{error}</Notice>
      ) : !app ? (
        <Skeleton />
      ) : (
        <>
          <div className="page-heading">
            <div>
              <h1>{app.exam.title}</h1>
              <p>Application {app.reference}</p>
            </div>
            <span className="status">{pretty(app.status)}</span>
          </div>
          {message ? <Notice error={operationError}>{message}</Notice> : null}
          {app.submittedAt ? (
            <Notice>
              Application recorded on {date(app.submittedAt, true)} PHT. Keep
              your reference number for support.
            </Notice>
          ) : null}
          <div className="panel">
            <h2>Examination and reservation</h2>
            <dl className="details-grid">
              <div>
                <dt>Center</dt>
                <dd>{app.schedule.center.name}</dd>
              </div>
              <div>
                <dt>Examination</dt>
                <dd>{date(app.schedule.date, true)} PHT</dd>
              </div>
              {app.reservation ? (
                <div>
                  <dt>Reservation</dt>
                  <dd>
                    {pretty(app.reservation.state)}{' '}
                    {app.reservation.state === 'HELD'
                      ? 'until ' +
                        date(app.reservation.expiresAt, true) +
                        ' PHT'
                      : ''}
                  </dd>
                </div>
              ) : null}
              {app.assignment ? (
                <div>
                  <dt>Room and seat</dt>
                  <dd>
                    {app.assignment.room.building} · {app.assignment.room.name}{' '}
                    · Seat {app.assignment.seat}
                  </dd>
                </div>
              ) : null}
            </dl>
            {editable(app) ? (
              <Button asChild>
                <Link to={'/apply/' + id}>
                  {app.status === 'FOR_CORRECTION'
                    ? 'Make corrections'
                    : 'Continue draft'}
                </Link>
              </Button>
            ) : null}
            {app.assignment?.permit ? (
              <Button asChild>
                <a href={'/api/exam-operations/permit/' + id}>
                  <FileDown size={18} /> Download examination permit
                </a>
              </Button>
            ) : null}
            {[
              'DRAFT',
              'SUBMITTED',
              'UNDER_REVIEW',
              'FOR_CORRECTION',
              'AWAITING_PAYMENT',
              'PAYMENT_VERIFICATION',
            ].includes(app.status) &&
            !app.payments.some((p) => p.state === 'PAID') ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      'Cancel this application and release any held slot?',
                    )
                  )
                    void act(async () => {
                      await post('/applications/' + id + '/cancel');
                    }, 'Application cancelled.');
                }}
              >
                Cancel application
              </Button>
            ) : null}
          </div>
          <div className="panel">
            <h2>Payment</h2>
            {app.payments.length ? (
              app.payments.map((p) => (
                <p key={p.id}>
                  {p.reference} · {pretty(p.method)} · {money(p.amount)} ·{' '}
                  {pretty(p.state)}
                </p>
              ))
            ) : (
              <p>
                {app.exam.feeCentavos
                  ? 'Examination fee ' + money(app.exam.feeCentavos)
                  : 'No examination fee.'}
              </p>
            )}
            {['AWAITING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(
              app.status,
            ) ? (
              <form
                className="form-stack compact"
                onSubmit={(e) => {
                  e.preventDefault();
                  const method = new FormData(e.currentTarget).get('method');
                  void act(async () => {
                    setPay(
                      await post('/payments/start', {
                        applicationId: id,
                        method,
                      }),
                    );
                  }, 'Payment reference ready.');
                }}
              >
                <Field label="Payment method">
                  <select name="method" defaultValue={app.payments[0]?.method}>
                    {app.exam.paymentMethods.map((method) => (
                      <option value={method} key={method}>
                        {pretty(method)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button disabled={busy}>Get payment reference</Button>
              </form>
            ) : null}
            {pay &&
            ['AWAITING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(
              app.status,
            ) ? (
              <div className="payment-actions">
                {pay.checkoutUrl ? (
                  <Button asChild>
                    <a href={pay.checkoutUrl}>Open payment checkout</a>
                  </Button>
                ) : pay.sandbox ? (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await post('/payments/sandbox', {
                          reference: pay.payment.reference,
                        });
                        setPay(null);
                      }, 'Sandbox payment reconciled.')
                    }
                  >
                    Complete sandbox payment
                  </Button>
                ) : (
                  <p>
                    Provide {pay.payment.reference} to the designated
                    over-the-counter cashier.
                  </p>
                )}
              </div>
            ) : null}
          </div>
          <div className="panel">
            <h2>
              <Files size={20} /> Documents and status history
            </h2>
            {app.documents.map((d) => (
              <p key={d.id}>
                {d.name} · {pretty(d.status)} {d.remarks && '· ' + d.remarks}
              </p>
            ))}
            {app.history.map((h, i) => (
              <article className="list-item" key={i}>
                <strong>{pretty(h.to)}</strong>
                <p>
                  {date(h.createdAt, true)} PHT {h.remarks && '· ' + h.remarks}
                </p>
              </article>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
