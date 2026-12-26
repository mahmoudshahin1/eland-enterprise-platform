import React, { Component, ErrorInfo, ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an unhandled error:', error, errorInfo);
  }

  public handleReset = () => {
    this.setState({ hasError: false, error: null });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  public render() {
    if (this.state.hasError) {
      return (
        <Card
          role="alert"
          className="my-4 max-w-3xl"
          title={this.props.fallbackTitle || 'Something went wrong on this page'}
          footer={
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => window.location.reload()}>Reload page</Button>
              <Button variant="secondary" onClick={this.handleReset}>
                Try again
              </Button>
            </div>
          }
        >
          <p className="break-words text-[14px] text-error-600">
            {this.state.error?.message || 'An unexpected error occurred on this page.'}
          </p>
        </Card>
      );
    }

    return this.props.children;
  }
}
