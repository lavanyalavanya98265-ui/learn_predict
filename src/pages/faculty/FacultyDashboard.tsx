import React, { useState } from 'react';
import {
  LayoutDashboard,
  Upload,
  Users,
  Cpu,
  AlertTriangle,
  ClipboardCheck,
  Target,
  FileSpreadsheet,
  Library,
  Megaphone,
  KeyRound,
  ClipboardEdit,
  MessageSquareWarning,
} from 'lucide-react';
import { DashboardLayout, type NavItem } from '../../components/DashboardLayout';
import { FacultyOverview } from './FacultyOverview';
import { FacultyMarksManagement } from './FacultyMarksManagement';
import { FacultyRevaluationRequests } from './FacultyRevaluationRequests';
import { FacultyUpload } from './FacultyUpload';
import { FacultyStudents } from './FacultyStudents';
import { FacultyMLClassification } from './FacultyMLClassification';
import { FacultyWeakStudents } from './FacultyWeakStudents';
import { FacultyInterventions } from './FacultyInterventions';
import { FacultyCOAttainment } from './FacultyCOAttainment';
import { FacultyReports } from './FacultyReports';
import { FacultyResources } from './FacultyResources';
import { FacultyAnnouncements } from './FacultyAnnouncements';
import { AccountSettings } from '../AccountSettings';

const FACULTY_NAV: NavItem[] = [
  { id: 'overview', label: 'Faculty Overview', icon: LayoutDashboard },
  { id: 'marks', label: 'Marks Management', icon: ClipboardEdit },
  { id: 'revaluations', label: 'Revaluation Requests', icon: MessageSquareWarning },
  { id: 'upload', label: 'Upload Academic Data', icon: Upload },
  { id: 'students', label: 'Student Performance', icon: Users },
  { id: 'ml', label: 'ML Classification', icon: Cpu },
  { id: 'weak', label: 'Risk & Weak Topics', icon: AlertTriangle },
  { id: 'interventions', label: 'Interventions', icon: ClipboardCheck },
  { id: 'resources', label: 'Learning Resources', icon: Library },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'co', label: 'CO Attainment', icon: Target },
  { id: 'reports', label: 'Faculty Reports', icon: FileSpreadsheet },
  { id: 'account-settings', label: 'Account Settings', icon: KeyRound },
];

export function FacultyDashboard() {
  const [section, setSection] = useState('overview');

  return (
    <DashboardLayout
      portalName="Faculty Portal"
      navItems={FACULTY_NAV}
      activeSection={section}
      onSelectSection={setSection}
    >
      {section === 'overview' && <FacultyOverview />}
      {section === 'marks' && <FacultyMarksManagement />}
      {section === 'revaluations' && <FacultyRevaluationRequests />}
      {section === 'upload' && <FacultyUpload />}
      {section === 'students' && <FacultyStudents />}
      {section === 'ml' && <FacultyMLClassification />}
      {section === 'weak' && <FacultyWeakStudents />}
      {section === 'interventions' && <FacultyInterventions />}
      {section === 'resources' && <FacultyResources />}
      {section === 'announcements' && <FacultyAnnouncements />}
      {section === 'co' && <FacultyCOAttainment />}
      {section === 'reports' && <FacultyReports />}
      {section === 'account-settings' && <AccountSettings />}
    </DashboardLayout>
  );
}
