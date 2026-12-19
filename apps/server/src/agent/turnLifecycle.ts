// Release the serialized socket queue on cancellation even if the provider
// has not finished closing its stream.
export async function waitForTurn<T>(work: Promise<T>, signal?: AbortSignal): Promise<T | undefined> {
  if (!signal) return work;
  let release!: () => void;
  const cancelled = new Promise<undefined>((resolve) => {
    release = () => resolve(undefined);
    if (signal.aborted) release();
    else signal.addEventListener('abort', release, { once: true });
  });
  try {
    return await Promise.race([work, cancelled]);
  } finally {
    signal.removeEventListener('abort', release);
  }
}
