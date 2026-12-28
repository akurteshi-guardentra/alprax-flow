import { useEffect, type ReactNode } from 'react'

const VIEWPORT = 'width=device-width, initial-scale=1.0, viewport-fit=cover'

/**
 * Keeps older pages clear of the notch and the home bar (mobile.css).
 * Never cancel touches here: screens scroll inside themselves, so window.scrollY says nothing about them.
 * Pull-to-refresh is switched off with overscroll-behavior in base.css, and people may always zoom.
 */
export function MobileOptimizations({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (document.querySelector('meta[name="viewport"]')) return
    const meta = document.createElement('meta')
    meta.name = 'viewport'
    meta.content = VIEWPORT
    document.head.appendChild(meta)
  }, [])

  return <div className="mobile-safe-area">{children}</div>
}
