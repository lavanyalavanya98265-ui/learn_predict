import React, { useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import { LearnPredictLogo } from './Logo';
import { useAuth } from '../context/AuthContext';
import { NotificationBell } from './NotificationBell';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function DashboardLayout({
  portalName,
  navItems,
  activeSection,
  onSelectSection,
  headerActions,
  children,
}: {
  portalName: string;
  navItems: NavItem[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { user, logout, dataMode } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = navItems.find((item) => item.id === activeSection);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B1426] text-slate-200 select-none">
      {/* Brand Lockup */}
      <div className="px-5 py-5 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <LearnPredictLogo size={34} variant="dark" />
          <div className="min-w-0">
            <div className="text-base font-bold text-white tracking-tight font-display whitespace-nowrap">
              LearnPredict
            </div>
            <div className="text-xs text-sky-300/80 whitespace-nowrap truncate">{portalName}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-lg"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors text-left ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-4 border-t border-slate-800/80 space-y-3">
        <div className="px-2">
          <p className="text-sm font-semibold text-white truncate">{user?.name}</p>
          <p className="text-xs text-slate-400 truncate">{user?.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-200 bg-slate-800/90 hover:bg-slate-700 rounded-lg transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-5 lg:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">{portalName}</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight truncate">
                {currentNav?.label || 'Dashboard'}
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {headerActions}
            <NotificationBell onNavigate={onSelectSection} />
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border whitespace-nowrap ${
                dataMode === 'college'
                  ? 'bg-purple-50 text-purple-800 border-purple-200'
                  : 'bg-sky-50 text-sky-800 border-sky-200'
              }`}
            >
              {dataMode === 'college' ? 'College Mode' : 'Demo Mode'}
            </span>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
