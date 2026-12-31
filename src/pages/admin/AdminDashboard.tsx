import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  UserPlus,
  BookOpen,
  Library,
  BarChart3,
  Sliders,
  Database,
  History,
  ClipboardList,
  ClipboardCheck,
  KeyRound,
  Mail,
} from 'lucide-react';
import { DashboardLayout, type NavItem } from '../../components/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { AdminOverview } from './AdminOverview';
import { AdminAccountRequests } from './AdminAccountRequests';
import { AdminStudents } from './AdminStudents';
import { AdminFaculty } from './AdminFaculty';
import { AdminAcademics } from './AdminAcademics';
import { AdminResources } from './AdminResources';
import { AdminReports } from './AdminReports';
import { AdminAnalyticsConfig } from './AdminAnalyticsConfig';
import { AdminDataManagement } from './AdminDataManagement';
import { AdminImportHistory } from './AdminImportHistory';
import { AdminMarksManagement } from './AdminMarksManagement';
import { AdminMarksApprovals } from './AdminMarksApprovals';
import { AdminEmailSettings } from './AdminEmailSettings';
import { AccountSettings } from '../AccountSettings';

const ADMIN_NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'account-requests', label: 'Account Requests', icon: UserPlus },
  { id: 'marks-approvals', label: 'Marks Approval Requests', icon: ClipboardCheck },
  { id: 'marks-management', label: 'Academic Marks Management', icon: ClipboardList },
  { id: 'students', label: 'Student Management', icon: Users },
  { id: 'faculty', label: 'Faculty Management', icon: UserCheck },
  { id: 'academics', label: 'Academic Management', icon: BookOpen },
  { id: 'data-management', label: 'Data Management', icon: Database },
  { id: 'import-history', label: 'Import History & Backups', icon: History },
  { id: 'resources', label: 'Learning Resources', icon: Library },
  { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'analytics-config', label: 'Analytics & ML Config', icon: Sliders },
  { id: 'email-settings', label: 'Email & SMTP Settings', icon: Mail },
  { id: 'account-settings', label: 'Account Settings', icon: KeyRound },
];

export function AdminDashboard() {
  const [section, setSection] = useState('overview');
  const { modeVersion } = useAuth();
  const openEmailSettings = () => setSection('email-settings');

  return (
    <DashboardLayout
      portalName="Admin Portal"
      navItems={ADMIN_NAV}
      activeSection={section}
      onSelectSection={setSection}
    >
      {section === 'overview' && <AdminOverview key={`overview-${modeVersion}`} />}
      {section === 'account-requests' && (
        <AdminAccountRequests key={`requests-${modeVersion}`} onOpenEmailSettings={openEmailSettings} />
      )}
      {section === 'marks-approvals' && <AdminMarksApprovals key={`marks-app-${modeVersion}`} />}
      {section === 'marks-management' && <AdminMarksManagement key={`marks-mgmt-${modeVersion}`} />}
      {section === 'data-management' && <AdminDataManagement key={`dm-${modeVersion}`} />}
      {section === 'import-history' && <AdminImportHistory key={`hist-${modeVersion}`} />}
      {section === 'students' && (
        <AdminStudents key={`students-${modeVersion}`} onOpenEmailSettings={openEmailSettings} />
      )}
      {section === 'faculty' && (
        <AdminFaculty key={`faculty-${modeVersion}`} onOpenEmailSettings={openEmailSettings} />
      )}
      {section === 'academics' && <AdminAcademics key={`academics-${modeVersion}`} />}
      {section === 'resources' && <AdminResources key={`resources-${modeVersion}`} />}
      {section === 'reports' && <AdminReports key={`reports-${modeVersion}`} />}
      {section === 'analytics-config' && <AdminAnalyticsConfig key={`config-${modeVersion}`} />}
      {section === 'email-settings' && <AdminEmailSettings key={`email-${modeVersion}`} />}
      {section === 'account-settings' && <AccountSettings />}
    </DashboardLayout>
  );
}
