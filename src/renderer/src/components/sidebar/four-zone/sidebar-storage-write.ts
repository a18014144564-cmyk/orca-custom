export function createSidebarStorageWriter(key: string, read: () => unknown, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  function flush(): void {
    clearTimeout(timer)
    timer = undefined
    window.removeEventListener('pagehide', flush)
    try {
      window.localStorage.setItem(key, JSON.stringify(read()))
    } catch {
      // Keep the in-memory state when storage is unavailable.
    }
  }
  return (immediate = false): void => {
    if (typeof window === 'undefined') {
      return
    }
    if (immediate) {
      flush()
    } else if (timer === undefined) {
      timer = setTimeout(flush, delay)
      window.addEventListener('pagehide', flush)
    }
  }
}
