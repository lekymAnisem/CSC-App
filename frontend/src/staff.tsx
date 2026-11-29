import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  ClipboardCheck,
  Download,
  LogOut,
  Moon,
  Sun,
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
import type { Application, Center, Exam, Region, User } from './types';

type Action = (work: () => Promise<unknown>, success?: string) => Promise<void>;
type Stat = { label: string; count: number };
type DashboardData = {
  registered: number;
  capacity: number;
  statuses: { status: string; _count: { _all: number } }[];
  levels: Stat[];
  regions: [string, number][];
  centers: Stat[];
  trends: Stat[];
  payments: { state: string; _sum: { amount: number } }[];
};
type ReviewList = { rows: Application[]; total: number; page: number };
type Catalog = { exams: Exam[]; centers: Center[]; regions: Region[] };
type Approved = {
  id: string;
  reference: string;
  exam: Exam;
  schedule: { center: Center };
};
function Result({
  error,
  data,
  children,
}: {
  error: string;
  data: unknown;
  children: ReactNode;
}) {
  return error ? (
    <Notice error>{error}</Notice>
  ) : data === null ? (
    <Skeleton />
  ) : (
    <>{children}</>
  );
}
function Bars({ title, items }: { title: string; items: Stat[] }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="panel">
      <h3>{title}</h3>
      {items.length ? (
        items.map((i) => (
          <div className="bar-row" key={i.label}>
            <span>{i.label}</span>
            <progress max={max} value={i.count} aria-label={i.label} />
            <strong>{i.count}</strong>
          </div>
        ))
      ) : (
        <p>No applications recorded in this view.</p>
      )}
    </div>
  );
}
function Metrics() {
  const data = useResource<DashboardData>('/admin/reports/dashboard', 30000),
    health = useResource('/health/ready', 30000);
  const d = data.data;
  const get = (...statuses: string[]) =>
    d?.statuses
      .filter((row) => statuses.includes(row.status))
      .reduce((n, v) => n + v._count._all, 0) ?? 0;
  const totals = [
    ['Registered applicants', d?.registered],
    ['Applications', d?.statuses.reduce((n, v) => n + v._count._all, 0)],
    [
      'Pending',
      get(
        'SUBMITTED',
        'UNDER_REVIEW',
        'FOR_CORRECTION',
        'AWAITING_PAYMENT',
        'PAYMENT_VERIFICATION',
      ),
    ],
    ['Approved', get('APPROVED', 'EXAMINATION_SCHEDULED', 'COMPLETED')],
    ['Rejected', get('REJECTED')],
    ['Available slots', d?.capacity],
  ];
  return (
    <Result {...data}>
      <div className="metric-grid">
        {totals.map(([label, total]) => (
          <article className="panel metric" key={label}>
            <span>{label}</span>
            <strong>{total ?? 0}</strong>
          </article>
        ))}
      </div>
      <Notice>
        {health.error
          ? 'Service dependency unavailable'
          : health.data
            ? 'Service dependencies ready'
            : 'Checking service dependencies'}
      </Notice>
      {d ? (
        <div className="exam-grid">
          <Bars
            title="Applications by level"
            items={d.levels.map((s) => ({ ...s, label: pretty(s.label) }))}
          />
          <Bars
            title="Applications by region"
            items={d.regions.map(([label, count]) => ({ label, count }))}
          />
          <Bars title="Applications by testing center" items={d.centers} />
          <Bars
            title="Recent hourly submissions (PHT)"
            items={d.trends.slice(-12)}
          />
          <div className="panel">
            <h3>Payments</h3>
            {d.payments.length ? (
              d.payments.map((p) => (
                <p key={p.state}>
                  {pretty(p.state)} · {money(p._sum.amount || 0)}
                </p>
              ))
            ) : (
              <p>No payment transactions.</p>
            )}
          </div>
        </div>
      ) : null}
    </Result>
  );
}
function Review({ action }: { action: Action }) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState(''),
    [selected, setSelected] = useState(''),
    [checked, setChecked] = useState<string[]>([]);
  const list = useResource<ReviewList>(
    '/admin/applications?' +
      new URLSearchParams({
        page: String(page),
        ...(search ? { search } : {}),
        ...(filter ? { status: filter } : {}),
      }),
  );
  const detail = useResource<Application>(
      selected ? '/admin/applications/' + selected : null,
    ),
    a = detail.data;
  const statuses = [
    'SUBMITTED',
    'UNDER_REVIEW',
    'FOR_CORRECTION',
    'AWAITING_PAYMENT',
    'PAYMENT_VERIFICATION',
    'APPROVED',
    'REJECTED',
    'EXAMINATION_SCHEDULED',
    'COMPLETED',
    'CANCELLED',
    'EXPIRED',
  ];
  return (
    <>
      <div className="panel">
        <h2>Applications</h2>
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(String(new FormData(e.currentTarget).get('search')));
            setPage(1);
            setChecked([]);
          }}
        >
          <Field label="Reference number">
            <input
              name="search"
              type="search"
              placeholder="Search references"
            />
          </Field>
          <Field label="Status">
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
                setChecked([]);
              }}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {pretty(s)}
                </option>
              ))}
            </select>
          </Field>
          <Button>Search</Button>
        </form>
        <Result {...list}>
          {list.data?.rows.length ? (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Select</th>
                      <th scope="col">Reference</th>
                      <th scope="col">Examination</th>
                      <th scope="col">Center</th>
                      <th scope="col">Status</th>
                      <th scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.rows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={'Select ' + row.reference}
                            checked={checked.includes(row.id)}
                            onChange={(e) =>
                              setChecked(
                                e.target.checked
                                  ? [...checked, row.id]
                                  : checked.filter((id) => id !== row.id),
                              )
                            }
                          />
                        </td>
                        <td>{row.reference}</td>
                        <td>{row.exam.title}</td>
                        <td>{row.schedule.center.name}</td>
                        <td>
                          <span className="status">{pretty(row.status)}</span>
                        </td>
                        <td>
                          <Button
                            variant="outline"
                            onClick={() => setSelected(row.id)}
                          >
                            Review
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="form-actions">
                <Button
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => {
                    setChecked([]);
                    setPage((n) => n - 1);
                  }}
                >
                  Previous page
                </Button>
                <span>
                  Page {page} · {list.data.total} results
                </span>
                <Button
                  variant="outline"
                  disabled={page * 25 >= list.data.total}
                  onClick={() => {
                    setChecked([]);
                    setPage((n) => n + 1);
                  }}
                >
                  Next page
                </Button>
                {checked.length ? (
                  <Button
                    onClick={() =>
                      void action(async () => {
                        const result = await post('/admin/applications/bulk', {
                          ids: checked,
                        });
                        setChecked([]);
                        list.reload();
                        detail.reload();
                        if (result.some((v: { ok: boolean }) => !v.ok))
                          throw new Error(
                            'Some selected applications could not move to review. Review the updated list.',
                          );
                      }, 'Selected applications moved to review.')
                    }
                  >
                    Move selected to review
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <p>No matching applications.</p>
          )}
        </Result>
      </div>
      {selected ? (
        <div className="panel">
          <Result {...detail}>
            {a ? (
              <>
                <h2>{a.reference}</h2>
                <p>
                  {a.exam.title} · {pretty(a.status)} · {a.schedule.center.name}
                </p>
                <p>
                  {a.applicant?.profile?.firstName}{' '}
                  {a.applicant?.profile?.lastName} · {a.applicant?.email}
                </p>
                <dl className="details-grid">
                  {Object.entries(a.details).map(([key, value]) => (
                    <div key={key}>
                      <dt>{pretty(key.replace(/([A-Z])/g, ' $1'))}</dt>
                      <dd>
                        {typeof value === 'object'
                          ? Object.entries(value as Record<string, unknown>)
                              .map(([k, v]) => `${k}: ${v ? 'Yes' : 'No'}`)
                              .join(', ')
                          : String(value ?? '—')}
                      </dd>
                    </div>
                  ))}
                </dl>
                <h3>Application documents</h3>
                {a.documents.map((d) => (
                  <form
                    className="list-item filters"
                    key={d.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = Object.fromEntries(
                        new FormData(
                          e.currentTarget,
                          e.nativeEvent instanceof SubmitEvent
                            ? e.nativeEvent.submitter
                            : undefined,
                        ),
                      );
                      void action(async () => {
                        await patch(
                          `/admin/applications/${a.id}/documents/${d.id}`,
                          {
                            status: data.status,
                            remarks: data.remarks || undefined,
                          },
                        );
                        detail.reload();
                      }, 'Document review saved.');
                    }}
                  >
                    <div>
                      <strong>{d.name}</strong>
                      <p>
                        {pretty(d.status)} {d.remarks}
                      </p>
                      {['VERIFIED', 'CLEAN', 'REJECTED'].includes(d.status) ? (
                        <a
                          href={'/api/documents/' + d.id}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open scanned file
                        </a>
                      ) : null}
                    </div>
                    {['SUBMITTED', 'UNDER_REVIEW'].includes(a.status) ? (
                      <>
                        <Field label="Correction reason">
                          <input name="remarks" maxLength={500} />
                        </Field>
                        <Button
                          name="status"
                          value="VERIFIED"
                          variant="outline"
                        >
                          Verify
                        </Button>
                        <Button
                          name="status"
                          value="REJECTED"
                          variant="outline"
                        >
                          Reject document
                        </Button>
                      </>
                    ) : null}
                  </form>
                ))}
                {['SUBMITTED', 'UNDER_REVIEW'].includes(a.status) ? (
                  <form
                    className="form-stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = Object.fromEntries(
                        new FormData(e.currentTarget),
                      );
                      if (
                        ['APPROVED', 'REJECTED'].includes(
                          String(data.status),
                        ) &&
                        !window.confirm(
                          'Confirm the selected application decision?',
                        )
                      )
                        return;
                      void action(async () => {
                        await patch('/admin/applications/' + a.id, data);
                        detail.reload();
                        list.reload();
                      }, 'Application updated.');
                    }}
                  >
                    <Field label="Decision">
                      <select name="status">
                        {(a.status === 'SUBMITTED'
                          ? [
                              'UNDER_REVIEW',
                              'FOR_CORRECTION',
                              'APPROVED',
                              'REJECTED',
                            ]
                          : ['FOR_CORRECTION', 'APPROVED', 'REJECTED']
                        ).map((s) => (
                          <option key={s} value={s}>
                            {pretty(s)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Applicant-facing remarks">
                      <textarea name="remarks" maxLength={1000} />
                    </Field>
                    <Button>Save decision</Button>
                  </form>
                ) : null}
                <form
                  className="form-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const data = Object.fromEntries(new FormData(form));
                    void action(async () => {
                      await post(
                        '/admin/applications/' + a.id + '/internal-note',
                        data,
                      );
                      form.reset();
                      detail.reload();
                    }, 'Internal note added.');
                  }}
                >
                  <Field label="Internal note">
                    <textarea name="remarks" required maxLength={1000} />
                  </Field>
                  <Button variant="outline">Add internal note</Button>
                </form>
                <h3>Status history</h3>
                {a.history.map((h, i) => (
                  <p key={i}>
                    {date(h.createdAt, true)} · {pretty(h.to)}{' '}
                    {h.internal ? '· Internal' : ''} {h.remarks}
                  </p>
                ))}
              </>
            ) : null}
          </Result>
        </div>
      ) : null}
    </>
  );
}
type InputDef = {
  key: string;
  label: string;
  type?: string;
  default?: string;
  optional?: boolean;
  options?: [string, string][];
};
function Entry({
  title,
  fields,
  onSubmit,
}: {
  title: string;
  fields: InputDef[];
  onSubmit: (values: Record<string, FormDataEntryValue>) => void;
}) {
  return (
    <details className="panel entry">
      <summary>{title}</summary>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(Object.fromEntries(new FormData(e.currentTarget)));
        }}
      >
        <div className="form-grid">
          {fields.map((f) => (
            <Field key={f.key} label={f.label}>
              {f.options ? (
                <select
                  name={f.key}
                  required={!f.optional}
                  defaultValue={f.default ?? ''}
                >
                  <option value="">Select</option>
                  {f.options.map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea
                  name={f.key}
                  defaultValue={f.default}
                  required={!f.optional}
                />
              ) : (
                <input
                  name={f.key}
                  type={f.type ?? 'text'}
                  defaultValue={f.default}
                  required={!f.optional}
                />
              )}
            </Field>
          ))}
        </div>
        <Button>
          Save{' '}
          {title
            .toLowerCase()
            .replace(/^(create|add|import|assign|record|publish) /, '')}
        </Button>
      </form>
    </details>
  );
}
function CatalogTools({ user, action }: { user: User; action: Action }) {
  const catalog = useResource<Catalog>('/admin/catalog'),
    d = catalog.data;
  const regions =
      d?.regions.map((r) => [r.id, r.name] as [string, string]) ?? [],
    centers = d?.centers.map((r) => [r.id, r.name] as [string, string]) ?? [],
    exams = d?.exams.map((r) => [r.id, r.title] as [string, string]) ?? [];
  const write =
    (
      name: string,
      transform: (v: Record<string, FormDataEntryValue>) => unknown = (v) => v,
    ) =>
    (data: Record<string, FormDataEntryValue>) =>
      void action(async () => {
        await post('/admin/catalog/' + name, transform(data));
        catalog.reload();
      }, 'Catalog updated.');
  const input = (
    key: string,
    label: string,
    type?: string,
    optional = false,
    def?: string,
  ): InputDef => ({ key, label, type, optional, default: def });
  const choice = (
    key: string,
    label: string,
    options: [string, string][],
  ): InputDef => ({ key, label, options });
  const yes: [string, string][] = [
    ['true', 'Yes'],
    ['false', 'No'],
  ];
  return (
    <Result {...catalog}>
      <h2>Examinations and centers</h2>
      {user.permissions.includes('users') ? (
        <>
          <Entry
            title="Create examination"
            fields={[
              input('title', 'Title'),
              choice('level', 'Level', [
                ['PROFESSIONAL', 'Professional'],
                ['SUBPROFESSIONAL', 'Subprofessional'],
              ]),
              input('description', 'Description', 'textarea'),
              input('opensAt', 'Filing opens (PHT)', 'datetime-local'),
              input('closesAt', 'Filing closes (PHT)', 'datetime-local'),
              input('feeCentavos', 'Fee in centavos', 'number', false, '0'),
              input(
                'holdMinutes',
                'Reservation in minutes',
                'number',
                false,
                '4320',
              ),
              choice('paymentTiming', 'Payment timing', [
                ['BEFORE_REVIEW', 'Before review'],
                ['AFTER_REVIEW', 'After review'],
              ]),
              input(
                'paymentMethods',
                'Payment method codes, comma-separated',
                'text',
                true,
              ),
              input(
                'policy',
                'Eligibility and education policy (JSON)',
                'textarea',
                false,
                '{}',
              ),
              input('instructions', 'Permit instructions', 'textarea', true),
            ]}
            onSubmit={write('exam', (v) => ({
              ...v,
              opensAt: v.opensAt + ':00+08:00',
              closesAt: v.closesAt + ':00+08:00',
              feeCentavos: Number(v.feeCentavos),
              holdMinutes: Number(v.holdMinutes),
              paymentMethods: String(v.paymentMethods)
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
              policy: JSON.parse(String(v.policy)),
            }))}
          />
          <Entry
            title="Add requirement"
            fields={[
              choice('examId', 'Examination', exams),
              input('label', 'Label'),
              input('kind', 'Requirement code'),
              choice('required', 'Required', yes),
              input(
                'mimeTypes',
                'Allowed MIME types, comma-separated',
                'text',
                false,
                'image/png,image/jpeg',
              ),
              input('maxBytes', 'Maximum bytes', 'number', false, '5242880'),
            ]}
            onSubmit={write('requirement', (v) => ({
              ...v,
              required: v.required === 'true',
              maxBytes: Number(v.maxBytes),
              mimeTypes: String(v.mimeTypes)
                .split(',')
                .map((x) => x.trim()),
            }))}
          />
          <Entry
            title="Add region"
            fields={[input('id', 'Region code'), input('name', 'Region name')]}
            onSubmit={write('region')}
          />
          <Entry
            title="Import addresses"
            fields={[input('records', 'Address array JSON', 'textarea')]}
            onSubmit={write('addresses', (v) => JSON.parse(String(v.records)))}
          />
          <Entry
            title="Publish announcement"
            fields={[
              input('title', 'Title'),
              input('body', 'Announcement', 'textarea'),
            ]}
            onSubmit={write('announcement')}
          />
        </>
      ) : null}
      <Entry
        title="Add testing center"
        fields={[
          choice('regionId', 'Region', regions),
          input('name', 'Center name'),
          input('address', 'Venue address'),
        ]}
        onSubmit={write('center')}
      />
      <Entry
        title="Add examination room"
        fields={[
          choice('centerId', 'Testing center', centers),
          input('name', 'Room name'),
          input('building', 'Building'),
          input('capacity', 'Capacity', 'number'),
          input('examinerId', 'Examiner account ID', 'text', true),
        ]}
        onSubmit={write('room', (v) => ({
          ...v,
          capacity: Number(v.capacity),
          examinerId: v.examinerId || undefined,
        }))}
      />
      <Entry
        title="Add examination schedule"
        fields={[
          choice('examId', 'Examination', exams),
          choice('centerId', 'Testing center', centers),
          input('date', 'Examination date and time (PHT)', 'datetime-local'),
          input('capacity', 'Slot capacity', 'number'),
        ]}
        onSubmit={write('schedule', (v) => ({
          ...v,
          date: v.date + ':00+08:00',
          capacity: Number(v.capacity),
        }))}
      />
      <Entry
        title="Update examination schedule or capacity"
        fields={[
          choice(
            'scheduleId',
            'Schedule',
            d?.exams.flatMap((exam) =>
              exam.schedules.map(
                (schedule) =>
                  [
                    schedule.id,
                    exam.title +
                      ' · ' +
                      schedule.center.name +
                      ' · ' +
                      date(schedule.date, true),
                  ] as [string, string],
              ),
            ) ?? [],
          ),
          input(
            'date',
            'New examination date and time (PHT)',
            'datetime-local',
            true,
          ),
          input('capacity', 'New capacity', 'number', true),
        ]}
        onSubmit={(form) =>
          void action(async () => {
            if (!form.date && !form.capacity)
              throw new Error('Enter a new date or capacity.');
            await patch('/admin/catalog/schedule/' + form.scheduleId, {
              date: form.date ? form.date + ':00+08:00' : undefined,
              capacity: form.capacity ? Number(form.capacity) : undefined,
            });
            catalog.reload();
          }, 'Schedule updated.')
        }
      />
      {user.permissions.includes('users') ? (
        <Entry
          title="Update filing window"
          fields={[
            choice('examId', 'Examination', exams),
            input('opensAt', 'New opening (PHT)', 'datetime-local', true),
            input('closesAt', 'New closing (PHT)', 'datetime-local', true),
          ]}
          onSubmit={(form) =>
            void action(async () => {
              if (!form.opensAt && !form.closesAt)
                throw new Error('Enter an opening or closing date.');
              await patch('/admin/catalog/exam/' + form.examId, {
                opensAt: form.opensAt ? form.opensAt + ':00+08:00' : undefined,
                closesAt: form.closesAt
                  ? form.closesAt + ':00+08:00'
                  : undefined,
              });
              catalog.reload();
            }, 'Filing window updated.')
          }
        />
      ) : null}
      <div className="panel">
        <h3>Examination events</h3>
        {d?.exams.map((exam) => (
          <article className="list-item" key={exam.id}>
            <h3>
              {exam.title}{' '}
              <span className="status">
                {exam.suspended
                  ? 'Suspended'
                  : exam.published
                    ? 'Published'
                    : 'Unpublished'}
              </span>
            </h3>
            <p>
              {date(exam.opensAt)} – {date(exam.closesAt)} ·{' '}
              {exam.schedules.length} schedules
            </p>
            {user.permissions.includes('users') ? (
              <div className="form-actions">
                <Button
                  variant="outline"
                  onClick={() =>
                    void action(async () => {
                      if (!exam.published && !exam.schedules.length)
                        throw new Error('Add a schedule before publishing.');
                      await patch('/admin/catalog/exam/' + exam.id, {
                        published: !exam.published,
                      });
                      catalog.reload();
                    }, 'Publication updated.')
                  }
                >
                  {exam.published ? 'Unpublish' : 'Publish'}
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    void action(async () => {
                      await patch('/admin/catalog/exam/' + exam.id, {
                        suspended: !exam.suspended,
                      });
                      catalog.reload();
                    }, 'Filing availability updated.')
                  }
                >
                  {exam.suspended ? 'Resume filing' : 'Suspend filing'}
                </Button>
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </Result>
  );
}
export function Attendance({ action }: { action: Action }) {
  const [params] = useSearchParams(),
    [value, setValue] = useState(params.get('permit') ?? ''),
    [result, setResult] = useState<{
      name: string;
      reference: string;
      room: string;
      seat: number;
      schedule: string;
      present?: boolean;
    } | null>(null);
  const [identity, setIdentity] = useState(false);
  const verify = (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    setIdentity(false);
    void action(
      async () =>
        setResult(
          await api(
            '/exam-operations/verify?token=' + encodeURIComponent(value),
          ),
        ),
      'Permit verified.',
    );
  };
  const mark = (present: boolean) =>
    void action(async () => {
      await post('/exam-operations/attendance', {
        token: value,
        present,
        identityChecked: identity,
      });
      setResult((v) => (v ? { ...v, present } : null));
    }, 'Attendance recorded.');
  return (
    <div className="panel">
      <h2>Permit verification and attendance</h2>
      <p>
        Scan the permit QR with a device camera to open its verification link,
        or paste the signed permit code.
      </p>
      <form className="form-stack" onSubmit={verify}>
        <Field label="Signed permit code">
          <input
            value={value}
            required
            onChange={(e) => {
              setValue(e.target.value);
              setResult(null);
            }}
          />
        </Field>
        <Button>Verify permit</Button>
      </form>
      {result ? (
        <div className="list-item">
          <h3>{result.name}</h3>
          <p>
            {result.reference} · {result.room} · Seat {result.seat} ·{' '}
            {date(result.schedule, true)}
          </p>
          {result.present !== undefined ? (
            <p>Recorded {result.present ? 'present' : 'absent'}.</p>
          ) : (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={identity}
                  onChange={(e) => setIdentity(e.target.checked)}
                />{' '}
                I matched the applicant to their original identification.
              </label>
              <div className="form-actions">
                <Button disabled={!identity} onClick={() => mark(true)}>
                  Mark present
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (window.confirm('Record this applicant as absent?'))
                      mark(false);
                  }}
                >
                  Mark absent
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
function Seating({ action }: { action: Action }) {
  const approvals = useResource<Approved[]>('/exam-operations/approved');
  return (
    <div className="panel">
      <h2>Seat assignment and permit issuance</h2>
      <Result {...approvals}>
        {approvals.data?.length ? (
          approvals.data.map((app) => (
            <form
              className="filters list-item"
              key={app.id}
              onSubmit={(e) => {
                e.preventDefault();
                const data = Object.fromEntries(new FormData(e.currentTarget));
                void action(async () => {
                  await post('/exam-operations/assign', {
                    applicationId: app.id,
                    roomId: data.roomId,
                    seat: Number(data.seat),
                  });
                  approvals.reload();
                }, 'Seat assigned and permit issued.');
              }}
            >
              <div>
                <strong>{app.reference}</strong>
                <p>
                  {app.exam.title} · {app.schedule.center.name}
                </p>
              </div>
              <Field label="Examination room">
                <select name="roomId" required>
                  <option value="">Choose a room</option>
                  {app.schedule.center.rooms?.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.building} · {room.name} ({room.capacity})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Seat number">
                <input type="number" name="seat" min={1} required />
              </Field>
              <Button>Assign seat</Button>
            </form>
          ))
        ) : (
          <p>No approved applications are waiting for a seat.</p>
        )}
      </Result>
    </div>
  );
}
function Finance({ action }: { action: Action }) {
  const list = useResource<
    {
      id: string;
      reference: string;
      method: string;
      amount: number;
      state: string;
      receipt?: string;
    }[]
  >('/payments/transactions');
  return (
    <div className="panel">
      <h2>Payment transactions</h2>
      <Result {...list}>
        {list.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Method</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Receipt</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((p) => (
                  <tr key={p.id}>
                    <td>{p.reference}</td>
                    <td>{pretty(p.method)}</td>
                    <td>{money(p.amount)}</td>
                    <td>{pretty(p.state)}</td>
                    <td>{p.receipt ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No payments in this view.</p>
        )}
      </Result>
      <Entry
        title="Record verified over-the-counter receipt"
        fields={[
          { key: 'reference', label: 'Payment reference' },
          { key: 'receipt', label: 'Cashier receipt number' },
          { key: 'amount', label: 'Amount in centavos', type: 'number' },
        ]}
        onSubmit={(v) =>
          void action(async () => {
            if (
              !window.confirm(
                'Confirm that you verified this receipt against the cashier record.',
              )
            )
              throw new Error('Reconciliation cancelled.');
            const result = await post('/payments/reconcile', {
              ...v,
              amount: Number(v.amount),
              currency: 'PHP',
            });
            list.reload();
            if (result.state !== 'PAID')
              throw new Error(
                'Receipt recorded for follow-up. The reservation is no longer payable.',
              );
          }, 'Receipt reconciled.')
        }
      />
    </div>
  );
}
function Support({ action }: { action: Action }) {
  const tickets =
    useResource<
      {
        id: string;
        subject: string;
        message: string;
        response?: string;
        status: string;
      }[]
    >('/admin/tickets');
  return (
    <div className="panel">
      <h2>Support tickets</h2>
      <Result {...tickets}>
        {tickets.data?.length ? (
          tickets.data.map((t) => (
            <form
              className="list-item form-stack"
              key={t.id}
              onSubmit={(e) => {
                e.preventDefault();
                const values = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                void action(async () => {
                  await patch('/admin/tickets/' + t.id, values);
                  tickets.reload();
                }, 'Ticket reply saved.');
              }}
            >
              <h3>{t.subject}</h3>
              <p>{t.message}</p>
              <Field label="Reply">
                <textarea
                  name="response"
                  required
                  maxLength={3000}
                  defaultValue={t.response}
                />
              </Field>
              <Field label="Ticket status">
                <select name="status" defaultValue={t.status}>
                  <option value="OPEN">Open</option>
                  <option value="RESOLVED">Resolved</option>
                </select>
              </Field>
              <Button>Save reply</Button>
            </form>
          ))
        ) : (
          <p>No support tickets in this view.</p>
        )}
      </Result>
    </div>
  );
}
function Audit() {
  const records =
    useResource<
      { id: string; createdAt: string; action: string; target: string }[]
    >('/admin/audit');
  return (
    <div className="panel">
      <h2>Audit events</h2>
      <Result {...records}>
        {records.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time (PHT)</th>
                  <th>Action</th>
                  <th>Target</th>
                </tr>
              </thead>
              <tbody>
                {records.data.map((r) => (
                  <tr key={r.id}>
                    <td>{date(r.createdAt, true)}</td>
                    <td>{pretty(r.action)}</td>
                    <td>{r.target}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No audit events recorded.</p>
        )}
      </Result>
    </div>
  );
}
function Exports({ user }: { user: User }) {
  const types = [
    'applicants',
    'rooms',
    'regional',
    'professional',
    'subprofessional',
    ...(user.permissions.some((p) => ['finance', 'audit'].includes(p))
      ? ['payments']
      : []),
    'attendance',
    'daily',
    'capacity',
  ];
  const [page, setPage] = useState(1);
  return (
    <div className="panel">
      <h2>Download reports</h2>
      <p>Individual-record exports include up to 1,000 rows per page.</p>
      <Field label="Export page">
        <input
          type="number"
          min={1}
          max={1000}
          value={page}
          onChange={(e) =>
            setPage(Math.min(1000, Math.max(1, Number(e.target.value))))
          }
        />
      </Field>
      <div className="schedule-list">
        {types.map((t) => (
          <div className="schedule-row" key={t}>
            <strong>{pretty(t)}</strong>
            <div className="form-actions">
              {['csv', 'xlsx', 'pdf'].map((f) => (
                <Button key={f} asChild variant="outline">
                  <a
                    href={`/api/admin/reports/${t}/${f}?page=${page}`}
                    aria-label={`Download ${t} ${f}`}
                  >
                    <Download size={15} />
                    {f.toUpperCase()}
                  </a>
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
function StaffAccounts({ action }: { action: Action }) {
  const [email, setEmail] = useState('');
  const user = useResource<{
    id: string;
    email: string;
    roleId: string;
    regionId: string | null;
    verifiedAt: string | null;
    mfaEnabled: boolean;
  }>(email ? '/admin/users?email=' + encodeURIComponent(email) : null);
  const catalog = useResource<Catalog>('/admin/catalog');
  const roles = [
    'APPLICANT',
    'REGIONAL_ADMIN',
    'REVIEWER',
    'FINANCE',
    'COORDINATOR',
    'PROCTOR',
    'SUPPORT',
    'AUDITOR',
  ];
  return (
    <div className="panel">
      <h2>Staff accounts</h2>
      <p>
        Look up an account by verified email. Staff roles require an enrolled
        authenticator and revoke existing sessions.
      </p>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          const next = String(new FormData(e.currentTarget).get('email'));
          if (next === email) user.reload();
          else setEmail(next);
        }}
      >
        <Field label="Account email">
          <input name="email" type="email" required />
        </Field>
        <Button>Find account</Button>
      </form>
      {user.error ? (
        <Notice error>{user.error}</Notice>
      ) : email && !user.data ? (
        <p>Account details will appear here if a matching account exists.</p>
      ) : null}
      {user.data ? (
        <form
          className="form-stack list-item"
          key={user.data.id + user.data.roleId}
          onSubmit={(e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            if (
              !window.confirm(
                'Save this staff role and revoke the account’s current sessions?',
              )
            )
              return;
            void action(async () => {
              await patch('/admin/users', {
                email,
                roleId: data.roleId,
                regionId: data.regionId || null,
              });
              user.reload();
            }, 'Role and region updated.');
          }}
        >
          <p>
            <strong>{user.data.email}</strong> · {pretty(user.data.roleId)} ·{' '}
            {user.data.verifiedAt ? 'Verified' : 'Unverified'} ·{' '}
            {user.data.mfaEnabled ? 'MFA enabled' : 'MFA pending'}
          </p>
          <p>
            Account ID <code>{user.data.id}</code>
          </p>
          {user.data.roleId !== 'SUPER_ADMIN' ? (
            <>
              <Field label="Role">
                <select name="roleId" defaultValue={user.data.roleId}>
                  {roles.map((role) => (
                    <option value={role} key={role}>
                      {pretty(role)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Assigned region">
                <select name="regionId" defaultValue={user.data.regionId ?? ''}>
                  <option value="">No region</option>
                  {catalog.data?.regions.map((region) => (
                    <option value={region.id} key={region.id}>
                      {region.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Button>Save staff access</Button>
            </>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
export function Staff({
  user,
  logout,
  scan = false,
}: {
  user: User;
  logout: () => void;
  scan?: boolean;
}) {
  const tabs = [
    ['reports', 'Overview'],
    ['review', 'Applications'],
    ['catalog', 'Exam catalog'],
    ['finance', 'Payments'],
    ['coordinate', 'Seating'],
    ['attendance', 'Attendance'],
    ['support', 'Support'],
    ['audit', 'Audit'],
    ['users', 'Staff accounts'],
  ].filter(([id]) => user.permissions.includes(id));
  if (user.permissions.includes('reports')) tabs.push(['exports', 'Reports']);
  const [params, setParams] = useSearchParams(),
    tab = scan ? 'attendance' : params.get('tab') || tabs[0]?.[0],
    [dark, setDark] = useState(
      () => localStorage.getItem('staff-theme') === 'dark',
    );
  const [message, setMessage] = useState(''),
    [error, setError] = useState(false);
  const action: Action = async (work, success = 'Changes saved.') => {
    setMessage('');
    try {
      await work();
      setError(false);
      setMessage(success);
    } catch (e) {
      setError(true);
      setMessage((e as Error).message);
    }
  };
  return (
    <main id="main" className={`staff-theme ${dark ? 'dark-theme' : ''}`}>
      <div className="shell page">
        <div className="page-heading">
          <div>
            <div className="eyebrow dark">
              <span /> EXAMDESK STAFF PORTAL
            </div>
            <h1>Administration</h1>
            <p>
              {pretty(user.roleId)} · {user.email}
            </p>
          </div>
          <div className="form-actions">
            <Button
              variant="outline"
              onClick={() => {
                localStorage.setItem('staff-theme', dark ? 'light' : 'dark');
                setDark(!dark);
              }}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}{' '}
              {dark ? 'Light' : 'Dark'} mode
            </Button>
            <Button variant="outline" onClick={logout}>
              <LogOut size={17} /> Sign out
            </Button>
          </div>
        </div>
        <div className="workspace">
          <nav className="sidebar" aria-label="Staff modules">
            {tabs.map(([id, label]) => (
              <Link
                key={id}
                aria-current={tab === id ? 'page' : undefined}
                className={tab === id ? 'selected' : ''}
                to={'/staff?tab=' + id}
                onClick={() => {
                  if (!scan) setParams({ tab: id });
                  setMessage('');
                }}
              >
                {id === 'reports' ? (
                  <BarChart3 size={18} />
                ) : (
                  <ClipboardCheck size={18} />
                )}{' '}
                {label}
              </Link>
            ))}
          </nav>
          <div>
            {message ? <Notice error={error}>{message}</Notice> : null}
            {!tabs.some(([id]) => id === tab) ? (
              <Notice error>
                This staff module is unavailable for your account.
              </Notice>
            ) : tab === 'reports' ? (
              <Metrics />
            ) : tab === 'review' ? (
              <Review action={action} />
            ) : tab === 'catalog' ? (
              <CatalogTools user={user} action={action} />
            ) : tab === 'finance' ? (
              <Finance action={action} />
            ) : tab === 'coordinate' ? (
              <Seating action={action} />
            ) : tab === 'attendance' ? (
              <Attendance action={action} />
            ) : tab === 'support' ? (
              <Support action={action} />
            ) : tab === 'audit' ? (
              <Audit />
            ) : tab === 'users' ? (
              <StaffAccounts action={action} />
            ) : (
              <Exports user={user} />
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
