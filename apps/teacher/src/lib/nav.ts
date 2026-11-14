import type { MessageKey } from '@fairmark/core/i18n';
import CalendarRange from '@lucide/svelte/icons/calendar-range';
import ChartColumn from '@lucide/svelte/icons/chart-column';
import FileCheck from '@lucide/svelte/icons/file-check';
import FolderLock from '@lucide/svelte/icons/folder-lock';
import HandHelping from '@lucide/svelte/icons/hand-helping';
import Library from '@lucide/svelte/icons/library';
import Settings from '@lucide/svelte/icons/settings';
import Sun from '@lucide/svelte/icons/sun';
import Users from '@lucide/svelte/icons/users';
import type { Component } from 'svelte';

export interface NavItem {
  key: MessageKey;
  href: string;
  icon: Component;
  /** Roadmap phase that delivers this section (docs/07-roadmap.md); undefined = available now. */
  phase?: number;
}

export const NAV: NavItem[] = [
  { key: 'nav.today', href: '/', icon: Sun },
  { key: 'nav.planner', href: '/planner', icon: CalendarRange, phase: 6 },
  { key: 'nav.bank', href: '/bank', icon: Library, phase: 2 },
  { key: 'nav.exams', href: '/exams', icon: FileCheck, phase: 3 },
  { key: 'nav.results', href: '/results', icon: ChartColumn, phase: 4 },
  { key: 'nav.students', href: '/students', icon: Users, phase: 2 },
  { key: 'nav.support', href: '/support', icon: HandHelping, phase: 6 },
  { key: 'nav.dossier', href: '/dossier', icon: FolderLock, phase: 7 },
];

export const SETTINGS_NAV: NavItem = { key: 'nav.settings', href: '/settings', icon: Settings };

