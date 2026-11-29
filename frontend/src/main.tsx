import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import './styles.css';
import { Header, Footer, Landing, ExamDetail, type Lang } from './public';
import { Account } from './account';
import { Dashboard, Wizard, ApplicationView } from './applicant';
import { Staff } from './staff';
import { Button, Notice, post, Skeleton, useResource } from './ui';
import type { User } from './types';

function ExamRoute({ user }: { user: User | null }) {
  return <ExamDetail id={useParams().id || ''} user={user} />;
}
function ApplyRoute({ user }: { user: User }) {
  const { id } = useParams();
  return <Wizard key={id || 'new'} id={id} user={user} />;
}
function TrackRoute() {
  return <ApplicationView id={useParams().id || ''} />;
}
function Legal({ privacy }: { privacy: boolean }) {
  return (
    <main id="main" className="shell page">
      <article className="panel legal">
        <h1>{privacy ? 'Privacy notice' : 'Examination terms'}</h1>
        {privacy ? (
          <>
            <p>
              ExamDesk is an independent demonstration of an examination
              application platform. Use synthetic information and documents when
              trying it.
            </p>
            <h2>Information and purposes</h2>
            <p>
              The platform uses account identifiers, contact and identity
              information, application answers, documents, payment references,
              and attendance to administer the demonstration. Access is
              restricted to authorized accounts and actions are audited.
            </p>
            <h2>Access and requests</h2>
            <p>
              Use a support ticket to request a correction, access to your
              information, or deletion. Account activity, submissions, and
              document access can be recorded for operational and security
              purposes.
            </p>
          </>
        ) : (
          <>
            <p>
              The examination events and requirements in the demonstration are
              configured by its administrators. Demonstration applications and
              permits cannot be used to sit a government examination.
            </p>
            <p>
              Submit accurate answers and use only synthetic supporting
              materials in this demonstration. Review your filing status for
              payment instructions, corrections, and scheduling details.
            </p>
          </>
        )}
        <Button asChild variant="outline">
          <Link to="/#help">Help center</Link>
        </Button>
      </article>
    </main>
  );
}
function Application() {
  const location = useLocation(),
    navigate = useNavigate(),
    auth = useResource<User>('/auth/me');
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem('examdesk-language') === 'fil' ? 'fil' : 'en',
  );
  const [logoutError, setLogoutError] = useState('');
  const user = auth.data;
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (location.hash && location.pathname === '/') {
      const timer = setTimeout(
        () => document.getElementById(location.hash.slice(1))?.scrollIntoView(),
        100,
      );
      return () => clearTimeout(timer);
    }
    window.scrollTo(0, 0);
  }, [location.pathname, location.hash]);
  async function logout() {
    try {
      await post('/auth/logout');
      auth.reload();
      setLogoutError('');
      navigate('/', { replace: true });
    } catch {
      setLogoutError('Unable to sign out. Try again.');
    }
  }
  function authPage(
    who: 'staff' | 'applicant',
    render: (user: User) => React.ReactNode,
  ) {
    if (!user && !auth.error)
      return (
        <main id="main" className="shell page">
          <Skeleton />
        </main>
      );
    if (!user)
      return (
        <Navigate
          to={
            '/account/login?next=' +
            encodeURIComponent(location.pathname + location.search)
          }
          replace
        />
      );
    if ((who === 'applicant') !== (user.roleId === 'APPLICANT'))
      return (
        <main id="main" className="shell page">
          <Notice error>
            This page is unavailable for your account.{' '}
            <Link to={user.roleId === 'APPLICANT' ? '/dashboard' : '/staff'}>
              Open your dashboard
            </Link>
          </Notice>
        </main>
      );
    return render(user);
  }
  return (
    <>
      <Header
        user={user}
        lang={lang}
        onLang={() =>
          setLang((v) => {
            const next = v === 'en' ? 'fil' : 'en';
            localStorage.setItem('examdesk-language', next);
            return next;
          })
        }
      />
      {logoutError ? <Notice error>{logoutError}</Notice> : null}
      <Routes>
        <Route path="/" element={<Landing lang={lang} />} />
        <Route path="/examinations/:id" element={<ExamRoute user={user} />} />
        <Route
          path="/account/:mode"
          element={<Account onAuth={auth.reload} />}
        />
        <Route
          path="/dashboard"
          element={authPage('applicant', (u) => (
            <Dashboard user={u} onAuth={auth.reload} logout={logout} />
          ))}
        />
        <Route
          path="/apply"
          element={authPage('applicant', (u) => (
            <ApplyRoute user={u} />
          ))}
        />
        <Route
          path="/apply/:id"
          element={authPage('applicant', (u) => (
            <ApplyRoute user={u} />
          ))}
        />
        <Route
          path="/applications/:id"
          element={authPage('applicant', () => (
            <TrackRoute />
          ))}
        />
        <Route
          path="/staff"
          element={authPage('staff', (u) => (
            <Staff user={u} logout={logout} />
          ))}
        />
        <Route
          path="/staff/attendance"
          element={authPage('staff', (u) => (
            <Staff user={u} logout={logout} scan />
          ))}
        />
        <Route path="/privacy" element={<Legal privacy />} />
        <Route path="/terms" element={<Legal privacy={false} />} />
        <Route
          path="*"
          element={
            <main id="main" className="shell page">
              <Notice error>
                Page unavailable. <Link to="/">Return to ExamDesk</Link>
              </Notice>
            </main>
          }
        />
      </Routes>
      <Footer />
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Application />
    </BrowserRouter>
  </React.StrictMode>,
);
