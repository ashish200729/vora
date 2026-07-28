import { TaskConversation } from '@/components/chat/task-conversation';

export default async function TaskPage({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  return <TaskConversation taskId={taskId} />;
}
