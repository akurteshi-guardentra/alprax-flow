interface HealthCheck {
  name: string
  status: 'healthy' | 'warning' | 'error'
  message: string
  timestamp: number
  details?: unknown
}

interface DeploymentHealth {
  overall: 'healthy' | 'warning' | 'error'
  checks: HealthCheck[]
  timestamp: number
  environment: string
  version: string
}

class DeploymentHealthChecker {

  
  async runHealthChecks(): Promise<DeploymentHealth> {
    const checks: HealthCheck[] = []
    
    // Check critical services
    await this.checkSupabaseConnection(checks)
    await this.checkLocalStorage(checks)
    await this.checkPerformance(checks)
    await this.checkSecurityHeaders(checks)
    await this.checkServiceWorker(checks)
    
    const overall = this.getOverallHealth(checks)
    
    return {
      overall,
      checks,
      timestamp: Date.now(),
      environment: this.getEnvironment(),
      version: this.getVersion()
    }
  }

  private async checkSupabaseConnection(checks: HealthCheck[]): Promise<void> {
    try {
      const response = await fetch('https://vixpxmvsndusngxdmjuv.supabase.co/rest/v1/', {
        headers: {
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZpeHB4bXZzbmR1c25neGRtanV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Mzg2ODI4NjYsImV4cCI6MjA1NDI1ODg2Nn0.P4isRrXOmEkgcSAoI4iQFxKm0eX6Bk0Lk7hBlTyXsyI'
        }
      })
      
      if (response.ok) {
        this.addCheck(checks, 'supabase', 'healthy', 'Supabase connection successful')
      } else {
        this.addCheck(checks, 'supabase', 'error', `Supabase connection failed: ${response.status}`)
      }
    } catch (error) {
      this.addCheck(checks, 'supabase', 'error', `Supabase connection error: ${error}`)
    }
  }

  private async checkLocalStorage(checks: HealthCheck[]): Promise<void> {
    try {
      const testKey = 'health_check_test'
      const testValue = Date.now().toString()
      
      const previous = localStorage.getItem(testKey)
      let retrieved: string | null
      try {
        localStorage.setItem(testKey, testValue)
        retrieved = localStorage.getItem(testKey)
      } finally {
        if (previous === null) localStorage.removeItem(testKey)
        else localStorage.setItem(testKey, previous)
      }
      
      if (retrieved === testValue) {
        this.addCheck(checks, 'localstorage', 'healthy', 'LocalStorage functioning correctly')
      } else {
        this.addCheck(checks, 'localstorage', 'error', 'LocalStorage read/write test failed')
      }
    } catch (error) {
      this.addCheck(checks, 'localstorage', 'error', `LocalStorage error: ${error}`)
    }
  }

  private async checkPerformance(checks: HealthCheck[]): Promise<void> {
    try {
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
      
      if (navigation) {
        const loadTime = navigation.loadEventEnd - navigation.fetchStart
        
        if (!Number.isFinite(navigation.loadEventEnd) || navigation.loadEventEnd <= 0
          || !Number.isFinite(navigation.fetchStart) || navigation.fetchStart < 0
          || !Number.isFinite(loadTime) || loadTime < 0) {
          this.addCheck(checks, 'performance', 'warning', 'Navigation timing not available')
        } else if (loadTime < 3000) {
          this.addCheck(checks, 'performance', 'healthy', `Page load time: ${loadTime.toFixed(0)}ms`)
        } else if (loadTime < 5000) {
          this.addCheck(checks, 'performance', 'warning', `Page load time slow: ${loadTime.toFixed(0)}ms`)
        } else {
          this.addCheck(checks, 'performance', 'error', `Page load time too slow: ${loadTime.toFixed(0)}ms`)
        }
      } else {
        this.addCheck(checks, 'performance', 'warning', 'Navigation timing not available')
      }
    } catch (error) {
      this.addCheck(checks, 'performance', 'error', `Performance check error: ${error}`)
    }
  }

  private async checkSecurityHeaders(checks: HealthCheck[]): Promise<void> {
    try {
      const isHTTPS = location.protocol === 'https:'
      const hasSecureContext = window.isSecureContext
      
      if (isHTTPS && hasSecureContext) {
        this.addCheck(checks, 'security', 'healthy', 'Running in secure context with HTTPS')
      } else if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        this.addCheck(checks, 'security', 'warning', 'Development environment - security checks skipped')
      } else {
        this.addCheck(checks, 'security', 'error', 'Not running in secure context - HTTPS required')
      }
    } catch (error) {
      this.addCheck(checks, 'security', 'error', `Security check error: ${error}`)
    }
  }

  private async checkServiceWorker(checks: HealthCheck[]): Promise<void> {
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration()
        
        if (registration) {
          this.addCheck(checks, 'serviceworker', 'healthy', 'Service Worker registered')
        } else {
          this.addCheck(checks, 'serviceworker', 'warning', 'Service Worker not registered')
        }
      } else {
        this.addCheck(checks, 'serviceworker', 'warning', 'Service Worker not supported')
      }
    } catch (error) {
      this.addCheck(checks, 'serviceworker', 'error', `Service Worker check error: ${error}`)
    }
  }

  private addCheck(checks: HealthCheck[], name: string, status: HealthCheck['status'], message: string, details?: unknown): void {
    checks.push({
      name,
      status,
      message,
      timestamp: Date.now(),
      details
    })
  }

  private getOverallHealth(checks: HealthCheck[]): 'healthy' | 'warning' | 'error' {
    const hasError = checks.some(check => check.status === 'error')
    const hasWarning = checks.some(check => check.status === 'warning')
    
    if (hasError) return 'error'
    if (hasWarning) return 'warning'
    return 'healthy'
  }

  private getEnvironment(): string {
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      return 'development'
    }
    if (location.hostname.includes('staging') || location.hostname.includes('test')) {
      return 'staging'
    }
    return 'production'
  }

  private getVersion(): string {
    return document.querySelector('meta[name="version"]')?.getAttribute('content') || '1.0.0'
  }

  startContinuousMonitoring(intervalMs: number = 5 * 60 * 1000): () => void {
    let active = true
    let running = false
    const interval = setInterval(async () => {
      if (!active || running) return
      running = true
      try {
        const health = await this.runHealthChecks()
        if (!active) return
        
        if (health.overall === 'error') {
          console.error('Health check failed:', health)
        } else if (health.overall === 'warning') {
          console.warn('Health check warnings:', health)
        }
        
        sessionStorage.setItem('app_health_status', JSON.stringify(health))
      } catch {
        if (active) console.error('Health monitoring error')
      } finally {
        running = false
      }
    }, intervalMs)

    return () => {
      active = false
      clearInterval(interval)
    }
  }
}

export const deploymentHealthChecker = new DeploymentHealthChecker()
export type { DeploymentHealth, HealthCheck }