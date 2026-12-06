import type { ButtonHTMLAttributes } from 'react';
import { useFadePresence } from './useFadePresence';
import './loading.css';

export function LoadingIndicator({ active, label = '正在加载' }: { active: boolean; label?: string }) {
  const presence = useFadePresence<HTMLSpanElement>(active);
  return <LoadingVisual presence={presence} label={label}/>;
}

export function LoadingVisual({ presence, label }: {
  presence: ReturnType<typeof useFadePresence<HTMLSpanElement>>; label:string;
}) {
  const { ref, mounted, shown, inert } = presence;
  if (!mounted) return null;
  return <span ref={ref} className="loading-indicator" data-shown={shown} role="status" aria-hidden={inert}>
    <span className="loading-ring" aria-hidden="true"/>
    <span className="loading-sr-label">{label}</span>
  </span>;
}

export function LoadingButton({ loading, disabled, children, className = '', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { loading: boolean }) {
  return <button {...props} className={`loading-button ${className}`} disabled={disabled || loading} aria-busy={loading}>
    <span className="loading-button-label">{children}</span>
    <LoadingIndicator active={loading}/>
  </button>;
}
