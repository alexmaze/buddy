import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useMainContentOverlay } from '@/contexts/MainContentOverlayContext';
import { cn } from '@/lib/utils';

const DialogModalContext = React.createContext<boolean>(true);

function isInsideDebugPanel(target: EventTarget | null): boolean {
  if (target instanceof Element) {
    return Boolean(target.closest('[data-debug-panel="true"]'));
  }
  if (target instanceof Node && target.parentElement) {
    return Boolean(target.parentElement.closest('[data-debug-panel="true"]'));
  }
  return false;
}

export function Dialog({
  modal,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) {
  const { debugPanelEnabled } = useMainContentOverlay();
  const resolvedModal = modal ?? !debugPanelEnabled;

  return (
    <DialogModalContext.Provider value={resolvedModal}>
      <DialogPrimitive.Root modal={resolvedModal} {...props}>
        {children}
      </DialogPrimitive.Root>
    </DialogModalContext.Provider>
  );
}

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  onPointerDownOutside,
  onFocusOutside,
  onInteractOutside,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  const { container } = useMainContentOverlay();
  const isModal = React.useContext(DialogModalContext);
  const isScoped = Boolean(container);

  const overlayClassName = isScoped
    ? 'pointer-events-auto absolute inset-0 bg-slate-900/45 dark:bg-slate-950/70 backdrop-blur-xs'
    : 'fixed inset-0 z-50 bg-slate-900/45 dark:bg-slate-950/70 backdrop-blur-xs';

  return (
    <DialogPrimitive.Portal container={container ?? undefined}>
      {isModal ? (
        <DialogPrimitive.Overlay className={overlayClassName} />
      ) : (
        <div aria-hidden="true" className={overlayClassName} />
      )}
      <DialogPrimitive.Content
        onPointerDownOutside={(event) => {
          if (
            isInsideDebugPanel(event.target) ||
            isInsideDebugPanel(event.detail?.originalEvent?.target ?? null)
          ) {
            event.preventDefault();
            return;
          }
          onPointerDownOutside?.(event);
        }}
        onFocusOutside={(event) => {
          if (
            isInsideDebugPanel(event.target) ||
            isInsideDebugPanel(event.detail?.originalEvent?.target ?? null)
          ) {
            event.preventDefault();
            return;
          }
          onFocusOutside?.(event);
        }}
        onInteractOutside={(event) => {
          if (
            isInsideDebugPanel(event.target) ||
            isInsideDebugPanel(event.detail?.originalEvent?.target ?? null)
          ) {
            event.preventDefault();
            return;
          }
          onInteractOutside?.(event);
        }}
        className={cn(
          isScoped
            ? 'pointer-events-auto absolute left-1/2 top-1/2 w-[92%] max-w-lg max-h-[92%] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/90 bg-white/95 p-6 text-slate-900 shadow-2xl shadow-slate-900/12 backdrop-blur-lg focus:outline-none dark:border-slate-700/80 dark:bg-slate-900/95 dark:text-slate-100 dark:shadow-black/50'
            : 'fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-lg max-h-[92vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/90 bg-white/95 p-6 text-slate-900 shadow-2xl shadow-slate-900/12 backdrop-blur-lg focus:outline-none dark:border-slate-700/80 dark:bg-slate-900/95 dark:text-slate-100 dark:shadow-black/50',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mb-4 flex flex-col gap-1', className)} {...props} />;
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title className={cn('text-lg font-bold text-slate-900 dark:text-slate-100', className)} {...props} />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description className={cn('text-sm text-slate-500 dark:text-slate-400', className)} {...props} />
  );
}
