
import React, { Component, ErrorInfo, ReactNode } from 'react';
import { absoluteAppUrl } from '@/lib/app-base';
import { AppButton } from '@/components/app/ui';
import { errorTracker } from '@/utils/error-tracking';
import { t } from '@/lib/language';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface State {
  hasError: boolean;
  error?: Error;
  errorInfo?: ErrorInfo;
  errorId: string;
}

class GlobalErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorId: ''
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    const errorId = `error_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    return { 
      hasError: true, 
      error,
      errorId 
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('GlobalErrorBoundary caught an error:', error, errorInfo);
    
    // Track error with enhanced context
    const errorId = errorTracker.captureError(
      error,
      {
        component: 'GlobalErrorBoundary',
        action: 'component_error',
        metadata: {
          componentStack: errorInfo.componentStack,
          errorBoundary: true,
          url: window.location.href,
          userAgent: navigator.userAgent
        }
      },
      'critical'
    );
    
    // Store error details for debugging
    const errorDetails = {
      errorId,
      error: error.message,
      stack: error.stack,
      componentStack: errorInfo.componentStack,
      timestamp: new Date().toISOString(),
      userAgent: navigator.userAgent,
      url: window.location.href,
      userId: this.getCurrentUserId()
    };
    
    // Store in localStorage for debugging
    try {
      localStorage.setItem(`error_${this.state.errorId}`, JSON.stringify(errorDetails));
    } catch (e) {
      console.error('Failed to store error details:', e);
    }
    
    // Call optional error handler
    if (this.props.onError) {
      this.props.onError(error, errorInfo);
    }
    
    this.setState({ errorInfo });
  }

  private getCurrentUserId(): string | undefined {
    try {
      const authData = localStorage.getItem('supabase.auth.token');
      if (authData) {
        const parsed = JSON.parse(authData);
        return parsed?.user?.id;
      }
    } catch {
      // Ignore errors when getting user ID
    }
    return undefined;
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.href = absoluteAppUrl('/dashboard');
  };

  public render() {
    if (this.state.hasError) {
      // Use custom fallback if provided
      if (this.props.fallback) {
        return this.props.fallback;
      }

      // Without the drawn scenery, which could be the part that broke.
      return (
        <main className="flex min-h-dvh items-center justify-center bg-app-card p-6 text-app-ink">
          <div role="alert" className="w-full max-w-md">
            <h1 className="text-2xl font-extrabold">{t('Something went wrong')}</h1>
            <p className="mt-2">{t('This page stopped working. If you were sending money, look at your history before you send it again.')}</p>
            <p className="mt-2 text-sm text-app-muted">{t('Error ID: {id}', { id: this.state.errorId })}</p>
            <div className="mt-6 grid gap-3">
              <AppButton onClick={this.handleReload}>{t('Reload Page')}</AppButton>
              <AppButton tone="secondary" onClick={this.handleGoHome}>{t('Go to Home')}</AppButton>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}

export default GlobalErrorBoundary;
