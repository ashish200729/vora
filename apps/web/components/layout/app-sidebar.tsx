'use client';

import { formatDistanceToNow } from 'date-fns';
import { useMemo, useState } from 'react';

import { mockPrimaryNav, mockSidebarUser } from '@/data/mock/sidebar';
import { SidebarFooter } from '@/components/layout/sidebar-footer';
import { SidebarPrimaryNav } from '@/components/layout/sidebar-primary-nav';
import { SidebarProjectsTree } from '@/components/layout/sidebar-projects-tree';
import { SidebarToolbar } from '@/components/layout/sidebar-toolbar';
import { ProjectConfigDialog } from '@/components/projects/project-config-dialog';
import { useProjects, useRuns, useTasks, useUpdateTask } from '@/lib/api/hooks';
import type { SidebarProjectFolder } from '@/types/navigation';

interface AppSidebarProps {
  onToggle: () => void;
  pinned?: boolean;
}

export function AppSidebar({ onToggle, pinned = false }: AppSidebarProps) {
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const projects = useProjects();
  const tasks = useTasks();
  const runs = useRuns();
  const updateTask = useUpdateTask();
  const folders = useMemo<SidebarProjectFolder[]>(() => {
    const latestRunByTask = new Map<string, string>();
    for (const run of runs.data ?? []) {
      if (!latestRunByTask.has(run.taskId)) latestRunByTask.set(run.taskId, run.state);
    }
    const toSessions = (projectId: string | null) =>
      (tasks.data ?? [])
        .filter((task) => task.projectId === projectId)
        .map((task) => ({
          id: task.id,
          title: task.title,
          href: `/tasks/${task.id}`,
          timestamp: formatDistanceToNow(new Date(task.updatedAt), { addSuffix: true }),
          runStatus: latestRunByTask.get(task.id),
        }));

    const noRepositorySessions = toSessions(null);
    return [
      ...(projects.data ?? []).map((project) => ({
        id: project.id,
        name: project.name,
        defaultOpen: true,
        sessions: toSessions(project.id),
      })),
      ...(noRepositorySessions.length
        ? [
            {
              id: 'no-repository',
              name: 'General',
              defaultOpen: false,
              sessions: noRepositorySessions,
            },
          ]
        : []),
    ];
  }, [projects.data, runs.data, tasks.data]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <SidebarToolbar onToggle={onToggle} pinned={pinned} />
      <div className="flex flex-col pb-1">
        <SidebarPrimaryNav items={mockPrimaryNav} />
      </div>
      {projects.isError || tasks.isError ? (
        <p className="text-muted-foreground px-5 py-3 text-xs">
          Projects are unavailable while the API is offline.
        </p>
      ) : (
        <SidebarProjectsTree
          folders={folders}
          onAddProject={() => setProjectDialogOpen(true)}
          onTitleChange={(taskId, title) => updateTask.mutate({ taskId, input: { title } })}
        />
      )}
      <SidebarFooter user={mockSidebarUser} />
      {projectDialogOpen ? <ProjectConfigDialog open onOpenChange={setProjectDialogOpen} /> : null}
    </div>
  );
}
