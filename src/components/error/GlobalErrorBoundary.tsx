
import React, { Component, ErrorInfo, ReactNode } from 'react';
import { Button } from "@/components/ui/button";
import { AlertTriangle, RefreshCw, Home, Bug } from "lucide-react";
import { toast } from "sonner";
import { errorTracker } from '@/utils/error-tracking';
import { ENV } from '@/config/environment';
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
    
    // Show user-friendly toast
    const userMessage = ENV.isDevelopment 
      ? `Error: ${error.message}` 
      : t('Something went wrong. The error has been logged.');
    toast.error(userMessage);
    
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
    window.location.href = '/dashboard';
  };

  private handleReportError = () => {
    const errorDetails = localStorage.getItem(`error_${this.state.errorId}`);
    if (errorDetails) {
      // In a real app, this would send to error reporting service
      console.log('Error details for reporting:', errorDetails);
      toast.success(t('Error details have been logged for review'));
    }
  };

  public render() {
    if (this.state.hasError) {
      // Use custom fallback if provided
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="min-h-screen modern-gradient flex items-center justify-center p-4">
          <div className="text-center space-y-6 max-w-md">
            <div className="w-16 h-16 mx-auto rounded-full bg-red-500/20 flex items-center justify-center">
              <AlertTriangle className="w-8 h-8 text-red-400" />
            </div>
            
            <div className="space-y-2">
              <h1 className="text-2xl font-bold text-white">{t('Something went wrong')}</h1>
              <p className="text-white/70">
                {t("We encountered an unexpected error. Your data is safe, and we're working to fix this.")}
              </p>
              <p className="text-white/50 text-sm">
                {t('Error ID: {id}', { id: this.state.errorId })}
              </p>
            </div>
            
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button
                onClick={this.handleReload}
                className="premium-button"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                {t('Reload Page')}
              </Button>
              <Button
                onClick={this.handleGoHome}
                variant="outline"
                className="border-white/20 text-white hover:bg-white/10"
              >
                <Home className="w-4 h-4 mr-2" />
                {t('Go Home')}
              </Button>
              <Button
                onClick={this.handleReportError}
                variant="ghost"
                className="text-white/60 hover:text-white hover:bg-white/10"
              >
                <Bug className="w-4 h-4 mr-2" />
                {t('Report Issue')}
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default GlobalErrorBoundary;
