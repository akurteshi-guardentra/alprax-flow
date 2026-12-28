import { registerAppWorker, requestAppWorkerUpdate } from '@/lib/pwa-registration'
import { hostedAppPath } from '@/lib/app-base'
import { useState, useEffect, useRef } from 'react'
import { isNativeApp } from '@/lib/native/platform'
import { logger } from '@/utils/logger'
import type { CapabilityNavigator } from '@/types/browser-capabilities'

interface PWAState {
  isInstallable: boolean
  isInstalled: boolean
  isOnline: boolean
  isUpdateAvailable: boolean
  installPrompt: Event | null
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function usePWA() {
  const activeScope = useRef<object | null>(null)
  const base = import.meta.env.BASE_URL
  const [pwaState, setPWAState] = useState<PWAState>({
    isInstallable: false,
    isInstalled: false,
    isOnline: navigator.onLine,
    isUpdateAvailable: false,
    installPrompt: null
  })

  useEffect(() => {
    const scope = {}
    activeScope.current = scope
    let active = true
    const detach = new Set<() => void>()
    const observedWorkers = new Set<ServiceWorker>()
    const registerServiceWorker = async () => {
      // The phone apps carry their own files, and the store updates them.
      if (isNativeApp() || !('serviceWorker' in navigator)) return
      const container = navigator.serviceWorker
      try {
        const registration = await registerAppWorker(container, base)
        if (!active) return
        logger.info('Service Worker registered successfully')
        const scriptUrl = new URL('sw.js', registration.scope).href
        const ownsWorker = (worker: ServiceWorker | null): worker is ServiceWorker => !!worker && worker.scriptURL === scriptUrl
        const inspectWorkers = () => {
          if (!active) return
          if (ownsWorker(registration.waiting)) setPWAState(prev => ({ ...prev, isUpdateAvailable: true }))
          const worker = registration.installing
          if (!ownsWorker(worker) || observedWorkers.has(worker)) return
          observedWorkers.add(worker)
          const handleStateChange = () => {
            if (!active || !ownsWorker(worker)
                || (registration.installing !== worker && registration.waiting !== worker && registration.active !== worker)) return
            if (worker.state === 'installed' && ownsWorker(container.controller)) {
              setPWAState(prev => ({ ...prev, isUpdateAvailable: true }))
              logger.info('App update available')
            }
          }
          worker.addEventListener('statechange', handleStateChange)
          detach.add(() => worker.removeEventListener('statechange', handleStateChange))
          handleStateChange()
        }
        const handleUpdateFound = () => inspectWorkers()
        const handleMessage = (event: MessageEvent) => {
          const source = [registration.active, registration.waiting, registration.installing]
            .find(worker => ownsWorker(worker) && worker === event.source)
          if (active && source && event.data?.type === 'UPDATE_AVAILABLE') inspectWorkers()
        }
        registration.addEventListener('updatefound', handleUpdateFound)
        detach.add(() => registration.removeEventListener('updatefound', handleUpdateFound))
        container.addEventListener('message', handleMessage)
        detach.add(() => container.removeEventListener('message', handleMessage))
        inspectWorkers()
      } catch {
        if (active) logger.error('Service Worker registration failed')
      }
    }
    // Check if app is already installed
    const isInstalled = isNativeApp() || window.matchMedia('(display-mode: standalone)').matches ||
                        (window.navigator as CapabilityNavigator).standalone === true

    setPWAState(prev => ({ ...prev, isInstalled }))

    // Register service worker
    void registerServiceWorker()

    // Listen for install prompt
    const handleBeforeInstallPrompt = (e: BeforeInstallPromptEvent) => {
      if (!active) return
      e.preventDefault()
      setPWAState(prev => ({
        ...prev,
        isInstallable: true,
        installPrompt: e
      }))
      
      logger.info('App install prompt available')
    }

    // Listen for app installed
    const handleAppInstalled = () => {
      if (!active) return
      setPWAState(prev => ({
        ...prev,
        isInstalled: true,
        isInstallable: false,
        installPrompt: null
      }))
      
      logger.info('App successfully installed')
    }

    // Listen for online/offline status
    const handleOnline = () => {
      if (!active) return
      setPWAState(prev => ({ ...prev, isOnline: true }))
      logger.info('App is now online')
    }

    const handleOffline = () => {
      if (!active) return
      setPWAState(prev => ({ ...prev, isOnline: false }))
      logger.info('App is now offline')
    }

    // Add event listeners
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt as EventListener)
    window.addEventListener('appinstalled', handleAppInstalled)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    // Cleanup
    return () => {
      active = false
      if (activeScope.current === scope) activeScope.current = null
      detach.forEach(remove => remove())
      detach.clear()
      observedWorkers.clear()
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt as EventListener)
      window.removeEventListener('appinstalled', handleAppInstalled)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [base])

  const installApp = async (): Promise<boolean> => {
    const { installPrompt } = pwaState
    
    if (!installPrompt) {
      logger.warn('No install prompt available')
      return false
    }

    try {
      const promptEvent = installPrompt as BeforeInstallPromptEvent
      await promptEvent.prompt()
      
      const { outcome } = await promptEvent.userChoice
      
      if (outcome === 'accepted') {
        logger.info('User accepted app installation')
        return true
      } else {
        logger.info('User dismissed app installation')
        return false
      }
    } catch (error) {
      logger.error('App installation failed', { error: error.message })
      return false
    }
  }

  const updateApp = async (): Promise<boolean> => {
    const scope = activeScope.current
    if (!scope || !('serviceWorker' in navigator)) return false
    try {
      return await requestAppWorkerUpdate(navigator.serviceWorker, base, window.location.origin, () => activeScope.current === scope)
      // Activation is asynchronous. Do not reload or claim that posting applied an update.
    } catch {
      if (activeScope.current === scope) logger.error('Service Worker update request failed')
      return false
    }
  }

  const requestNotificationPermission = async (): Promise<NotificationPermission> => {
    if ('Notification' in window) {
      const permission = await Notification.requestPermission()
      logger.info('Notification permission', { permission })
      return permission
    }
    return 'denied'
  }

  const sendNotification = (title: string, options?: NotificationOptions) => {
    if ('Notification' in window && Notification.permission === 'granted') {
      const notification = new Notification(title, {
        icon: hostedAppPath('/favicon.ico', base),
        badge: hostedAppPath('/favicon.ico', base),
        ...options
      })
      
      logger.info('Notification sent', { title })
      return notification
    }
    
    logger.warn('Notifications not available or not permitted')
    return null
  }

  const addToHomeScreen = () => {
    // For iOS Safari
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    const isSafari = /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)
    
    if (isIOS && isSafari) {
      logger.info('iOS Safari detected - show manual install instructions')
      return {
        platform: 'ios',
        instructions: 'Tap the Share button and then "Add to Home Screen"'
      }
    }
    
    // For other browsers, use the install prompt
    return installApp()
  }

  const getConnectionInfo = () => {
    const optionalNavigator = navigator as CapabilityNavigator
    const connection = optionalNavigator.connection || optionalNavigator.mozConnection || optionalNavigator.webkitConnection
    
    if (connection) {
      return {
        effectiveType: connection.effectiveType,
        downlink: connection.downlink,
        rtt: connection.rtt,
        saveData: connection.saveData
      }
    }
    
    return null
  }

  // Compatibility entry point: private routes must not be prefetched by PWA helpers.
  const preloadCriticalResources = async (): Promise<void> => {}

  return {
    ...pwaState,
    installApp,
    updateApp,
    requestNotificationPermission,
    sendNotification,
    addToHomeScreen,
    getConnectionInfo,
    preloadCriticalResources
  }
}
