import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Slot } from '@radix-ui/react-slot';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { cva } from 'class-variance-authority';

const variants = cva('button', {
  variants: {
    variant: {
      primary: 'button-primary',
      gold: 'button-gold',
      outline: 'button-outline',
      light: 'button-light',
      ghost: 'button-ghost',
    },
  },
  defaultVariants: { variant: 'primary' },
});
export function Button({
  asChild,
  variant,
  className,
  ...props
}: ComponentProps<'button'> & {
  asChild?: boolean;
  variant?: 'primary' | 'gold' | 'outline' | 'light' | 'ghost';
}) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      className={twMerge(clsx(variants({ variant }), className))}
      {...props}
    />
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Notice({
  error,
  children,
}: {
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={`notice ${error ? 'error' : ''}`}
    >
      {children}
    </div>
  );
}
export function Skeleton() {
  return <div aria-label="Loading" className="skeleton" />;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
let refresh: Promise<Response> | null = null;
export async function api<T = any>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  const res = await fetch('/api' + path, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  if (
    res.status === 401 &&
    retry &&
    (!path.startsWith('/auth/') || path === '/auth/me')
  ) {
    refresh ??= fetch('/api/auth/refresh', { method: 'POST' }).finally(() => {
      refresh = null;
    });
    if ((await refresh).ok) return api(path, options, false);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok)
    throw new ApiError(
      res.status,
      Array.isArray(json?.message)
        ? json.message.join(', ')
        : json?.message || 'The service returned an error. Try again.',
    );
  return json;
}
export const post = (path: string, data?: unknown, headers?: HeadersInit) =>
  api(path, {
    method: 'POST',
    body: data === undefined ? undefined : JSON.stringify(data),
    headers,
  });
export const patch = (path: string, data: unknown) =>
  api(path, { method: 'PATCH', body: JSON.stringify(data) });
export const pretty = (value: string) =>
  value
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (v) => v.toUpperCase());
export const date = (value: string, withTime = false) =>
  new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(new Date(value));
export const money = (value: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(
    value / 100,
  );
export function useResource<T = any>(path: string | null, interval?: number) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(''),
    [version, bump] = useState(0);
  useEffect(() => {
    let mounted = true;
    setError('');
    setData(null);
    if (!path) return;
    const load = () =>
      api<T>(path)
        .then((v) => {
          if (mounted) {
            setData(v);
            setError('');
          }
        })
        .catch((e) => {
          if (mounted) setError(e.message);
        });
    void load();
    const timer = interval ? setInterval(load, interval) : undefined;
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [path, version, interval]);
  return {
    data,
    error,
    reload: () => {
      setError('');
      bump((v) => v + 1);
    },
  };
}
