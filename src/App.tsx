import React, { useState } from 'react';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { TokenActionPage } from './pages/TokenActionPage';
import { AccountSettings } from './pages/AccountSettings';
import { AdminDashboard } from './pages/admin/AdminDashboard';
import { FacultyDashboard } from './pages/faculty/FacultyDashboard';
import { StudentDashboard } from './pages/student/StudentDashboard';

function readUrlTokenAction(): { mode: 'activate' | 'reset-password'; token: string } | null {
  const params = new URLSearchParams(window.location.search);
  const action = params.get('action');
  const token = params.get('token') || '';
  if ((action === 'activate' || action === 'reset-password') && token.trim()) {
    return { mode: action, token: token.trim() };
  }
  return null;
}

function RoleRouter() {
  const { user } = useAuth();
  const [authView, setAuthView] = useState<'login' | 'register' | 'forgot'>('login');
  const [tokenAction, setTokenAction] = useState<{ mode: 'activate' | 'reset-password'; token: string } | null>(() =>
    readUrlTokenAction()
  );

  const clearTokenAction = (nextView: 'login' | 'register' | 'forgot' = 'login') => {
    setTokenAction(null);
    setAuthView(nextView);
    if (window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  };

  if (tokenAction) {
    return (
      <TokenActionPage
        mode={tokenAction.mode}
        token={tokenAction.token}
        onDone={() => clearTokenAction('login')}
        onForgotPassword={() => clearTokenAction('forgot')}
      />
    );
  }

  if (!user) {
    if (authView === 'register') {
      return <RegisterPage onBackToLogin={() => setAuthView('login')} />;
    }
    if (authView === 'forgot') {
      return <ForgotPasswordPage onBackToLogin={() => setAuthView('login')} />;
    }
    return (
      <LoginPage
        onCreateAccount={() => setAuthView('register')}
        onForgotPassword={() => setAuthView('forgot')}
      />
    );
  }

  if (user.must_change_password) {
    return <AccountSettings forcedChangeMode />;
  }

  if (user.role === 'admin') {
    return <AdminDashboard />;
  }

  if (user.role === 'faculty') {
    return <FacultyDashboard />;
  }

  return <StudentDashboard />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RoleRouter />
      </AuthProvider>
    </ToastProvider>
  );
}
