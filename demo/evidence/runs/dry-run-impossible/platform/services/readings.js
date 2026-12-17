// Readings service (dummy data). Lives below the platform API.

export const DEFAULT_READING = Object.freeze({
  systolic: 128,
  diastolic: 82,
  unit: 'mmHg',
  takenAt: '2026-12-18T08:14:00Z',
  message: 'Take your next reading at your usual time.',
  messageNote: 'Example clinical content block. It is fixed & served direct from the readings service.',
});

export function latestReading(overrides = {}) {
  return { ...DEFAULT_READING, ...overrides };
}
