export const MAX_ITERATOR_CLOSE_MS = 1_000

export async function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  const settled = promise.then(
    () => undefined,
    () => undefined,
  )

  try {
    await Promise.race([settled, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function describeModelError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error'
  const message = error instanceof Error ? error.message : String(error)
  const text = `${name}: ${message}`.replace(/\s+/g, ' ').trim()
  return text.length > 200 ? `${text.slice(0, 197)}...` : text
}
