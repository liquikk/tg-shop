// Маршруты в адресе после # — так ссылки из бота открывают нужный экран мини-приложения.
import { useEffect, useState, type ReactNode } from 'react';

function current(): string {
  const h = window.location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h.split('?')[0] : '/';
}

/** Сколько переходов сделано внутри приложения — чтобы «Назад» не уводил из него. */
let depth = 0;

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) {
    window.location.replace(`#${to}`);
  } else {
    depth++;
    window.location.hash = to;
  }
}

export function back(fallback = '/') {
  if (depth > 0) {
    depth--;
    window.history.back();
  } else {
    navigate(fallback, { replace: true });
  }
}

export function useRoute(): string {
  const [path, setPath] = useState(current);
  useEffect(() => {
    const on = () => {
      setPath(current());
      window.scrollTo(0, 0);
      document.querySelector('.app')?.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return path;
}

/** match('/p/:id', '/p/5') → { id: '5' } */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

interface LinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  replace?: boolean;
  onClick?: () => void;
  'aria-label'?: string;
}

export function Link({ to, children, className, replace, onClick, ...rest }: LinkProps) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onClick?.();
        navigate(to, { replace });
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
