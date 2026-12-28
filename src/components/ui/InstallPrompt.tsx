import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AppButton, TextLink } from '@/components/app/ui'
import { usePWA } from '@/hooks/use-pwa'
import { logger } from '@/utils/logger'
import { t } from '@/lib/language'

const SEEN = 'alprax:install_hint_closed'
const MONTH = 30 * 24 * 60 * 60 * 1000

/** iPads say they are Macs, but no Mac has a touch screen. */
const isApplePhoneOrTablet = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const closedLately = () => {
  try { return Date.now() - Number(localStorage.getItem(SEEN)) < MONTH } catch { return true }
}

/** Offers to put Alprax on the home screen: on Home only, and not again for a month once closed. */
export function InstallPrompt() {
  const { pathname } = useLocation()
  const { isInstallable, isInstalled, installApp } = usePWA()
  const [closed, setClosed] = useState(closedLately)
  const [isInstalling, setIsInstalling] = useState(false)
  const [ready, setReady] = useState(false)
  // Apple has no install button for web apps, so people get the steps instead.
  const [byHand] = useState(isApplePhoneOrTablet)
  const wanted = pathname === '/dashboard' && !closed && !isInstalled && (isInstallable || byHand)

  // Let people see Home first.
  useEffect(() => {
    if (!wanted) { setReady(false); return }
    const timer = setTimeout(() => setReady(true), 4000)
    return () => clearTimeout(timer)
  }, [wanted])

  if (!wanted || !ready) return null

  const close = () => {
    setClosed(true)
    try { localStorage.setItem(SEEN, String(Date.now())) } catch { /* Closed for this visit only. */ }
  }
  const handleInstall = async () => {
    setIsInstalling(true)
    // The browser's own question can be asked only once, so close this one whatever the answer.
    const installed = await installApp()
    logger.userAction(installed ? 'app_installed' : 'app_install_dismissed', 'InstallPrompt')
    setIsInstalling(false)
    close()
  }

  return (
    <section aria-label={t('Install Alprax')} className="ax-notice">
      <b>{t('Put Alprax on your home screen')}</b>
      <p>{byHand ? t('Tap Share in your browser, then “Add to Home Screen”.') : t('It opens like your other apps, on the whole screen.')}</p>
      <div>
        {byHand
          ? <AppButton tone="secondary" onClick={close}>{t('Got it')}</AppButton>
          : <>
            <AppButton onClick={handleInstall} disabled={isInstalling}>{isInstalling ? t('Adding…') : t('Add')}</AppButton>
            <TextLink onClick={close}>{t('Not now')}</TextLink>
          </>}
      </div>
    </section>
  )
}
