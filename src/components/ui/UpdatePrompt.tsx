import { useState, useRef, useLayoutEffect } from 'react'
import { AppButton, TextLink } from '@/components/app/ui'
import { usePWA } from '@/hooks/use-pwa'
import { logger } from '@/utils/logger'
import { t } from '@/lib/language'

export function UpdatePrompt() {
  const { isUpdateAvailable, updateApp } = usePWA()
  const [isVisible, setIsVisible] = useState(true)
  const [isUpdating, setIsUpdating] = useState(false)
  const [requested, setRequested] = useState(false)
  const [failed, setFailed] = useState(false)
  const mounted = useRef(false)
  const busy = useRef(false)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  if (!isUpdateAvailable || !isVisible) {
    return null
  }

  const handleUpdate = async () => {
    if (busy.current || requested) return
    busy.current = true
    setIsUpdating(true)
    setFailed(false)
    try {
      const dispatched = await updateApp()
      if (!mounted.current) return
      setRequested(dispatched)
      setFailed(!dispatched)
      if (dispatched) {
        try { logger.userAction('app_update_requested', 'UpdatePrompt') } catch { /* Telemetry must not affect the update request. */ }
      }
    } catch {
      if (mounted.current) setFailed(true)
    } finally {
      busy.current = false
      if (mounted.current) setIsUpdating(false)
    }
  }

  const handleDismiss = () => {
    setIsVisible(false)
    logger.userAction('update_prompt_dismissed', 'UpdatePrompt')
  }

  return (
    <section aria-label={t('App update')} className="ax-notice">
      <b>{t('There is a new version of Alprax')}</b>
      <p role="status">
        {requested ? t('Update requested. Reopen the app after the update finishes.') : failed ? t('Unable to request the update. Please try again.') : t('You can get it now or later.')}
      </p>
      <div>
        <AppButton onClick={handleUpdate} disabled={isUpdating || requested}>{requested ? t('Update requested') : isUpdating ? t('Requesting…') : t('Request update')}</AppButton>
        <TextLink onClick={handleDismiss}>{requested ? t('Close') : t('Later')}</TextLink>
      </div>
    </section>
  )
}
