export const FACULTY_DESIGNATION_PRESETS = [
  'Professor',
  'Associate Professor',
  'Assistant Professor',
  'Senior Assistant Professor',
  'Lecturer',
  'Senior Lecturer',
  'Teaching Assistant',
  'Lab Instructor',
  'Technical Trainer',
  'Technical Assistant',
  'Workshop Instructor',
  'Visiting Faculty',
  'Adjunct Faculty',
  'Research Associate',
  'Research Assistant',
] as const;

export const FACULTY_DESIGNATION_OPTIONS = [
  ...FACULTY_DESIGNATION_PRESETS,
  'Other',
] as const;

export function isPresetFacultyDesignation(value: string): boolean {
  const trimmed = value.trim();
  return (FACULTY_DESIGNATION_PRESETS as readonly string[]).includes(trimmed);
}

export function splitDesignationForForm(storedValue: string | null | undefined): {
  selected: string;
  custom: string;
} {
  const trimmed = (storedValue || '').trim();
  if (!trimmed) {
    return { selected: 'Assistant Professor', custom: '' };
  }
  if (isPresetFacultyDesignation(trimmed)) {
    return { selected: trimmed, custom: '' };
  }
  return { selected: 'Other', custom: trimmed };
}

export function resolveDesignationValue(selected: string, custom: string): string {
  if (selected === 'Other') {
    return custom.trim();
  }
  return selected.trim();
}
