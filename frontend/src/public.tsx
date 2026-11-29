import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Accessibility,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  FileCheck2,
  FileText,
  Globe2,
  GraduationCap,
  Headphones,
  MapPin,
  Menu,
  ShieldCheck,
  Ticket,
  Users,
} from 'lucide-react';
import { Button, date, Notice, Skeleton, useResource } from './ui';
import type { Exam, User } from './types';

export type Lang = 'en' | 'fil';
const langCopy = {
  en: {
    exams: 'Examinations',
    guide: 'How to apply',
    requirements: 'Requirements',
    help: 'Help center',
    signIn: 'Sign in',
    create: 'Create account',
    available: 'Available examinations',
    status: 'Track application',
    hero: 'Your path to\npublic service',
    desc: 'Find civil service examinations, choose a testing center, and manage your application in one place.',
    browse: 'Browse examinations',
    independent: 'Independent application platform',
    open: 'Applications open',
    closed: 'Applications closed',
    view: 'View examination',
    sub: 'Choose an examination level to view available dates, testing centers, and slots.',
  },
  fil: {
    exams: 'Mga pagsusulit',
    guide: 'Paano mag-apply',
    requirements: 'Mga kinakailangan',
    help: 'Sentro ng tulong',
    signIn: 'Mag-sign in',
    create: 'Gumawa ng account',
    available: 'Mga available na pagsusulit',
    status: 'Subaybayan ang aplikasyon',
    hero: 'Ang iyong landas sa\nserbisyong publiko',
    desc: 'Maghanap ng pagsusulit, pumili ng sentro, at pamahalaan ang iyong aplikasyon sa iisang lugar.',
    browse: 'Tingnan ang mga pagsusulit',
    independent: 'Malayang plataporma ng aplikasyon',
    open: 'Bukas ang aplikasyon',
    closed: 'Sarado ang aplikasyon',
    view: 'Tingnan ang pagsusulit',
    sub: 'Pumili ng antas upang makita ang mga petsa, sentro, at bakanteng slot.',
  },
};
export function Header({
  user,
  lang,
  onLang,
}: {
  user: User | null;
  lang: Lang;
  onLang: () => void;
}) {
  const [menu, setMenu] = useState(false),
    t = langCopy[lang];
  const home = user?.roleId === 'APPLICANT' ? '/dashboard' : '/staff';
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="utility">
        <div className="shell utility-inner">
          <span>
            <ShieldCheck size={15} />
            {t.independent}
          </span>
          <button onClick={onLang}>
            <Globe2 size={15} />
            {lang === 'en' ? 'English / Filipino' : 'Filipino / English'}
          </button>
        </div>
      </div>
      <header className="nav">
        <div className="shell nav-inner">
          <Link className="brand" to="/">
            <span className="brand-mark">
              <GraduationCap size={27} />
            </span>
            <span>
              ExamDesk<small>CIVIL SERVICE EXAMINATIONS</small>
            </span>
          </Link>
          <button
            type="button"
            className="mobile-menu"
            aria-label="Toggle navigation"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <Menu />
          </button>
          <nav
            aria-label="Main navigation"
            className={menu ? 'nav-links opened' : 'nav-links'}
          >
            <a href="/#examinations" onClick={() => setMenu(false)}>
              {t.exams}
            </a>
            <a href="/#guide" onClick={() => setMenu(false)}>
              {t.guide}
            </a>
            <a href="/#requirements" onClick={() => setMenu(false)}>
              {t.requirements}
            </a>
            <a href="/#help" onClick={() => setMenu(false)}>
              {t.help}
            </a>
          </nav>
          <div className="nav-actions">
            {user ? (
              <Button asChild>
                <Link to={home}>Dashboard</Link>
              </Button>
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link to="/account/login">{t.signIn}</Link>
                </Button>
                <Button asChild>
                  <Link to="/account/register">{t.create}</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="halo halo-a" />
      <div className="halo halo-b" />
      <div className="halo halo-c" />
      <div className="paper-shadow" />
      <div className="paper">
        <div className="paper-head">
          <div className="paper-icon">
            <FileText size={25} />
          </div>
          <div>
            <i />
            <i />
          </div>
        </div>
        <div className="paper-rule" />
        {[1, 2, 3].map((row) => (
          <div className="paper-row" key={row}>
            <span>
              <Check size={13} />
            </span>
            <div>
              <i />
              <i />
            </div>
          </div>
        ))}
        <div className="paper-line" />
        <div className="paper-line short" />
      </div>
      <div className="hero-calendar">
        <CalendarDays size={28} />
      </div>
      <div className="hero-stamp">
        <BadgeCheck size={39} />
      </div>
      <span className="hero-plus plus-a">+</span>
      <span className="hero-plus plus-b">+</span>
      <span className="hero-plus plus-c">+</span>
    </div>
  );
}
export function ExamCard({ exam, lang = 'en' }: { exam: Exam; lang?: Lang }) {
  const t = langCopy[lang];
  const places = new Set(exam.schedules.map((s) => s.center.id)).size;
  const slots = exam.schedules.reduce(
    (n, s) =>
      n + (s.inventory ? s.inventory.capacity - s.inventory.allocated : 0),
    0,
  );
  const Icon = exam.level === 'PROFESSIONAL' ? BriefcaseBusiness : BookOpen;
  return (
    <article className="exam-card">
      <div className="exam-card-top">
        <span
          className={`exam-icon ${exam.level === 'PROFESSIONAL' ? '' : 'gold-icon'}`}
        >
          <Icon size={25} />
        </span>
        <span className={`status ${exam.open ? 'open' : ''}`}>
          <i />
          {exam.open ? t.open : t.closed}
        </span>
      </div>
      <h3>{exam.title}</h3>
      <p>{exam.description}</p>
      <dl className="exam-meta">
        <div>
          <CalendarDays />
          <div>
            <dt>Filing window</dt>
            <dd>
              {date(exam.opensAt)} – {date(exam.closesAt)}
            </dd>
          </div>
        </div>
        <div>
          <CalendarDays />
          <div>
            <dt>First examination date</dt>
            <dd>
              {exam.schedules[0]
                ? date(exam.schedules[0].date)
                : 'To be scheduled'}
            </dd>
          </div>
        </div>
      </dl>
      <div className="exam-card-bottom">
        <span>
          <MapPin size={16} /> {places}{' '}
          {places === 1 ? 'testing center' : 'testing centers'}
        </span>
        <span>
          <Users size={16} /> {slots.toLocaleString()} slots
        </span>
        <Button asChild variant="outline">
          <Link to={`/examinations/${exam.id}`}>
            {t.view}
            <ChevronRight size={17} />
          </Link>
        </Button>
      </div>
    </article>
  );
}
export function Footer() {
  return (
    <footer>
      <div className="shell footer-inner">
        <div>
          <strong>ExamDesk</strong>
          <p>
            Independent examination application platform. This is a
            demonstration and has no affiliation with the Philippine Civil
            Service Commission.
          </p>
        </div>
        <div>
          <Link to="/privacy">Privacy notice</Link>
          <Link to="/terms">Examination terms</Link>
          <a href="/#help">Help center</a>
          <Link to="/staff">Staff portal</Link>
        </div>
        <span>
          <Accessibility size={18} /> Designed for accessible use
        </span>
      </div>
    </footer>
  );
}
export function Landing({ lang }: { lang: Lang }) {
  const t = langCopy[lang],
    exams = useResource<Exam[]>('/public/exams', 15000),
    news = useResource<
      { id: string; title: string; body: string; publishedAt: string }[]
    >('/public/announcements');
  return (
    <main id="main">
      <div className="hero">
        <div className="shell hero-inner">
          <div className="hero-copy">
            <div className="eyebrow">
              <span /> CIVIL SERVICE EXAMINATION PORTAL
            </div>
            <h1>
              {t.hero.split('\n')[0]}
              <br />
              <em>{t.hero.split('\n')[1]}</em>
            </h1>
            <p>{t.desc}</p>
            <div className="hero-actions">
              <Button asChild variant="gold">
                <a href="#examinations">
                  {t.browse}
                  <ChevronRight size={17} />
                </a>
              </Button>
              <Button asChild variant="light">
                <Link to="/dashboard">
                  <Ticket size={17} />
                  {t.status}
                </Link>
              </Button>
            </div>
          </div>
          <HeroArt />
        </div>
      </div>
      <div className="shell public-body">
        {news.data?.length ? (
          <a className="announcement" href="#announcements">
            <span className="announce-icon">
              <FileText size={18} />
            </span>
            <strong>Announcement</strong>
            <span className="announce-title">{news.data[0].title}</span>
            <ArrowUpRight size={17} />
          </a>
        ) : null}
        <section className="section" id="examinations">
          <div className="section-heading">
            <div>
              <div className="eyebrow dark">
                <span /> EXAMINATION SCHEDULES
              </div>
              <h2>{t.available}</h2>
              <p>{t.sub}</p>
            </div>
            <a className="text-link" href="#requirements">
              <CircleHelp size={18} /> Check requirements
            </a>
          </div>
          {exams.error ? (
            <Notice error>{exams.error}</Notice>
          ) : !exams.data ? (
            <div className="exam-grid">
              <Skeleton />
              <Skeleton />
            </div>
          ) : exams.data.length ? (
            <div className="exam-grid">
              {exams.data.map((exam) => (
                <ExamCard key={exam.id} exam={exam} lang={lang} />
              ))}
            </div>
          ) : (
            <Notice>
              There are no published examinations. Check the announcements for
              updates.
            </Notice>
          )}
        </section>
        <section className="section guide" id="guide">
          <div className="section-heading">
            <div>
              <div className="eyebrow dark">
                <span /> APPLICATION GUIDE
              </div>
              <h2>{t.guide}</h2>
            </div>
          </div>
          <div className="guide-grid">
            {[
              [
                Users,
                'Create your account',
                'Use an email you can access for application updates.',
              ],
              [
                ClipboardCheck,
                'Complete your application',
                'Choose a schedule, fill in your information, and upload the required documents.',
              ],
              [
                FileCheck2,
                'Track your application',
                'Check for corrections, payment instructions, and your examination permit.',
              ],
            ].map(([Icon, title, body]) => {
              const Symbol = Icon as typeof Users;
              return (
                <article key={String(title)}>
                  <Symbol size={25} />
                  <h3>{String(title)}</h3>
                  <p>{String(body)}</p>
                </article>
              );
            })}
          </div>
        </section>
        <section id="requirements" className="section split-section">
          <div>
            <div className="eyebrow dark">
              <span /> BEFORE YOU APPLY
            </div>
            <h2>{t.requirements}</h2>
            <p>
              Open your examination for the applicable eligibility criteria and
              document checklist. Requirements can differ by examination.
            </p>
          </div>
          <div className="checklist">
            <p>
              <Check /> An email address and current mobile number
            </p>
            <p>
              <Check /> A government-issued identification document, if listed
            </p>
            <p>
              <Check /> A recent photo and signature, if listed
            </p>
          </div>
        </section>
        {news.data?.length ? (
          <section id="announcements" className="section">
            <h2>Announcements</h2>
            {news.data.map((item) => (
              <article className="panel announcement-detail" key={item.id}>
                <small>{date(item.publishedAt)}</small>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </section>
        ) : null}
        <section className="section split-section" id="help">
          <div>
            <div className="eyebrow dark">
              <span /> APPLICANT SUPPORT
            </div>
            <h2>{t.help}</h2>
            <p>
              Find answers about filing, reservations, and application updates.
            </p>
            <Button asChild variant="outline">
              <Link to="/dashboard?tab=support">
                <Headphones size={17} /> Contact support
              </Link>
            </Button>
          </div>
          <div className="faqs">
            <details>
              <summary>How do I check my application?</summary>
              <p>
                Sign in and open your application to see its status, payment,
                and examination schedule.
              </p>
            </details>
            <details>
              <summary>Can I replace a document?</summary>
              <p>
                Upload a replacement while the application is a draft or when a
                reviewer requests corrections.
              </p>
            </details>
            <details>
              <summary>When is my examination slot confirmed?</summary>
              <p>
                A submitted application holds a slot temporarily. Approval
                confirms the slot after any required payment and verification.
              </p>
            </details>
          </div>
        </section>
      </div>
    </main>
  );
}
export function ExamDetail({ id, user }: { id: string; user: User | null }) {
  const { data, error } = useResource<Exam[]>('/public/exams', 12000),
    exam = data?.find((v) => v.id === id);
  return (
    <main id="main" className="shell page">
      <Link className="text-link" to="/#examinations">
        All examinations
      </Link>
      {error ? (
        <Notice error>{error}</Notice>
      ) : !data ? (
        <Skeleton />
      ) : !exam ? (
        <Notice>This examination is unavailable.</Notice>
      ) : (
        <>
          <h1>{exam.title}</h1>
          <p className="lede">{exam.description}</p>
          <div className="panel">
            <h2>Testing centers and schedules</h2>
            <p>
              Application period {date(exam.opensAt)} – {date(exam.closesAt)}
            </p>
            <div className="schedule-list">
              {exam.schedules.map((s) => {
                const slots = s.inventory
                  ? s.inventory.capacity - s.inventory.allocated
                  : 0;
                return (
                  <div className="schedule-row" key={s.id}>
                    <div>
                      <strong>{s.center.name}</strong>
                      <p>
                        {s.center.region.name} · {date(s.date, true)} PHT
                      </p>
                    </div>
                    <span>{slots} slots</span>
                    {exam.open && slots > 0 ? (
                      <Button asChild>
                        <Link
                          to={
                            user
                              ? `/apply?schedule=${s.id}`
                              : `/account/login?next=${encodeURIComponent('/apply?schedule=' + s.id)}`
                          }
                        >
                          Start application
                        </Link>
                      </Button>
                    ) : (
                      <span className="status">
                        {slots ? 'Filing closed' : 'Full'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="panel">
            <h2>Eligibility and documents</h2>
            {exam.policy.minimumAge !== undefined ? (
              <p>Minimum age on examination day is {exam.policy.minimumAge}.</p>
            ) : null}
            {exam.policy.citizenships?.length ? (
              <p>
                Eligible citizenships {exam.policy.citizenships.join(', ')}.
              </p>
            ) : null}
            <ul>
              {exam.requirements.map((req) => (
                <li key={req.id}>
                  {req.label} · {req.required ? 'Required' : 'Optional'}
                </li>
              ))}
            </ul>
            <p>{exam.instructions}</p>
          </div>
        </>
      )}
    </main>
  );
}
