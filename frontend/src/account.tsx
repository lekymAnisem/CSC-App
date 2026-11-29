import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { Button, Field, Notice, post, useResource } from './ui';

type Turnstile = {
  render: (
    node: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
    },
  ) => string;
  remove: (id: string) => void;
};
function BotChallenge({ onToken }: { onToken: (token: string) => void }) {
  const div = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
    if (!sitekey) return;
    let active = true,
      id = '';
    const browser = window as Window & { turnstile?: Turnstile };
    const render = () => {
      if (active && div.current && browser.turnstile)
        id = browser.turnstile.render(div.current, {
          sitekey,
          callback: onToken,
          'expired-callback': () => onToken(''),
        });
    };
    if (browser.turnstile) render();
    else {
      const script = document.createElement('script');
      script.src =
        'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = render;
      document.head.append(script);
    }
    return () => {
      active = false;
      if (id) browser.turnstile?.remove(id);
    };
  }, [onToken]);
  return <div ref={div} />;
}
const labels: Record<string, string> = {
  login: 'Sign in',
  register: 'Create your account',
  verify: 'Verify your email',
  forgot: 'Reset your password',
  reset: 'Set a new password',
  resend: 'Resend verification',
};
export function Account({ onAuth }: { onAuth: () => void }) {
  const mode = useParams().mode || 'login',
    location = useLocation(),
    navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [bot, setBot] = useState('');
  const [challenge, setChallenge] = useState(0);
  const initial = useRef(location.hash.slice(1));
  useEffect(() => {
    setError('');
    setNotice('');
    initial.current = location.hash.slice(1);
  }, [mode, location.hash]);
  const register = mode === 'register',
    login = mode === 'login',
    reset = mode === 'reset';
  const policy = useResource<{ requireEmailVerification: boolean }>(
    login ? '/auth/registration-policy' : null,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (register) {
        values.consent = String(values.consent === 'on');
        const { consent, ...fields } = values;
        const result = await post('/auth/register', {
          ...fields,
          consent: consent === 'true',
          bot: bot || undefined,
        });
        setNotice(result.message);
      } else if (login) {
        const result = await post('/auth/login', values);
        onAuth();
        const next = new URLSearchParams(location.search).get('next');
        const safe =
          next && /^\/(dashboard|apply|applications|staff)([/?]|$)/.test(next);
        navigate(
          safe ? next : result.role === 'APPLICANT' ? '/dashboard' : '/staff',
          { replace: true },
        );
      } else {
        if (reset && values.password !== values.confirmPassword)
          throw new Error('Passwords must match');
        const result = await post('/auth/' + mode, {
          ...values,
          token: initial.current,
        });
        setNotice(result.message);
      }
    } catch (e) {
      setError((e as Error).message);
      if (register) {
        setBot('');
        setChallenge((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main" className="shell page auth-page">
      <div className="panel auth-card">
        <span className="exam-icon">
          <LockKeyhole size={24} />
        </span>
        <h1>{labels[mode] ?? 'Account page unavailable'}</h1>
        {login ? (
          <p>
            Use your email and password to access your applications or staff
            tools.
          </p>
        ) : register ? (
          <p>Enter your legal name as it appears on your identification.</p>
        ) : null}
        {error ? <Notice error>{error}</Notice> : null}
        {notice ? <Notice>{notice}</Notice> : null}
        {labels[mode] && !notice ? (
          <form onSubmit={submit} key={mode} className="form-stack">
            {register ? (
              <div className="form-grid">
                <Field label="First name">
                  <input name="firstName" autoComplete="given-name" required />
                </Field>
                <Field label="Middle name (optional)">
                  <input name="middleName" autoComplete="additional-name" />
                </Field>
                <Field label="Last name">
                  <input name="lastName" autoComplete="family-name" required />
                </Field>
                <Field label="Suffix (optional)">
                  <input name="suffix" maxLength={20} />
                </Field>
                <Field label="Date of birth">
                  <input
                    name="birthDate"
                    type="date"
                    autoComplete="bday"
                    required
                  />
                </Field>
                <Field label="Mobile number">
                  <input name="mobile" autoComplete="tel" type="tel" required />
                </Field>
              </div>
            ) : null}
            {!['verify', 'reset'].includes(mode) ? (
              <Field label="Email address">
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </Field>
            ) : null}
            {login || register || reset ? (
              <Field label={reset ? 'New password' : 'Password'}>
                <input
                  name="password"
                  type="password"
                  autoComplete={login ? 'current-password' : 'new-password'}
                  minLength={login ? 1 : 12}
                  maxLength={128}
                  required
                />
              </Field>
            ) : null}
            {register || reset ? (
              <Field label="Confirm password">
                <input
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </Field>
            ) : null}
            {login ? (
              <Field label="Authenticator code (if enabled)">
                <input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                />
              </Field>
            ) : null}
            {register ? (
              <>
                <label className="checkbox">
                  <input name="consent" type="checkbox" required />
                  <span>
                    I have read and accept the{' '}
                    <Link to="/privacy">privacy notice</Link>.
                  </span>
                </label>
                <BotChallenge key={challenge} onToken={setBot} />
              </>
            ) : null}
            {mode === 'verify' ? (
              <p>
                Confirm that you want to verify the email address linked to this
                account.
              </p>
            ) : null}
            <Button disabled={busy} type="submit">
              {busy ? 'Working…' : labels[mode]}
            </Button>
          </form>
        ) : null}
        <div className="account-links">
          {login ? (
            <>
              <Link to="/account/forgot">Forgot password?</Link>
              {policy.data?.requireEmailVerification ? (
                <Link to="/account/resend">Resend verification</Link>
              ) : null}
              <Link to="/account/register">Create an account</Link>
            </>
          ) : (
            <Link to="/account/login">
              {register && notice ? 'Sign in' : 'Back to sign in'}
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
