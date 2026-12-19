import type { ReactNode } from 'react';
import { LockKeyhole, Sparkles } from 'lucide-react';
import { ThemeCycleButton } from './ThemeToggle';

export function BuddyBrand({ label = '小小世界' }: { label?: string }) {
  return (
    <div className="buddy-logo">
      <img src="/icons/pwa-192x192.png" alt="" />
      {label}
    </div>
  );
}

export function BuddyWelcome({ children, loading = true }: { children: ReactNode; loading?: boolean }) {
  return (
    <main role="status" className="buddy-welcome">
      <svg viewBox="0 0 250 155" aria-hidden="true">
        <use href="#buddy-planet" />
      </svg>
      <strong>小小世界</strong>
      <p>{children}</p>
      {loading && <span className="welcome-dots" aria-hidden="true" />}
    </main>
  );
}

export function EntryPage({
  title,
  children,
  footer,
  secure = false,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  secure?: boolean;
}) {
  return (
    <div className="buddy-hub buddy-surface buddy-entry">
      <header className="buddy-bar">
        <BuddyBrand />
        <ThemeCycleButton />
      </header>
      <main className="entry-main">
        <section className={'entry-panel buddy-panel' + (secure ? ' entry-secure' : '')}>
          <div aria-hidden="true" className="entry-sky">
            {secure ? (
              <span>
                <LockKeyhole size={30} />
              </span>
            ) : (
              <img src="/icons/pwa-192x192.png" alt="" />
            )}
          </div>
          <div className="entry-body">
            <h1>
              {title}
              <Sparkles aria-hidden="true" />
            </h1>
            {children}
          </div>
        </section>
        {footer}
      </main>
    </div>
  );
}
