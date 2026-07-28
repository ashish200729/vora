'use client';

import { useSyncExternalStore } from 'react';

export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SkillInput {
  name: string;
  description?: string;
  instructions: string;
  enabled?: boolean;
}

const STORAGE_KEY = 'vora.skills.v1';

const DEFAULT_SKILLS: Skill[] = [
  {
    id: 'skill-conventional-commits',
    name: 'Conventional commits',
    description: 'Write commit messages using the Conventional Commits format.',
    instructions:
      'When committing, use Conventional Commits: an imperative summary under ~50 chars with a type(scope) prefix, a blank line, then a body wrapped at 72 columns explaining what changed and why.',
    enabled: false,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  },
  {
    id: 'skill-test-first',
    name: 'Test-driven changes',
    description: 'Add or update tests alongside every behavioral change.',
    instructions:
      'For any behavioral change, add or update the closest tests first, run them to confirm they fail for the right reason, then implement until they pass. Never remove tests to make a build green.',
    enabled: false,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  },
];

let skills: Skill[] = DEFAULT_SKILLS;
let hydrated = false;
const listeners = new Set<() => void>();

function persist() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(skills));
  } catch {
    // Ignore storage failures (private mode / quota).
  }
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Skill[];
      if (Array.isArray(parsed)) {
        skills = parsed;
      }
    }
  } catch {
    // Fall back to defaults on malformed data.
  }
}

function emit() {
  persist();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  hydrate();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return skills;
}

function getServerSnapshot() {
  return DEFAULT_SKILLS;
}

function createId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `skill-${crypto.randomUUID()}`;
  }
  return `skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createSkill(input: SkillInput): Skill {
  const now = new Date().toISOString();
  const skill: Skill = {
    id: createId(),
    name: input.name.trim(),
    description: input.description?.trim() ?? '',
    instructions: input.instructions.trim(),
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  };
  skills = [skill, ...skills];
  emit();
  return skill;
}

export function updateSkill(id: string, input: Partial<SkillInput>) {
  skills = skills.map((skill) =>
    skill.id === id
      ? {
          ...skill,
          ...('name' in input && input.name !== undefined ? { name: input.name.trim() } : {}),
          ...('description' in input && input.description !== undefined
            ? { description: input.description.trim() }
            : {}),
          ...('instructions' in input && input.instructions !== undefined
            ? { instructions: input.instructions.trim() }
            : {}),
          ...('enabled' in input && input.enabled !== undefined ? { enabled: input.enabled } : {}),
          updatedAt: new Date().toISOString(),
        }
      : skill,
  );
  emit();
}

export function toggleSkill(id: string) {
  const current = skills.find((skill) => skill.id === id);
  if (!current) return;
  updateSkill(id, { enabled: !current.enabled });
}

export function removeSkill(id: string) {
  skills = skills.filter((skill) => skill.id !== id);
  emit();
}

export function useSkills(): Skill[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

const skillActions = {
  create: createSkill,
  update: updateSkill,
  toggle: toggleSkill,
  remove: removeSkill,
};

export function useSkillActions() {
  return skillActions;
}
