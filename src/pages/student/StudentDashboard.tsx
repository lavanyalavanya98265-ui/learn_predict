import React, { useState } from 'react';
import {
  LayoutDashboard,
  LineChart,
  BookOpenCheck,
  Sparkles,
  TrendingUp,
  Target,
  Megaphone,
  KeyRound,
  FileCheck2,
} from 'lucide-react';
import { DashboardLayout, type NavItem } from '../../components/DashboardLayout';
import { StudentOverview } from './StudentOverview';
import { StudentPerformance } from './StudentPerformance';
import { StudentRevaluations } from './StudentRevaluations';
import { StudentSubjects } from './StudentSubjects';
import { StudentRecommendations } from './StudentRecommendations';
import { StudentProgress } from './StudentProgress';
import { StudentCOAttainment } from './StudentCOAttainment';
import { StudentAnnouncements } from './StudentAnnouncements';
import { AccountSettings } from '../AccountSettings';

const STUDENT_NAV: NavItem[] = [
  { id: 'overview', label: 'Student Overview', icon: LayoutDashboard },
  { id: 'performance', label: 'My Academic Performance', icon: LineChart },
  { id: 'revaluations', label: 'My Revaluation Applications', icon: FileCheck2 },
  { id: 'subjects', label: 'Subject Analysis', icon: BookOpenCheck },
  { id: 'recommendations', label: 'My Learning Recommendations', icon: Sparkles },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'progress', label: 'My Progress', icon: TrendingUp },
  { id: 'co', label: 'CO Attainment', icon: Target },
  { id: 'account-settings', label: 'Account Settings', icon: KeyRound },
];

export function StudentDashboard() {
  const [section, setSection] = useState('overview');

  return (
    <DashboardLayout
      portalName="Student Portal"
      navItems={STUDENT_NAV}
      activeSection={section}
      onSelectSection={setSection}
    >
      {section === 'overview' && <StudentOverview onNavigate={setSection} />}
      {section === 'performance' && <StudentPerformance />}
      {section === 'revaluations' && <StudentRevaluations />}
      {section === 'subjects' && <StudentSubjects />}
      {section === 'recommendations' && <StudentRecommendations />}
      {section === 'announcements' && <StudentAnnouncements />}
      {section === 'progress' && <StudentProgress />}
      {section === 'co' && <StudentCOAttainment />}
      {section === 'account-settings' && <AccountSettings />}
    </DashboardLayout>
  );
}
